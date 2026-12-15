"""Step 2 of gizmo-optimization: map a game's source for the scan subagent.

  python hitmap.py <root> <folder> [<folder> ...] --out <map.txt>

Covers every .lua/.luau under the folders (Packages, vendored code, specs and stories skipped).
The map written to --out lists, per file in reading order: side, lines, --!native, hot entry
points with named handlers resolved, who requires it, and pattern hits. The subagent reads every
file it lists. The hits are hints so nothing obvious gets skimmed past; they don't decide what
gets read. Prints one summary line.
"""

import re
import sys
from pathlib import Path

SKIP_DIRS = {"Packages", "DevPackages", "ServerPackages", "_Index", "node_modules", "vendor", "Vendor", ".git"}
SKIP_SUFFIXES = (".spec", ".story", ".test")
LINES_PER_AREA = 20

ENTRIES = [
    ("frame", re.compile(r"\b(Heartbeat|RenderStepped|Stepped|PreRender|PreSimulation|PostSimulation|PreAnimation)"
                         r"\s*:\s*Connect(?:Parallel)?\s*\(\s*([\w.:]*)")),
    ("frame", re.compile(r"\b(BindToRenderStep)\s*\(.*,\s*([\w.:]+)\s*\)\s*$")),
    ("loop", re.compile(r"^\s*(while)\s+(?:true|task\.wait|wait)\b()")),
    ("remote", re.compile(r"\.(OnServerEvent|OnClientEvent)\s*:\s*Connect\s*\(\s*([\w.:]*)")),
    ("remote", re.compile(r"\.(OnServerInvoke|OnClientInvoke)\s*=\s*([\w.:]*)")),
    ("event", re.compile(r"\.(DescendantAdded|DescendantRemoving|ChildAdded|ChildRemoved|Changed|AttributeChanged|Touched)"
                         r"\s*:\s*Connect\s*\(\s*([\w.:]*)")),
    ("event", re.compile(r"(Get(?:Attribute|Property)ChangedSignal)\([^)]*\)\s*:\s*Connect\s*\(\s*([\w.:]*)")),
]

# (name, listed, pattern): unlisted areas are too common to list line by line and print as a count.
AREAS = [
    ("npc", True, r":(ComputeAsync|CreatePath|MoveTo)\s*\(|MoveToFinished|PathfindingService"),
    ("getter", True, r":(GetPlayers|GetTagged|GetPlayingAnimationTracks|GetTouchingParts|GetConnectedParts|GetJoints"
                     r"|GetAttributes|GetBoundingBox|GetExtentsSize)\s*\("),
    ("anim", True, r":LoadAnimation\s*\("),
    ("move", True, r"SetPrimaryPartCFrame|:(PivotTo|TranslateBy|BulkMoveTo)\s*\("),
    ("algo", True, r"table\.(sort|find|clone)\s*\(|table\.remove\s*\([^,()]+,\s*1\s*\)|table\.insert\s*\([^,()]+,\s*1\s*,"
                   r"|:(JSONEncode|JSONDecode)\s*\(|(string\.|:)(split|gsub|gmatch|rep)\s*\("),
    ("leak", True, r"\[\s*(player|plr|char|character|Player|Character|userId|UserId|[\w.]+\.UserId)\s*\]\s*=[^=]"),
    ("state", True, r"Instance\.new\s*\(\s*[\"'](Bool|Int|Number|String|Object|CFrame|Vector3|Color3)Value[\"']"),
    ("gen", True, r"math\.noise\s*\(|:(WriteVoxels|ReadVoxels|FillBlock|FillBall|FillRegion|FillCylinder|FillWedge)\s*\("),
    ("hit", True, r"\.Touched\s*:\s*Connect|:GetTouchingParts\s*\(|:AddItem\s*\("),
    ("fx", True, r":Emit\s*\(|Instance\.new\s*\(\s*[\"'](Sound|ParticleEmitter|Beam|Trail|PointLight|SpotLight|SurfaceLight"
                 r"|Highlight|BillboardGui)[\"']"),
    ("ui", True, r"TextScaled|:GetTextSize\s*\(|AbsoluteSize|AbsolutePosition|:ClearAllChildren\s*\(|ViewportFrame|AutomaticSize"),
    ("physics", True, r":(SetNetworkOwner|ApplyImpulse|ApplyAngularImpulse)\s*\(|AssemblyLinearVelocity\s*=[^=]"
                      r"|CollisionFidelity|Anchored\s*=\s*false"),
    ("parallel", True, r"task\.(desynchronize|synchronize)\s*\(|ConnectParallel"),
    ("deopt", True, r"\b(getfenv|setfenv|loadstring)\s*\("),
    ("yield", False, r":(WaitForChild|InvokeServer|InvokeClient)\s*\(|:Wait\s*\(\s*\)"),
    ("thread", False, r"task\.(spawn|defer|delay)\s*\(|coroutine\.(wrap|create)\s*\("),
    ("lookup", False, r":FindFirstChild\s*\(\s*[\"']"),
    ("print", False, r"^\s*(print|warn)\s*\("),
]
AREAS = [(name, listed, re.compile(pattern)) for name, listed, pattern in AREAS]

REQUIRE = re.compile(r"\brequire\s*\(([^)]*)\)")
LABEL = re.compile(r"debug\.profilebegin\s*\(\s*(?:[\"']([^\"']*)[\"'])?")
CLEANUP = re.compile(r"PlayerRemoving|CharacterRemoving|Destroying|AncestryChanged")
NATIVE = re.compile(r"^--!(native|optimize\s+2)")
IDENT = re.compile(r"[A-Za-z_]\w*")

HEADER = """MAP of {root}: {count} files, {lines} lines.
Per file: side, lines, native (--!native or --!optimize 2 at the top); hot entry points (frame =
per-frame signal, loop = while true / while task.wait, remote, event) with a named handler's
definition line (-> update@120); who requires it (* = that file has a per-frame handler or loop);
pattern hits as line numbers, or a count for the common ones. Hits are hints, not findings: most
hot spots match no pattern, and every file gets read in full either way.
"""


def stem_of(path: Path) -> str:
    name = path.name.split(".")[0]
    return path.parent.name if name == "init" else name


def side_of(rel: str) -> str:
    lowered = rel.lower()
    if ".server." in lowered or "server" in lowered.rsplit("/", 1)[0]:
        return "server"
    if ".client." in lowered or any(word in lowered for word in ("client", "starterplayer", "startergui", "startercharacter")):
        return "client"
    return "shared"


def code_lines(text: str):
    """(line number, code) with comments stripped; string contents aren't parsed, so a `--` inside one cuts it short."""
    in_block = False
    for number, line in enumerate(text.splitlines(), 1):
        if in_block:
            if "]]" in line or "]=]" in line:
                in_block = False
            continue
        stripped = line.lstrip()
        if stripped.startswith(("--[[", "--[=[")):
            in_block = "]]" not in stripped[4:] and "]=]" not in stripped[5:]
            continue
        cut = line.find("--")
        yield number, line if cut < 0 else line[:cut]


def scan(path: Path, rel: str) -> dict:
    text = path.read_text(encoding="utf-8", errors="replace")
    lines = list(code_lines(text))
    info = {
        "rel": rel, "stem": stem_of(path), "side": side_of(rel), "lines": text.count("\n") + 1,
        "native": any(NATIVE.match(line) for line in text.splitlines()[:5]),
        "entries": [], "areas": {}, "requires": set(), "labels": [], "requiredBy": [],
        "cleanup": bool(CLEANUP.search(text)),
    }
    for number, code in lines:
        for kind, pattern in ENTRIES:
            match = pattern.search(code)
            if match:
                info["entries"].append((kind, number, match.group(1), match.group(2)))
        for name, _, pattern in AREAS:
            if pattern.search(code):
                info["areas"].setdefault(name, []).append(number)
        for match in REQUIRE.finditer(code):
            names = IDENT.findall(match.group(1))
            if names:
                info["requires"].add(names[-1])
        match = LABEL.search(code)
        if match:
            info["labels"].append((match.group(1) or "<built at runtime>", number))
    # Resolve a named handler to where it's defined in the same file.
    definitions = {}
    for number, code in lines:
        match = re.search(r"function\s+(?:[\w]+[.:])*(\w+)\s*\(|(\w+)\s*=\s*function\b", code)
        if match:
            definitions.setdefault(match.group(1) or match.group(2), number)
    resolved = []
    for kind, number, signal, handler in info["entries"]:
        name = handler.replace(":", ".").split(".")[-1] if handler else ""
        if name in ("", "function"):
            resolved.append((kind, number, signal, ""))
        else:
            where = definitions.get(name)
            resolved.append((kind, number, signal, f" -> {name}@{where}" if where else f" -> {name} (not in file)"))
    info["entries"] = resolved
    info["hot"] = any(kind in ("frame", "loop") for kind, *_ in resolved)
    return info


def link_requires(files: list) -> None:
    by_stem = {}
    for info in files:
        by_stem.setdefault(info["stem"], []).append(info)
    for requirer in files:
        for name in requirer["requires"]:
            for target in by_stem.get(name, []):
                # A client and a server module can share a name; a script only reaches its own side.
                if target is requirer:
                    continue
                if "shared" in (target["side"], requirer["side"]) or target["side"] == requirer["side"]:
                    target["requiredBy"].append(requirer)


def describe(info: dict) -> list:
    out = [f"{info['rel']}  {info['side']}  {info['lines']} lines  native:{'yes' if info['native'] else 'no'}"]
    if info["entries"]:
        out.append("  " + " | ".join(f"{kind} {number} {signal}{handler}" for kind, number, signal, handler in info["entries"]))
    if info["requiredBy"]:
        out.append("  required by: " + ", ".join(requirer["rel"] + ("*" if requirer["hot"] else "") for requirer in info["requiredBy"]))
    parts = []
    for name, listed, _ in AREAS:
        hits = info["areas"].get(name)
        if not hits:
            continue
        if not listed:
            parts.append(f"{name} x{len(hits)}")
            continue
        shown = " ".join(map(str, hits[:LINES_PER_AREA])) + (f" +{len(hits) - LINES_PER_AREA}" if len(hits) > LINES_PER_AREA else "")
        if name == "leak" and not info["cleanup"]:
            shown += " (no PlayerRemoving/Destroying in file)"
        parts.append(f"{name} {shown}")
    if parts:
        out.append("  " + " | ".join(parts))
    return out


def main() -> None:
    args = sys.argv[1:]
    if "--out" not in args or args.index("--out") + 1 >= len(args):
        sys.exit(__doc__)
    at = args.index("--out")
    out_path = Path(args[at + 1]).expanduser()
    del args[at:at + 2]
    if len(args) < 2:
        sys.exit(__doc__)
    root = Path(args[0])
    files, models = [], []
    for folder in args[1:]:
        base = Path(folder) if Path(folder).is_absolute() else root / folder
        for path in sorted(base.rglob("*")):
            if any(part in SKIP_DIRS for part in path.parts):
                continue
            rel = path.relative_to(root).as_posix()
            if path.suffix in (".rbxm", ".rbxmx"):
                models.append(rel)
            elif path.suffix in (".lua", ".luau") and not path.stem.endswith(SKIP_SUFFIXES):
                files.append(scan(path, rel))
    link_requires(files)

    total = sum(info["lines"] for info in files)
    out = [HEADER.format(root=root.as_posix(), count=len(files), lines=total)]
    for info in files:
        out += describe(info)
    labels = [(label, info["rel"], number) for info in files for label, number in info["labels"]]
    out.append("\nEXISTING LABELS: " + ("; ".join(f"{label} @ {rel}:{number}" for label, rel, number in labels) or "none"))
    if models:
        out.append("MODELS (scripts inside aren't in this map; read them from Studio): " + ", ".join(models))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(out) + "\n", encoding="utf-8")
    print(f"{len(files)} files, {total} lines, map at {out_path.as_posix()}")


if __name__ == "__main__":
    main()
