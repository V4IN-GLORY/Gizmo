import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { receiveFrameStrip, stitchTiles, writeSheet } from "./capture-pixels.js";
import { config, log } from "./config.js";

const execFileAsync = promisify(execFile);
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function viewsDir(): string {
	const dir = resolve(config.stateDir, "views");
	mkdirSync(dir, { recursive: true });
	return dir;
}

function safeSegment(raw: unknown, fallback: string): string {
	const s = typeof raw === "string" ? raw.trim() : "";
	return SAFE_ID.test(s) ? s : fallback;
}

const CAPTURE_PS = `
$OutPath = $env:GIZMO_OUT_PATH
$TitleHint = $env:GIZMO_TITLE_HINT
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class GizmoWin32 {
	[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
	[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
	[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
	[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
	[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
	[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
	public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
	[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
	[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

	public static IntPtr FindStudioWindow(int[] pids, string titleHint) {
		var pidSet = new System.Collections.Generic.HashSet<int>(pids);
		IntPtr bestHint = IntPtr.Zero;
		long bestHintArea = -1;
		IntPtr bestAny = IntPtr.Zero;
		long bestAnyArea = -1;
		EnumWindows((hwnd, lParam) => {
			if (!IsWindowVisible(hwnd)) return true;
			uint pid;
			GetWindowThreadProcessId(hwnd, out pid);
			if (!pidSet.Contains((int)pid)) return true;
			RECT r;
			if (!GetWindowRect(hwnd, out r)) return true;
			long area = (long)(r.Right - r.Left) * (long)(r.Bottom - r.Top);
			if (area < 40000) return true;
			var sb = new StringBuilder(256);
			GetWindowText(hwnd, sb, sb.Capacity);
			string title = sb.ToString();
			if (!string.IsNullOrEmpty(titleHint) && title.IndexOf(titleHint, StringComparison.OrdinalIgnoreCase) >= 0) {
				if (area > bestHintArea) { bestHint = hwnd; bestHintArea = area; }
			}
			if (area > bestAnyArea) { bestAny = hwnd; bestAnyArea = area; }
			return true;
		}, IntPtr.Zero);
		return bestHint != IntPtr.Zero ? bestHint : bestAny;
	}

	static bool IsMagenta(int c) { return ((c >> 16) & 255) >= 240 && ((c >> 8) & 255) <= 20 && (c & 255) >= 240; }
	static bool IsCyan(int c) { return ((c >> 16) & 255) <= 20 && ((c >> 8) & 255) >= 240 && (c & 255) >= 240; }

	// Toolbar icons and the scene can hold the same colors, so only four markers forming a rectangle count.
	public static int[] FindViewport(int[] px, int w, int h) {
		const int MinSide = 120, Inset = 6;
		int[] best = null;
		long bestArea = 0;
		for (int y = 1; y < h - MinSide; y++) {
			for (int x = 1; x < w - MinSide; x++) {
				int at = y * w + x;
				if (!IsMagenta(px[at]) || IsMagenta(px[at - 1]) || IsMagenta(px[at - w])) continue;
				for (int right = w - 1; right >= x + MinSide; right--) {
					if (!IsCyan(px[y * w + right]) || IsCyan(px[y * w + right - 1])) continue;
					for (int bottom = h - 1; bottom >= y + MinSide; bottom--) {
						if (!IsCyan(px[bottom * w + x]) || IsCyan(px[(bottom - 1) * w + x])) continue;
						if (!IsMagenta(px[bottom * w + right])) continue;
						long area = (long)(right - x) * (bottom - y);
						if (area <= bestArea) continue;
						bestArea = area;
						best = new int[] { x + Inset, y + Inset, right - x - Inset - 2, bottom - y - Inset - 2 };
					}
				}
			}
		}
		return best;
	}
}
"@
[void][GizmoWin32]::SetProcessDpiAwarenessContext([IntPtr](-4))

$procs = @(Get-Process -Name "RobloxStudioBeta" -ErrorAction SilentlyContinue)
if ($procs.Count -eq 0) {
	[Console]::Error.WriteLine("No RobloxStudioBeta process found.")
	exit 2
}
[int[]]$pids = $procs | ForEach-Object { $_.Id }
$hwnd = [GizmoWin32]::FindStudioWindow($pids, $TitleHint)
if ($hwnd -eq [IntPtr]::Zero) {
	[Console]::Error.WriteLine("No visible Roblox Studio window found (is it minimized or hidden?).")
	exit 2
}
if ([GizmoWin32]::IsIconic($hwnd)) {
	[Console]::Error.WriteLine("Roblox Studio window is minimized; restore it to capture 3D views.")
	exit 3
}

$rect = New-Object GizmoWin32+RECT
[void][GizmoWin32]::GetWindowRect($hwnd, [ref]$rect)
$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top
if ($w -le 0 -or $h -le 0) {
	[Console]::Error.WriteLine("Roblox Studio window has zero size.")
	exit 4
}

$bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
$ok = [GizmoWin32]::PrintWindow($hwnd, $hdc, 2)
$g.ReleaseHdc($hdc)
$g.Dispose()
if (-not $ok) {
	$bmp.Dispose()
	[Console]::Error.WriteLine("PrintWindow failed on Roblox Studio window.")
	exit 5
}

# Crop to the 3D viewport using the temporary corner markers: magenta at TL/BR, cyan at TR/BL
$bounds = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
$locked = $bmp.LockBits($bounds, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, $bmp.PixelFormat)
$pixels = New-Object int[] ($w * $h)
[System.Runtime.InteropServices.Marshal]::Copy($locked.Scan0, $pixels, 0, $pixels.Length)
$bmp.UnlockBits($locked)
$viewport = [GizmoWin32]::FindViewport($pixels, $w, $h)

$outBmp = $bmp
if ($viewport) {
	$cropRect = New-Object System.Drawing.Rectangle($viewport[0], $viewport[1], $viewport[2], $viewport[3])
	$outBmp = $bmp.Clone($cropRect, $bmp.PixelFormat)
	$bmp.Dispose()
}

$outBmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
$outBmp.Dispose()
Write-Output "OK"
`;

const STITCH_PS = `
$OutPath = $env:GIZMO_OUT_PATH
$MaxSide = [int]$env:GIZMO_MAX_SIDE
$TilesJson = $env:GIZMO_TILES_JSON
Add-Type -AssemblyName System.Drawing
$tiles = $TilesJson | ConvertFrom-Json
if ($tiles.Count -eq 0) { [Console]::Error.WriteLine("No tiles to stitch"); exit 2 }

$cols = if ($tiles.Count -eq 1) { 1 } elseif ($tiles.Count -le 4) { 2 } else { 3 }
$rows = [int][Math]::Ceiling($tiles.Count / [double]$cols)

# Measure native tile resolution from the first frame so we preserve full crispness without artificial upscaling
$firstBmp = [System.Drawing.Bitmap]::FromFile($tiles[0].path)
$natW = $firstBmp.Width
$natH = $firstBmp.Height
$firstBmp.Dispose()

$maxTileW = [int][Math]::Floor($MaxSide / $cols)
$tileW = [Math]::Min($natW, $maxTileW)
$tileH = [int][Math]::Max(1, [Math]::Round($tileW * ($natH / [double][Math]::Max(1, $natW))))
$sheetW = $tileW * $cols
$sheetH = $tileH * $rows

$sheet = New-Object System.Drawing.Bitmap($sheetW, $sheetH, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($sheet)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.Clear([System.Drawing.Color]::FromArgb(24, 26, 30))

$fontSize = [Math]::Max(12, [int][Math]::Round($tileW * 0.022))
$font = New-Object System.Drawing.Font("Segoe UI", $fontSize, [System.Drawing.FontStyle]::Bold)
$bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(185, 15, 17, 22))
$fgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(70, 76, 88), 2)

for ($i = 0; $i -lt $tiles.Count; $i++) {
	$t = $tiles[$i]
	$col = $i % $cols
	$row = [int][Math]::Floor($i / $cols)
	$dx = $col * $tileW
	$dy = $row * $tileH

	$src = [System.Drawing.Bitmap]::FromFile($t.path)
	$g.DrawImage($src, $dx, $dy, $tileW, $tileH)
	$src.Dispose()

	$g.DrawRectangle($borderPen, $dx, $dy, $tileW - 1, $tileH - 1)
	$label = [string]$t.angle
	$sz = $g.MeasureString($label, $font)
	$g.FillRectangle($bgBrush, $dx + 8, $dy + 8, $sz.Width + 14, $sz.Height + 6)
	$g.DrawString($label, $font, $fgBrush, $dx + 15, $dy + 11)
}

$borderPen.Dispose(); $fgBrush.Dispose(); $bgBrush.Dispose(); $font.Dispose(); $g.Dispose()
$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
$encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]92)
$sheet.Save($OutPath, $jpegCodec, $encParams)
$sheet.Dispose()
Write-Output "$sheetW x $sheetH"
`;

function cleanStderr(err: unknown): string {
	const raw = (err as { stderr?: string }).stderr?.trim() || (err as Error).message || "unknown error";
	return raw
		.replace(/^#< CLIXML\r?\n?/i, "")
		.replace(/<Objs[\s\S]*?<\/Objs>/g, "")
		.trim() || "unknown error";
}
function encodedPowerShell(script: string): string {
	return Buffer.from(script, "utf16le").toString("base64");
}

// View names are free text. Each unsafe character becomes its code, so two names never share a file.
export function framePath(batchId: string, angle: unknown): string {
	const fileName = String(angle ?? "view")
		.slice(0, 60)
		.replace(/[^A-Za-z0-9-]/g, (character) => `_${character.charCodeAt(0).toString(16)}`);
	return join(viewsDir(), `${batchId}_${fileName}.png`);
}

/** How the plugin should hand frames over: the server grabs the window, or Studio sends the pixels. */
export function captureMethod(): "window" | "pixels" {
	return process.platform === "win32" ? "window" : "pixels";
}

export async function captureStudioFrame(directive: Record<string, unknown>): Promise<string> {
	const batchId = safeSegment(directive.batchId, `batch-${Date.now()}`);
	if (captureMethod() === "pixels") {
		if (directive.pixels === undefined) return "[capture_view needs a newer Gizmo plugin here — update it from the Studio panel]";
		return receiveFrameStrip(directive, framePath(batchId, directive.angle));
	}
	const titleHint = typeof directive.placeName === "string" ? directive.placeName.slice(0, 64) : "";
	const outPath = framePath(batchId, directive.angle);

	try {
		await execFileAsync(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-EncodedCommand", encodedPowerShell(CAPTURE_PS)],
			{
				timeout: 15_000,
				env: {
					...process.env,
					GIZMO_OUT_PATH: outPath,
					GIZMO_TITLE_HINT: titleHint,
				},
			},
		);
		log(`captured 3D frame ${outPath}`);
		return `ok:${outPath}`;
	} catch (err) {
		return `[capture_frame failed: ${cleanStderr(err)}]`;
	}
}

export async function stitchContactSheet(
	directive: Record<string, unknown>,
): Promise<{ text: string; png?: Buffer; mimeType?: string }> {
	const batchId = safeSegment(directive.batchId, "");
	const rawAngles = Array.isArray(directive.angles) ? directive.angles : [];
	const maxSide = typeof directive.maxSide === "number" ? Math.max(384, Math.min(Math.floor(directive.maxSide), 8000)) : 2048;
	const name = safeSegment(directive.name, `view-${batchId || Date.now()}`);

	const tiles: { angle: string; path: string }[] = [];
	const missing: string[] = [];
	for (const rawAngle of rawAngles) {
		const angle = String(rawAngle);
		const tilePath = framePath(batchId, rawAngle);
		if (existsSync(tilePath)) {
			tiles.push({ angle, path: tilePath });
		} else {
			missing.push(angle);
		}
	}
	if (tiles.length === 0) {
		return { text: "[capture_view produced no frames — check that Roblox Studio is visible and not minimized]" };
	}

	const missingNote = missing.length > 0 ? ` [missing views: ${missing.join(", ")}]` : "";
	if (captureMethod() === "pixels") {
		try {
			const sheet = stitchTiles(tiles, maxSide);
			const { path, bytes, mimeType } = await writeSheet(sheet, join(viewsDir(), name));
			const size = `${sheet.width} x ${sheet.height}, ${Math.round(bytes.length / 1024)} KB`;
			log(`stitched contact sheet ${path} (${size})`);
			return { text: `[wrote ${tiles.length}-view contact sheet (${size}) to ${path}]${missingNote}`, png: bytes, mimeType };
		} catch (err) {
			return { text: `[capture_view stitch failed: ${cleanStderr(err)}]` };
		}
	}

	const sheetPath = join(viewsDir(), `${name}.jpg`);
	try {
		const { stdout } = await execFileAsync(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-EncodedCommand", encodedPowerShell(STITCH_PS)],
			{
				timeout: 20_000,
				env: {
					...process.env,
					GIZMO_OUT_PATH: sheetPath,
					GIZMO_MAX_SIDE: String(maxSide),
					GIZMO_TILES_JSON: JSON.stringify(tiles),
				},
			},
		);
		const img = readFileSync(sheetPath);
		const dims = stdout.trim();
		log(`stitched contact sheet ${sheetPath} (${dims}, ${Math.round(img.length / 1024)} KB)`);
		return {
			text: `[wrote ${tiles.length}-view contact sheet (${dims}, ${Math.round(img.length / 1024)} KB) to ${sheetPath}]${missingNote}`,
			png: img,
			mimeType: "image/jpeg",
		};
	} catch (err) {
		return { text: `[capture_view stitch failed: ${cleanStderr(err)}]` };
	}
}
