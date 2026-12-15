"""Full-resolution UI reference images from sources that allow fetching, plus numbered contact sheets to pick from.

    python ui-refs.py iig screen "Inventory" <outdir> [--n 16] [--since 2024]   interfaceingame.com, one screen type across games
    python ui-refs.py iig game "Hades" <outdir> [--n 30]           interfaceingame.com, every screen of one game
    python ui-refs.py appstore "Brawl Stars" <outdir> [--n 12]     current App Store screenshots, full size (mobile games)
    python ui-refs.py steam "Slay the Spire" <outdir> [--n 12]     the game's current Steam store screenshots (1920x1080)
    python ui-refs.py yt "<query>" <outdir> [--videos 2] [--frames 6] [--recent]   1080p YouTube stills; --recent = newest uploads
    python ui-refs.py yt "<video url>" <outdir> --at 0:42,1:15,3:08                 exact moments from a video you picked
    python ui-refs.py sheet <outdir>                               rebuild <outdir>/sheet.jpg from the images in it

Every fetch saves NN-<slug>.<ext> into <outdir>, records file -> source in <outdir>/sources.json, and rebuilds sheet.jpg,
whose cell numbers match the NN prefixes. Each cell also shows the capture year, orange when it's over two years old:
a live game's UI from back then is usually a different UI now. Read the sheet, not each file.

Game UI Database (gameuidatabase.com) sets ai-input=no in robots.txt: never fetch it. The user drops screenshots from
it into <outdir> by hand and `sheet` folds them in.
"""
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import date
from html import unescape
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
IIG_API = "https://interfaceingame.com/wp-json/wp/v2"
CELL_W, CELL_H = 640, 360  # big enough to see bevels and stroke weights, small enough for 16 cells in one Read
SHEET_COLS = 4
STALE_AFTER_YEARS = 2
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp"}
VIDEO_SUFFIXES = {".mp4", ".webm", ".mov", ".mkv", ".gif"}


def get(url: str) -> bytes:
	request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en"})
	with urllib.request.urlopen(request, timeout=30) as response:
		return response.read()


def get_json(url: str):
	return json.loads(get(url))


def slug(text: str) -> str:
	return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60]


def next_index(outdir: Path) -> int:
	taken = [int(p.name[:2]) for p in outdir.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES and p.name[:2].isdigit()]
	return max(taken, default=0) + 1


def read_sources(outdir: Path) -> dict[str, dict]:
	"""file -> {"url", "date"}. Older sources.json files map file -> url string, with no date."""
	sources_path = outdir / "sources.json"
	raw = json.loads(sources_path.read_text()) if sources_path.exists() else {}
	return {name: entry if isinstance(entry, dict) else {"url": entry, "date": ""} for name, entry in raw.items()}


def record_sources(outdir: Path, entries: dict[str, dict]) -> None:
	sources = read_sources(outdir)
	sources.update(entries)
	(outdir / "sources.json").write_text(json.dumps(sources, indent=1))


def save_all(outdir: Path, items: list[tuple[str, str, str]]) -> None:
	"""items: (title, url, YYYY-MM-DD capture date). Skips urls already saved so reruns add instead of duplicating."""
	outdir.mkdir(parents=True, exist_ok=True)
	known_urls = {entry["url"] for entry in read_sources(outdir).values()}
	index = next_index(outdir)
	saved: dict[str, dict] = {}
	for title, url, captured in items:
		if url in known_urls:
			continue
		suffix = Path(urllib.parse.urlparse(url).path).suffix.lower()
		is_video = suffix in VIDEO_SUFFIXES
		if suffix and not is_video and suffix not in IMAGE_SUFFIXES:  # iig's media list also carries zips
			continue
		if is_video or suffix not in IMAGE_SUFFIXES:
			suffix = ".jpg"
		file_name = f"{index:02d}-{slug(title)}{suffix}"
		try:
			if is_video:
				# iig's mobile screens are short clips that end on the settled screen
				subprocess.run(
					["ffmpeg", "-loglevel", "error", "-sseof", "-0.5", "-i", url, "-frames:v", "1", "-q:v", "2", "-y", str(outdir / file_name)],
					check=True,
				)
			else:
				(outdir / file_name).write_bytes(get(url))
		except Exception as error:
			print(f"skip {url}: {error}")
			continue
		saved[file_name] = {"url": url, "date": captured}
		print(f"{file_name}  {captured}  {title}")
		index += 1
	record_sources(outdir, saved)
	write_sheet(outdir)


def iig_items(media: list[dict]) -> list[tuple[str, str, str]]:
	return [(unescape(m["title"]["rendered"]), m["source_url"], m["date"][:10]) for m in media]


def iig_screen(screen: str, outdir: Path, count: int, since: int | None) -> None:
	after = f"&after={since}-01-01T00:00:00" if since else ""
	media = get_json(f"{IIG_API}/media?search={urllib.parse.quote(screen)}&per_page={min(count, 100)}{after}&_fields=title,source_url,date")
	save_all(outdir, iig_items(media))


def iig_game(game: str, outdir: Path, count: int, since: int | None) -> None:
	games = get_json(f"{IIG_API}/games?search={urllib.parse.quote(game)}&per_page=5&_fields=id,title")
	if not games:
		sys.exit(f"interfaceingame has no game matching {game!r}")
	print("matched:", ", ".join(unescape(g["title"]["rendered"]) for g in games), "-> using the first")
	game_title = unescape(games[0]["title"]["rendered"])
	media = get_json(f"{IIG_API}/media?parent={games[0]['id']}&per_page={min(count, 100)}&_fields=title,source_url,date")
	if not media:  # older entries don't attach media to the game post; their titles end in "– <game>" instead
		found = get_json(f"{IIG_API}/media?search={urllib.parse.quote(game_title)}&per_page=100&_fields=title,source_url,date")
		media = [m for m in found if unescape(m["title"]["rendered"]).endswith(game_title)][:count]
	if since:
		media = [m for m in media if int(m["date"][:4]) >= since]
	if media and int(media[0]["date"][:4]) <= date.today().year - STALE_AFTER_YEARS:
		print(f"note: captured {media[0]['date'][:10]}; for a live game, appstore/steam/yt --recent show the current UI")
	save_all(outdir, iig_items(media))


def appstore(game: str, outdir: Path, count: int) -> None:
	found = get_json(f"https://itunes.apple.com/search?term={urllib.parse.quote(game)}&entity=software&limit=1&country=us")["results"]
	if not found:
		sys.exit(f"the App Store has no app matching {game!r}")
	app = found[0]
	listed = app["currentVersionReleaseDate"][:10]  # the listing is at least this fresh; shots can be a version or two older
	print(f"matched: {app['trackName']} (listing updated {listed})")
	shots = (app.get("ipadScreenshotUrls") or app.get("screenshotUrls", []))[:count]  # the iphone set is the same art cropped
	print("store shots are marketing: mostly gameplay under slogans. For current menus, yt <menu tour url> --at works better")
	# thumbnail urls end in /<w>x<h>bb.png; an oversized box returns the original resolution
	full = [shot.rsplit("/", 1)[0] + "/9999x9999bb.png" for shot in shots]
	save_all(outdir, [(f"{app['trackName']} {number + 1}", url, listed) for number, url in enumerate(full)])


def steam(game: str, outdir: Path, count: int) -> None:
	found = get_json(f"https://store.steampowered.com/api/storesearch/?term={urllib.parse.quote(game)}&cc=us&l=en")["items"]
	if not found:
		sys.exit(f"steam has no app matching {game!r}")
	app = min(found, key=lambda item: len(item["name"]))  # DLC and bundles share the name and outrank the game itself
	print(f"matched: {app['name']} ({app['id']})")
	details = get_json(f"https://store.steampowered.com/api/appdetails?appids={app['id']}&l=en")[str(app["id"])]["data"]
	shots = details.get("screenshots", [])[:count]
	fetched = date.today().isoformat()  # the store page carries the current shots, so the fetch date is the honest one
	save_all(outdir, [(f"{app['name']} {s['id']}", s["path_full"].split("?")[0], fetched) for s in shots])


def seconds_of(stamp: str) -> float:
	minutes, _, rest = stamp.rpartition(":")
	return float(minutes or 0) * 60 + float(rest)


def youtube(query: str, outdir: Path, videos: int, frames: int, recent: bool, stamps: list[float] | None) -> None:
	"""query is a search, or a video url when you already know a good menu tour; stamps pick exact moments in it."""
	search = "ytsearchdate" if recent else "ytsearch"
	target = query if query.startswith("http") else f"{search}{videos}:{query}"
	listing = subprocess.run(
		["yt-dlp", target, "--flat-playlist", "--print", "%(id)s\t%(duration)s\t%(title)s"],
		capture_output=True, text=True, check=True,
	).stdout.strip().splitlines()
	outdir.mkdir(parents=True, exist_ok=True)
	saved: dict[str, dict] = {}
	index = next_index(outdir)
	for line in listing:
		video_id, duration_text, title = line.split("\t", 2)
		print(f"video {video_id}  {title}")
		duration = float(duration_text) if duration_text not in ("NA", "None", "") else 600.0
		upload_date, stream_url = subprocess.run(
			["yt-dlp", "-f", "bv*[height<=1080][ext=mp4]/bv*[height<=1080]", "--print", "upload_date", "--print", "urls", f"https://www.youtube.com/watch?v={video_id}"],
			capture_output=True, text=True, check=True,
		).stdout.strip().splitlines()[:2]
		uploaded = f"{upload_date[:4]}-{upload_date[4:6]}-{upload_date[6:8]}" if upload_date.isdigit() else ""
		moments = stamps or [duration * (frame + 1) / (frames + 1) for frame in range(frames)]  # evenly spaced skips intro and outro
		for seconds in moments:
			file_name = f"{index:02d}-{slug(title)[:40]}-{int(seconds)}s.jpg"
			subprocess.run(
				["ffmpeg", "-loglevel", "error", "-ss", f"{seconds:.1f}", "-i", stream_url, "-frames:v", "1", "-q:v", "2", "-y", str(outdir / file_name)],
				check=True,
			)
			saved[file_name] = {"url": f"https://www.youtube.com/watch?v={video_id}&t={int(seconds)}", "date": uploaded}
			print(f"  {file_name}")
			index += 1
	record_sources(outdir, saved)
	write_sheet(outdir)


def write_sheet(outdir: Path) -> None:
	files = sorted(p for p in outdir.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES and p.name != "sheet.jpg")
	if not files:
		sys.exit("no images")
	rows = (len(files) + SHEET_COLS - 1) // SHEET_COLS
	sheet = Image.new("RGB", (CELL_W * SHEET_COLS, CELL_H * rows), "black")
	draw = ImageDraw.Draw(sheet)
	font = ImageFont.load_default(size=30)
	sources = read_sources(outdir)
	stale_year = date.today().year - STALE_AFTER_YEARS
	for position, file in enumerate(files):
		try:
			image = Image.open(file).convert("RGB")
		except Exception as error:
			print(f"sheet skips {file.name}: {error}")
			continue
		image.thumbnail((CELL_W, CELL_H))
		cell_x = (position % SHEET_COLS) * CELL_W
		cell_y = (position // SHEET_COLS) * CELL_H
		sheet.paste(image, (cell_x + (CELL_W - image.width) // 2, cell_y + (CELL_H - image.height) // 2))
		label = file.name[:2] if file.name[:2].isdigit() else file.stem[:12]
		captured = sources.get(file.name, {}).get("date", "")
		year = captured[:4] if captured else "?"
		is_stale = not captured or int(year) <= stale_year
		draw.rectangle((cell_x, cell_y, cell_x + 16 + 20 * (len(label) + 5), cell_y + 40), fill="black")
		draw.text((cell_x + 8, cell_y + 4), label, fill="yellow", font=font)
		draw.text((cell_x + 8 + 20 * (len(label) + 1), cell_y + 4), year, fill="orange" if is_stale else "white", font=font)
	sheet.save(outdir / "sheet.jpg", quality=82)
	print(f"wrote {outdir / 'sheet.jpg'} ({len(files)} images)")


def option(args: list[str], name: str, default: int | None) -> int | None:
	return int(args[args.index(name) + 1]) if name in args else default


def main(args: list[str]) -> None:
	sys.stdout.reconfigure(encoding="utf-8")  # titles carry en dashes; the windows console codepage mangles them
	if len(args) < 2:
		sys.exit(__doc__)
	command = args[0]
	if command == "iig" and len(args) >= 4:
		fetch = {"screen": iig_screen, "game": iig_game}[args[1]]
		fetch(args[2], Path(args[3]), option(args, "--n", 16 if args[1] == "screen" else 30), option(args, "--since", None))
	elif command == "appstore" and len(args) >= 3:
		appstore(args[1], Path(args[2]), option(args, "--n", 12))
	elif command == "steam" and len(args) >= 3:
		steam(args[1], Path(args[2]), option(args, "--n", 12))
	elif command == "yt" and len(args) >= 3:
		youtube(args[1], Path(args[2]), option(args, "--videos", 2), option(args, "--frames", 6), "--recent" in args,
			[seconds_of(stamp) for stamp in args[args.index("--at") + 1].split(",")] if "--at" in args else None)
	elif command == "sheet":
		write_sheet(Path(args[1]))
	else:
		sys.exit(__doc__)


if __name__ == "__main__":
	main(sys.argv[1:])
