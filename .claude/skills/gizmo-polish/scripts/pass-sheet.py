"""Pass images for the visual loop.

compare OUT RENDER... --ref MAIN_REF [--phone 0.45]
    OUT-gray.png    every render in grayscale, side by side
    OUT-phone.png   every render shrunk to phone scale and blown back up, so mushy detail shows
    OUT-vs-ref.png  main ref | first render, same height
strip OUT.png FRAME... [--labels a,b,c] [--vertical]
    one labelled filmstrip (motion frames or a size sweep)
"""
import argparse
import os

from PIL import Image, ImageDraw, ImageOps

BACKDROP = (18, 18, 20)
LABEL_COLOR = (255, 220, 0)
LABEL_HEIGHT = 22
GAP = 8
MAX_COMPARE_HEIGHT = 900


def load(path):
    return Image.open(path).convert("RGB")


def fit_height(image, height):
    width = max(1, round(image.width * height / image.height))
    return image.resize((width, height), Image.LANCZOS)


def join(images, labels=None, vertical=False):
    label_height = LABEL_HEIGHT if labels else 0
    if vertical:
        width = max(image.width for image in images)
        height = sum(image.height + label_height for image in images) + GAP * (len(images) - 1)
    else:
        width = sum(image.width for image in images) + GAP * (len(images) - 1)
        height = max(image.height for image in images) + label_height
    sheet = Image.new("RGB", (width, height), BACKDROP)
    draw = ImageDraw.Draw(sheet)
    x = y = 0
    for index, image in enumerate(images):
        if labels:
            draw.text((x + 4, y + 4), labels[index], fill=LABEL_COLOR)
        sheet.paste(image, (x, y + label_height))
        if vertical:
            y += image.height + label_height + GAP
        else:
            x += image.width + GAP
    return sheet


def compare(args):
    renders = [load(path) for path in args.renders]
    names = [os.path.basename(path) for path in args.renders]

    grays = [ImageOps.grayscale(render).convert("RGB") for render in renders]
    join(grays, names).save(f"{args.out}-gray.png")

    phones = []
    for render in renders:
        small_size = (max(1, round(render.width * args.phone)), max(1, round(render.height * args.phone)))
        phones.append(render.resize(small_size, Image.LANCZOS).resize(render.size, Image.NEAREST))
    join(phones, names).save(f"{args.out}-phone.png")

    reference = load(args.ref)
    height = min(reference.height, renders[0].height, MAX_COMPARE_HEIGHT)
    pair = [fit_height(reference, height), fit_height(renders[0], height)]
    join(pair, ["main ref", names[0]]).save(f"{args.out}-vs-ref.png")
    print(f"wrote {args.out}-gray.png, -phone.png, -vs-ref.png ({len(renders)} renders)")


def strip(args):
    frames = [load(path) for path in args.frames]
    labels = args.labels.split(",") if args.labels else [os.path.splitext(os.path.basename(path))[0] for path in args.frames]
    if len(labels) != len(frames):
        raise SystemExit(f"{len(labels)} labels for {len(frames)} frames")
    if not args.vertical:
        height = min(frame.height for frame in frames)
        frames = [fit_height(frame, height) for frame in frames]
    join(frames, labels, args.vertical).save(args.out)
    print(f"wrote {args.out} ({len(frames)} frames)")


parser = argparse.ArgumentParser()
commands = parser.add_subparsers(dest="command", required=True)

compare_parser = commands.add_parser("compare")
compare_parser.add_argument("out")
compare_parser.add_argument("renders", nargs="+")
compare_parser.add_argument("--ref", required=True)
compare_parser.add_argument("--phone", type=float, default=0.45)
compare_parser.set_defaults(run=compare)

strip_parser = commands.add_parser("strip")
strip_parser.add_argument("out")
strip_parser.add_argument("frames", nargs="+")
strip_parser.add_argument("--labels")
strip_parser.add_argument("--vertical", action="store_true")
strip_parser.set_defaults(run=strip)

parsed = parser.parse_args()
parsed.run(parsed)
