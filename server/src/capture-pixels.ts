import { execFile } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { GLYPH_HEIGHT, label, textWidth } from "./font.js";
import { decodePng, encodePng, Surface } from "./image.js";

// capture_view without a window grab. Studio takes its own viewport screenshot through
// CaptureService and sends the pixels here in strips, so macOS needs no Screen Recording
// permission and Studio can sit behind other windows.

const execFileAsync = promisify(execFile);
const MAX_FRAME_SIDE = 8192;
const STALE_MS = 60_000;

interface PendingFrame {
	surface: Surface;
	nextRow: number;
	touchedAt: number;
}

const pending = new Map<string, PendingFrame>();

/** Adds one strip of RGBA rows to a frame, and writes the PNG once the last row is in. */
export function receiveFrameStrip(directive: Record<string, unknown>, outPath: string): string {
	const now = Date.now();
	for (const [path, frame] of pending) if (now - frame.touchedAt > STALE_MS) pending.delete(path);

	const width = Number(directive.width);
	const height = Number(directive.height);
	const row = Number(directive.row);
	for (const side of [width, height]) {
		if (!Number.isInteger(side) || side < 1 || side > MAX_FRAME_SIDE) return "[capture_frame failed: bad frame size]";
	}
	if (row === 0) pending.set(outPath, { surface: new Surface(width, height), nextRow: 0, touchedAt: now });

	const frame = pending.get(outPath);
	const bytes = Buffer.from(typeof directive.pixels === "string" ? directive.pixels : "", "base64");
	const stride = width * 4;
	const rows = bytes.length / stride;
	const fits =
		frame && frame.surface.width === width && frame.surface.height === height &&
		row === frame.nextRow && rows >= 1 && Number.isInteger(rows) && row + rows <= height;
	if (!fits) {
		pending.delete(outPath);
		return "[capture_frame failed: strip missing or out of order]";
	}

	frame.surface.pixels.set(bytes, row * stride);
	frame.nextRow = row + rows;
	frame.touchedAt = now;
	if (frame.nextRow < height) return "more";

	pending.delete(outPath);
	writeFileSync(outPath, encodePng(frame.surface));
	return `ok:${outPath}`;
}

/** Averages every source pixel under each output pixel, so thin detail survives the shrink. */
function drawScaled(sheet: Surface, source: Surface, left: number, top: number, width: number, height: number): void {
	for (let y = 0; y < height; y++) {
		const y0 = Math.floor((y * source.height) / height);
		const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * source.height) / height));
		for (let x = 0; x < width; x++) {
			const x0 = Math.floor((x * source.width) / width);
			const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * source.width) / width));
			let r = 0;
			let g = 0;
			let b = 0;
			for (let sy = y0; sy < y1; sy++) {
				for (let sx = x0; sx < x1; sx++) {
					const from = (sy * source.width + sx) * 4;
					r += source.pixels[from] ?? 0;
					g += source.pixels[from + 1] ?? 0;
					b += source.pixels[from + 2] ?? 0;
				}
			}
			const count = (y1 - y0) * (x1 - x0);
			const to = ((top + y) * sheet.width + left + x) * 4;
			sheet.pixels[to] = r / count;
			sheet.pixels[to + 1] = g / count;
			sheet.pixels[to + 2] = b / count;
			sheet.pixels[to + 3] = 255;
		}
	}
}

function fill(sheet: Surface, left: number, top: number, width: number, height: number, color: [number, number, number], alpha: number): void {
	for (let y = top; y < top + height; y++) {
		for (let x = left; x < left + width; x++) sheet.blend(x, y, ...color, alpha);
	}
}

/** The same grid STITCH_PS lays out: 1, 2 or 3 columns, never upscaled past the first frame. */
export function stitchTiles(tiles: { angle: string; path: string }[], maxSide: number): Surface {
	const columns = tiles.length === 1 ? 1 : tiles.length <= 4 ? 2 : 3;
	const rows = Math.ceil(tiles.length / columns);
	let sheet: Surface | undefined;
	let tileWidth = 0;
	let tileHeight = 0;

	tiles.forEach((tile, index) => {
		const source = decodePng(readFileSync(tile.path));
		if (!source) throw new Error(`couldn't read the "${tile.angle}" frame`);
		if (!sheet) {
			tileWidth = Math.min(source.width, Math.floor(maxSide / columns));
			tileHeight = Math.max(1, Math.round(tileWidth * (source.height / source.width)));
			sheet = new Surface(tileWidth * columns, tileHeight * rows);
			fill(sheet, 0, 0, sheet.width, sheet.height, [24, 26, 30], 1);
		}
		const left = (index % columns) * tileWidth;
		const top = Math.floor(index / columns) * tileHeight;
		drawScaled(sheet, source, left, top, tileWidth, tileHeight);

		const border: [number, number, number] = [70, 76, 88];
		fill(sheet, left, top, tileWidth, 2, border, 1);
		fill(sheet, left, top + tileHeight - 2, tileWidth, 2, border, 1);
		fill(sheet, left, top, 2, tileHeight, border, 1);
		fill(sheet, left + tileWidth - 2, top, 2, tileHeight, border, 1);

		const scale = Math.max(2, Math.round((tileWidth * 0.022) / GLYPH_HEIGHT));
		const clip = { x: left, y: top, w: tileWidth, h: tileHeight };
		const plateWidth = Math.min(textWidth(tile.angle, scale) + 14, tileWidth - 8);
		fill(sheet, left + 8, top + 8, plateWidth, GLYPH_HEIGHT * scale + 12, [15, 17, 22], 0.73);
		label(sheet, tile.angle, left + 15, top + 14, scale, [255, 255, 255], 1, clip);
	});
	if (!sheet) throw new Error("no tiles to stitch");
	return sheet;
}

/** Writes the sheet as a JPEG with macOS's own `sips`; anywhere without it, the PNG is kept. */
export async function writeSheet(sheet: Surface, basePath: string): Promise<{ path: string; bytes: Buffer; mimeType: string }> {
	const png = encodePng(sheet);
	const pngPath = `${basePath}.png`;
	writeFileSync(pngPath, png);
	if (process.platform !== "darwin") return { path: pngPath, bytes: png, mimeType: "image/png" };

	const path = `${basePath}.jpg`;
	await execFileAsync("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "92", pngPath, "--out", path], { timeout: 20_000 });
	rmSync(pngPath, { force: true });
	return { path, bytes: readFileSync(path), mimeType: "image/jpeg" };
}
