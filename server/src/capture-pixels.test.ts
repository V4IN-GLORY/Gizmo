import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { receiveFrameStrip, stitchTiles, writeSheet } from "./capture-pixels.js";
import { decodePng, encodePng, pngSize, Surface } from "./image.js";

const dir = mkdtempSync(join(tmpdir(), "gizmo-capture-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function strip(width: number, height: number, row: number, rows: number, value: number) {
	return { width, height, row, pixels: Buffer.alloc(width * rows * 4, value).toString("base64") };
}

test("strips join into one frame, top to bottom", () => {
	const path = join(dir, "joined.png");
	assert.equal(receiveFrameStrip(strip(3, 5, 0, 2, 10), path), "more");
	assert.equal(receiveFrameStrip(strip(3, 5, 2, 2, 20), path), "more");
	assert.equal(receiveFrameStrip(strip(3, 5, 4, 1, 30), path), `ok:${path}`);
	const frame = decodePng(readFileSync(path));
	assert.deepEqual([0, 1, 2, 3, 4].map((y) => frame?.pixels[y * 3 * 4]), [10, 10, 20, 20, 30]);
});

test("a bad strip is refused and drops the frame", () => {
	const path = join(dir, "bad.png");
	const failed = /^\[capture_frame failed/;
	assert.match(receiveFrameStrip(strip(3, 5, 2, 1, 0), path), failed); // never started
	assert.match(receiveFrameStrip(strip(3, 5, 0, 6, 0), path), failed); // too many rows
	assert.match(receiveFrameStrip(strip(99999, 5, 0, 1, 0), path), failed);
	assert.equal(receiveFrameStrip(strip(3, 5, 0, 1, 0), path), "more");
	assert.match(receiveFrameStrip(strip(3, 5, 3, 1, 0), path), failed); // skipped rows
	assert.match(receiveFrameStrip(strip(3, 5, 1, 1, 0), path), failed); // already dropped
});

test("tiles land in a grid that respects maxSide", async () => {
	const tiles = [40, 120, 200].map((value) => {
		const frame = new Surface(400, 200);
		frame.pixels.fill(value);
		const path = join(dir, `${value}.png`);
		writeFileSync(path, encodePng(frame));
		return { angle: `v${value}`, path };
	});
	const sheet = stitchTiles(tiles, 600);
	assert.deepEqual([sheet.width, sheet.height], [600, 300]);
	const middle = (column: number, row: number) => sheet.pixels[((row * 150 + 100) * 600 + column * 300 + 150) * 4];
	assert.deepEqual([middle(0, 0), middle(1, 0), middle(0, 1), middle(1, 1)], [40, 120, 200, 24]);

	const { path, bytes, mimeType } = await writeSheet(sheet, join(dir, "sheet"));
	assert.deepEqual(readFileSync(path), bytes);
	if (process.platform === "darwin") {
		assert.equal(mimeType, "image/jpeg");
		assert.equal(bytes.readUInt16BE(0), 0xffd8);
	} else {
		assert.deepEqual(pngSize(bytes), { width: 600, height: 300 });
	}
});
