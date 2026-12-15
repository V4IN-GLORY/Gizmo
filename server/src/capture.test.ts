import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import { framePath } from "./capture.js";

test("every view name gets its own safe file", () => {
	const names = ["iso", "chapel door", "tower door", "tower_door", "../../x", "a:b", "a?b", "\u5854"];
	const files = names.map((name) => basename(framePath("batch", name)));
	assert.equal(new Set(files).size, names.length);
	for (const file of files) assert.match(file, /^batch_[A-Za-z0-9_-]+\.png$/);
});
