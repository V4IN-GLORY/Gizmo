// Optional: turns a Blender Python script into preview MeshParts in ServerStorage.GizmoMeshes.
// usage: node server/scripts/mesh.mjs <script.py>      model, save, send to Studio
//        node server/scripts/mesh.mjs --restore [name] send saved meshes again, after reopening a place
// Needs Blender's path in GIZMO_BLENDER or ~/.gizmo/blender-path. Nothing is uploaded to Roblox.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const MAX_TRIANGLES = 20_000; // Roblox's limit for one mesh
const MAX_SOURCE_CHARS = 150_000; // Studio refuses scripts of 200,000 characters and up
const here = dirname(fileURLToPath(import.meta.url));
const stateDir = join(homedir(), ".gizmo");
const meshDir = join(stateDir, "meshes");

function fail(message) {
	console.error(message);
	process.exit(1);
}

function blenderPath() {
	const pathFile = join(stateDir, "blender-path");
	const path = process.env.GIZMO_BLENDER ?? (existsSync(pathFile) ? readFileSync(pathFile, "utf8") : "");
	if (!path.trim()) fail("Blender is not set up for Gizmo. Ask the user; don't install it yourself.");
	if (!existsSync(path.trim())) fail(`no Blender at ${path.trim()}`);
	return path.trim();
}

function model(script) {
	const output = join(meshDir, `${basename(script, extname(script))}.json`);
	rmSync(output, { force: true });
	const args = ["-b", "--factory-startup", "--python-exit-code", "1", "--python", join(here, "blender-export.py"), "--", resolve(script), output];
	try {
		execFileSync(blenderPath(), args, { encoding: "utf8", stdio: "pipe", timeout: 300_000 });
	} catch (error) {
		fail(`Blender failed:\n${`${error.stdout}${error.stderr}`.trim().split("\n").slice(-12).join("\n")}`);
	}
	if (!existsSync(output)) fail("Blender wrote no meshes");
	return output;
}

// "Prop/Piece" becomes a piece in the model Prop, pivoted at Blender's origin
function buildLuau(piece, restoring, geometry) {
	const [prop, part = "Mesh"] = piece.name.split("/");
	const name = JSON.stringify(piece.name);
	return `local A=game:GetService("AssetService") local S=game:GetService("ServerStorage") local U=Enum.ContentSourceType.Uri
local r=S:FindFirstChild("GizmoMeshes") if not r then r=Instance.new("Folder") r.Name="GizmoMeshes" r.Parent=S end
local o=r:FindFirstChild(${JSON.stringify(prop)}) if not o then o=Instance.new("Model") o.Name=${JSON.stringify(prop)} o.WorldPivot=CFrame.identity o.Parent=r end
local old=o:FindFirstChild(${JSON.stringify(part)}) if ${restoring} and old and old.MeshContent.SourceType==U then return "already uploaded" end
local v,n,f,g=${geometry}
local m=A:CreateEditableMesh() local a,b={},{}
for i=1,#v,3 do table.insert(a,m:AddVertex(Vector3.new(v[i],v[i+1],v[i+2]))) end
for i=1,#n,3 do table.insert(b,m:AddNormal(Vector3.new(n[i],n[i+1],n[i+2]))) end
for i=1,#f,3 do m:SetFaceNormals(m:AddTriangle(a[f[i]],a[f[i+1]],a[f[i+2]]),{b[g[i]],b[g[i+1]],b[g[i+2]]}) end
local p=A:CreateMeshPartAsync(Content.fromObject(m))
p.Name=${JSON.stringify(part)} p.Anchored=true p.Material=Enum.Material[${JSON.stringify(piece.material)}] p.Color=Color3.fromRGB(${piece.color}) p.CFrame=CFrame.new(${piece.center})
p:SetAttribute("GizmoMesh",${name}) p:SetAttribute("GizmoMeshSize",p.Size)
if old then old:Destroy() end p.Parent=o
for _,d in workspace:QueryDescendants("MeshPart") do if d:GetAttribute("GizmoMesh")==${name} and d.MeshContent.SourceType~=U then local k=d.Size/d:GetAttribute("GizmoMeshSize") d:ApplyMesh(p) d.Size=p.Size*k d:SetAttribute("GizmoMeshSize",p.Size) end end
return tostring(p.Size)`;
}

mkdirSync(meshDir, { recursive: true });
const [first, only] = process.argv.slice(2);
if (!first) fail("usage: mesh.mjs <script.py> | --restore [name]");
const files = first === "--restore"
	? readdirSync(meshDir).filter((file) => file.endsWith(".json") && (!only || file === `${only}.json`)).map((file) => join(meshDir, file))
	: [model(first)];

const client = new Client({ name: "gizmo-mesh", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(here, "../dist/index.js")], env: { ...process.env, GIZMO_MODE: "code" }, stderr: "ignore" }));
const execute = async (args) => {
	const result = await client.callTool({ name: "execute", arguments: args });
	return { ok: !result.isError, text: result.content.map((block) => block.text ?? "").join("") };
};
// run_luau only exists once a Studio has connected to this server
const deadline = Date.now() + 15_000;
while (!(await execute({ luau: "return 1" })).text.includes('"ok":true')) {
	if (Date.now() > deadline) fail("no Studio connected to Gizmo; the meshes are saved, run --restore once it is");
	await new Promise((done) => setTimeout(done, 500));
}
// sends geometry too long for one script ahead of the build, in parts
async function sendGeometry(piece) {
	const lists = [piece.vertices, piece.normals, piece.faces, piece.faceNormals];
	const inline = lists.map((list) => `{${list}}`).join(",");
	if (inline.length < MAX_SOURCE_CHARS) return inline;
	await execute({ luau: "gizmo.state.mesh={{},{},{},{}}" });
	for (const [index, list] of lists.entries()) {
		for (let start = 0; start < list.length; start += 15_000) {
			await execute({ luau: `local t=gizmo.state.mesh[${index + 1}] for _,x in {${list.slice(start, start + 15_000)}} do table.insert(t,x) end` });
		}
	}
	return "table.unpack(gizmo.state.mesh)";
}
let failed = false;
for (const piece of files.flatMap((file) => JSON.parse(readFileSync(file, "utf8")))) {
	const triangles = piece.faces.length / 3;
	if (triangles > MAX_TRIANGLES) {
		console.error(`${piece.name}: ${triangles} triangles, over Roblox's ${MAX_TRIANGLES} limit`);
		failed = true;
		continue;
	}
	const { ok: sent, text } = await execute({ luau: buildLuau(piece, first === "--restore", await sendGeometry(piece)) });
	const ok = sent && text.includes('"ok":true');
	failed ||= !ok;
	console.log(ok ? `${piece.name}: ${triangles} triangles, ${/"value":"([^"]*)"/.exec(text)?.[1]}` : `${piece.name} FAILED: ${text.slice(0, 600)}`);
}
await client.close();
process.exit(failed ? 1 : 0);
