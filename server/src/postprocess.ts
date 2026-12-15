import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { config, log } from "./config.js";
import type { ToolResult, ToolResultContent } from "./protocol.js";
import { encodePng, pngSize, rasterize, type Recording } from "./image.js";
import { captureStudioFrame, stitchContactSheet } from "./capture.js";
import { renderUiWithRur, type RurUiDirective } from "./rur.js";
import { renderUiScene, type UiScene } from "./ui.js";
import { rememberAsset, storeApiKey, uploadImage } from "./upload.js";

/**
 * The one place the relay acts on a result instead of passing it along.
 *
 * A tool can return a `postProcess` directive asking for something only this side can do — writing
 * a Canvas recording out as a PNG, a MicroProfiler capture out as a .gprx, or a snippet's bytes out
 * as a data file, since the plugin has no filesystem. Kept deliberately narrow: one field, a `kind` that has to be recognised, and a
 * line of text back. Anything broader and the relay stops being a relay.
 */

export interface Directive {
	kind?: unknown;
	[key: string]: unknown;
}

const SAFE_NAME = /^[A-Za-z0-9_-]{1,64}$/;

// The name is chosen by whatever wrote the snippet, so it never gets to be a path: no directories,
// no traversal, no extension of its own.
function outputPath(directive: Directive, folder: string, fallback: string, extension: string): string {
	const dir = resolve(config.stateDir, folder);
	mkdirSync(dir, { recursive: true });
	const asked = typeof directive.name === "string" ? directive.name : "";
	const name = SAFE_NAME.test(asked) ? asked : `${fallback}-${Date.now()}`;
	return join(dir, `${name}.${extension}`);
}

// What a `file` job may write. Data formats only, so a snippet can't drop something runnable on disk.
const FILE_EXTENSIONS = new Set(["bin", "json", "txt", "csv", "obj", "glb", "gltf", "rbxm"]);

/** Bytes a snippet built (base64 over the socket because JSON has no bytes), written under the state dir. */
function writeBytes(directive: Directive, folder: string, fallback: string, extension: string, what: string): Outcome {
	if (typeof directive.data !== "string" || directive.data.length === 0) {
		return { text: `[a ${String(directive.kind)} job needs base64 in \`data\`]` };
	}
	try {
		const path = outputPath(directive, folder, fallback, extension);
		const bytes = Buffer.from(directive.data, "base64");
		writeFileSync(path, bytes);
		log(`wrote ${path}`);
		return { text: `[wrote the ${what} to ${path} (${Math.round(bytes.length / 1024)} KB)]` };
	} catch (err) {
		return { text: `[couldn't write the ${what}: ${(err as Error).message}]` };
	}
}

// A LibMP capture: Lute opens it with OpenFromFile.
const writeCapture = (directive: Directive) => writeBytes(directive, "profiles", "capture", "gprx", "capture");

// Anything else a snippet wants on disk (mesh dumps for a GLB bake, exported tables) -> ~/.gizmo/files/<name>.<ext>
function writeFile(directive: Directive): Outcome {
	const extension = typeof directive.ext === "string" ? directive.ext.toLowerCase() : "bin";
	if (!FILE_EXTENSIONS.has(extension)) {
		return { text: `[a file job can't write .${extension}; allowed: ${[...FILE_EXTENSIONS].join(", ")}]` };
	}
	return writeBytes(directive, "files", "file", extension, "file");
}

// Every asset is exported at 4K and Roblox does the downsampling, so a small upload is a mistake
// (it would be upscaled on most screens) unless the caller says otherwise.
const MIN_ASSET_SIDE = 4096;

function tooSmall(png: Buffer): string | undefined {
	const size = pngSize(png);
	if (!size) return "not a PNG";
	if (Math.max(size.width, size.height) < MIN_ASSET_SIDE) {
		return `${size.width}x${size.height} is under ${MIN_ASSET_SIDE}px on its long side -- export at 4K and let Roblox downsample, or pass allowSmall = true`;
	}
	return undefined;
}

// Past this the image is more of the reply than the words are, and the file on disk is the better
// way to look at it.
const INLINE_LIMIT = 4_500_000;

interface Outcome {
	text: string;
	png?: Buffer;
	mimeType?: string;
}

/** Writes the image and returns a line to append to the tool's own output, plus the bytes. */
/** Publishes a PNG as a Roblox Image asset: one Render wrote earlier, or pixels sent along. */
async function uploadDirective(directive: Directive): Promise<Outcome> {
	let stored = "";
	if (typeof directive.apiKey === "string" && directive.apiKey.trim() !== "") {
		stored = `[remembered the API key in ${storeApiKey(directive.apiKey)}] `;
	}
	if (typeof directive.name !== "string") {
		return { text: stored || "[nothing to upload]" };
	}

	let png: Buffer;
	let file: string;
	if (typeof directive.file === "string") {
		const path = outputPath({ name: directive.file }, "images", "canvas", "png");
		if (!existsSync(path)) return { text: `${stored}[no image at ${path} -- render it first]` };
		png = readFileSync(path);
		file = path;
	} else if (typeof directive.pixels === "string") {
		png = encodePng(rasterize(directive as unknown as Recording));
		file = outputPath(directive, "images", "canvas", "png");
		writeFileSync(file, png);
	} else {
		return { text: `${stored}[upload needs a file name or pixels]` };
	}
	const small = directive.allowSmall === true ? undefined : tooSmall(png);
	if (small) return { text: `${stored}[not uploaded: ${small}]` };

	try {
		const id = await uploadImage(png, {
			name: directive.name,
			description: typeof directive.description === "string" ? directive.description : undefined,
			userId: typeof directive.userId === "number" ? directive.userId : undefined,
			groupId: typeof directive.groupId === "number" ? directive.groupId : undefined,
		});
		rememberAsset(id, file);
		return { text: `${stored}[uploaded as rbxassetid://${id}]`, png };
	} catch (err) {
		return { text: `${stored}[upload failed: ${(err as Error).message}]` };
	}
}

async function finish(directive: Directive): Promise<Outcome> {
	if (directive.kind === "gprx") return writeCapture(directive);
	if (directive.kind === "file") return writeFile(directive);
	if (directive.kind === "upload") return uploadDirective(directive);
	if (directive.kind === "capture_frame") return { text: await captureStudioFrame(directive) };
	if (directive.kind === "view") return stitchContactSheet(directive);
	if (directive.kind !== "png" && directive.kind !== "ui") {
		return { text: `[gizmo doesn't know how to finish a "${String(directive.kind)}" job]` };
	}

	try {
		let png: Buffer;
		let note = "";
		if (directive.kind === "ui") {
			const rur = await renderUiWithRur(directive as unknown as RurUiDirective);
			if (rur) {
				png = rur.png;
				note = rur.note;
			} else {
				const rendered = renderUiScene(directive as unknown as UiScene);
				png = encodePng(rendered.surface);
				note = rendered.note;
			}
		} else {
			png = encodePng(rasterize(directive as unknown as Recording));
		}
		const path = outputPath(directive, "images", "canvas", "png");
		writeFileSync(path, png);
		log(`wrote ${path}`);
		let asset = typeof directive.assetId === "number" ? ` (uploaded as rbxassetid://${directive.assetId})` : "";
		// The plugin asks this side to upload when Studio's own CreateAssetAsync isn't available.
		if (directive.upload === true && !asset) {
			const name = typeof directive.name === "string" ? directive.name : "gizmo-canvas";
			const userId = typeof directive.userId === "number" ? directive.userId : undefined;
			try {
				const groupId = typeof directive.groupId === "number" ? directive.groupId : undefined;
				const id = await uploadImage(png, { name, userId, groupId });
				rememberAsset(id, path);
				asset = ` (uploaded as rbxassetid://${id})`;
			} catch (err) {
				asset = ` (upload failed: ${(err as Error).message})`;
			}
		}
		const coverage = note ? ` [${note}]` : "";
		return { text: `[wrote the image to ${path}${asset}]${coverage}`, png };
	} catch (err) {
		return { text: `[couldn't write the image: ${(err as Error).message}]` };
	}
}

/** Returns a line to append to the tool's own output. */
export async function runPostProcess(directive: Directive): Promise<string> {
	return (await finish(directive)).text;
}

/**
 * Every path a tool result can take back out of the plugin goes through here, so a Canvas
 * recording gets written whether the MCP client called the tool or another context did through
 * `tool/invoke`. The directive itself never travels on — it was addressed to this server.
 *
 * The picture rides back inline as well as being written, so the model that asked for it sees it
 * in the same reply as the numbers it goes with -- a second call to open the file is a turn spent,
 * and worse, a picture read on its own is a picture read without the legend.
 */
export async function settle(result: ToolResult): Promise<ToolResult> {
	const { postProcess, ...rest } = result;
	if (!postProcess) return result;

	const outcome = await finish(postProcess);
	const content: ToolResultContent[] = [...rest.content, { type: "text", text: outcome.text }];
	if (outcome.png && outcome.png.length <= INLINE_LIMIT) {
		content.push({ type: "image", data: outcome.png.toString("base64"), mimeType: outcome.mimeType ?? "image/png" });
	}
	return { ...rest, content };
}
