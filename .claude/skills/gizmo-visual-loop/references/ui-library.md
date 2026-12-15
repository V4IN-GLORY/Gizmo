# UI reference library

The screens themselves are not bundled with Gizmo. If `~/.gizmo/ui-refs/library/` is missing, build it first (see "Getting more"), or use the written rules below on their own. A full library is about 167 screens from 19 games with crafted UI, stored as `~/.gizmo/ui-refs/library/<look>/<game>/`. Each folder has `sheet.jpg` and `sources.json` (url and capture date per file). Every cell shows its number (matching the `NN-` file prefix) and its capture year, orange when it's over two years old. Read the sheet first; open one file only to judge an edge or a stroke weight.

Use it for two things: a starting mood board before any searching, and a quick answer to "how do good games get depth here" when a pass looks flat. It's a style reference, never something to trace (see "Match the look, don't copy" in SKILL.md).

## How fresh it is

- Finished games keep the UI they shipped with, so an old capture is still the real thing: Hades, Hollow Knight, Splatoon 2, Animal Crossing, Hi-Fi Rush, Rollerdrome.
- The Finals (2023 capture) is live, but its red game-show style has held since launch. Trust the style, check current screens before matching a specific layout.
- Live games redesign. A Brawl Stars or Fortnite shot from 2020 shows a UI that no longer exists. Their refs have to be current or they teach a look the game itself dropped.
- Store pages (App Store, Steam) are current but they're marketing: mostly gameplay with slogans over it. Brawl Stars, Clash Royale, Fortnite, Genshin and Overwatch had no menus in their store shots at all, so they aren't in the library.
- For a live game's current menus, find a recent menu tour or update video and pull exact moments with `yt "<url>" --at`. Searching YouTube blind mostly returns clickbait (a Brawl Stars "menu tour" search came back as QR-code videos).

## Getting more

`scripts/ui-refs.py` fetches from sources that allow it and builds the same numbered, dated sheets:

| source | command | gives |
|---|---|---|
| interfaceingame.com, one screen across games | `python scripts/ui-refs.py iig screen "Shop" refs/shop --n 16 --since 2024` | real menus; newest first, mostly AAA |
| interfaceingame.com, one game | `python scripts/ui-refs.py iig game "The Bazaar" refs/bazaar` | every screen they captured; warns when the capture is old |
| YouTube, a video you picked | `python scripts/ui-refs.py yt "https://youtu.be/<id>" refs/x --at 0:42,1:15,3:08` | 1080p stills at exact moments: the way to get current live-game menus |
| YouTube, a search | `python scripts/ui-refs.py yt "<game> all menus walkthrough" refs/x --videos 2 --frames 8 --recent` | evenly spaced stills from the newest uploads; prune hard |
| App Store | `python scripts/ui-refs.py appstore "Clash of Clans" refs/coc` | current marketing shots, full size; a few show UI |
| Steam store | `python scripts/ui-refs.py steam "Hades" refs/hades --n 12` | current 1920x1080 marketing shots, mostly gameplay |
| Roblox games | save the game page's store screenshots into the folder, then `python scripts/ui-refs.py sheet refs/x` | the game's store screenshots |
| anything the user drops in | `python scripts/ui-refs.py sheet refs/x` | folds hand-added files into the sheet |

**Game UI Database (gameuidatabase.com) sets `ai-input=no` in robots.txt. Never fetch it.** It's the best index there is, so ask the user to browse it and save screenshots into the refs folder, then run `sheet`.

To build the library, run `iig game "<game>"` into `~/.gizmo/ui-refs/library/<look>/<slug>` for each iig row below (`appstore` for Clash of Clans, Squad Busters and Hearthstone). Then delete the key-art, credits and gameplay-only cells. Cell numbers cited below come from the original library, so yours can differ.

## What the polished versions do (and the generated look doesn't)

Read off the sheets below. These are the rules that `gizmo-ui` "Not the generic look" and the `audit_ui` checks come from.

| tell in generated UI | what the refs do instead | see |
|---|---|---|
| light or white stroke around every rounded box | edges are a **darker** shade of the fill or a gold frame, never a pale rim. A bright outline marks the selected item, once per screen | the-bazaar 03 and 06, ball-x-pit 05, marvel-rivals 09 (only the picked tile is outlined yellow) |
| one corner radius on everything | corners are a choice per element: cut/beveled frames and round medallions (The Bazaar), slanted panels (Marvel Rivals, Hi-Fi Rush), dead square (The Finals, Rollerdrome, Dispatch, Clair Obscur), organic blobs (Animal Crossing) | the-bazaar 05, marvel-rivals 07, the-finals 06, rollerdrome 09, hi-fi-rush 05, animal-crossing 08 |
| depth from nothing, or one soft gradient over the whole box | a **bottom lip** or darker lower edge plus a lighter top, gold trim catching light, hard shadows under props | the-bazaar 09 and 11 (Exit/Ready buttons), clash-of-clans 03 and 07 (Join Clan, Claim) |
| bold heavy font on every label | heavy or display face only for titles, numbers and button labels. Descriptions are regular weight, smaller | the-bazaar 03 (serif titles, plain body), dispatch 07, clair-obscur 06, ball-x-pit 10 |
| flat fill on flat fill at one value | flat fills are fine when the **values step**: background, panel a step off it, tiles another step. The art (items, chests, portraits) carries the rendering | the-bazaar 03, clash-of-clans 07, squad-busters 03 |
| every surface a rectangle | arches, ribbons, file folders, book spreads, brushed tags, parallelograms | the-bazaar 05, dispatch 05, ball-x-pit 07, clair-obscur 01, marvel-rivals 07, hearthstone 08 |
| accent colour sprayed everywhere | one CTA colour, saved for the action | marvel-rivals 07 and 09 (yellow), the-finals 05 and 06 (yellow on red), rollerdrome 01 and 09 (yellow), the-bazaar 11 (blue Ready) |
| blank background behind the panel | painted smoke vignette, blurred scene behind a dark scrim, a saturated brand-colour stage, or the world itself | clair-obscur 02, the-finals 06 and 10 (red stage), control-resonant 02, the-bazaar 09, hollow-knight 07 |
| selection shown as a glowing stroke | a fill swap plus a marker (arrow, notch, ornament) | hi-fi-rush 05 and 07, hollow-knight 11, clair-obscur 12 |
| everything centred | lists and body text left-aligned on a grid. Centring is for titles and single CTAs | clair-obscur 04, ball-x-pit 10, marvel-rivals 12, the-bazaar 03 |

## The library

| look | game | year | strongest cells | what to take from it |
|---|---|---|---|---|
| chunky-mobile | the-bazaar | 2025 | 03 challenges, 05 prize pass, 06 career, 09 and 11 lobby | the current reference for "bold but crafted": gold-trimmed dark-purple panels, serif display titles over plain body, lipped buttons, arch-shaped reward cards, one blue CTA. Closest to what Roblox players expect, without the template look |
| chunky-mobile | clash-of-clans | 2026 | 03 clan map, 06 war, 07 reward path, 08 chat | Supercell's current house style: outlined display text, chunky lipped Claim/Join buttons, green check path, dark translucent side panels |
| chunky-mobile | squad-busters | 2025 | 03 collection grid, 06 mod cards | rarity-coloured portrait tiles with star rows, slanted tilted headers |
| ornate | clair-obscur | 2025 | 01 merchant, 02 and 06 character, 04 tutorial, 08 victory | brushed-paint frames and smoke vignettes, small caps serif, almost no boxes: type and ornament carry it |
| ornate | slay-the-spire | 2026 | 07 mode cards, 08 dialog, 10 stats | hand-painted torn-paper plates, ribbon buttons, slight rotation |
| ornate | hearthstone | 2026 | 05 rewards, 08 hero select, 09 packs | physical objects as UI: wood frames, arched portrait plates, gold-rimmed packs |
| ornate | hades | 2020, finished | 04 and 05 boon choice, 07 mirror, 08 shop, 10 weapon | gold filigree frames on dark translucent panels, letterspaced small-caps titles, selected row gets the brighter frame |
| ornate | hollow-knight | 2019, finished | 07 video options, 09 main menu, 11 options | no boxes at all: type, ornament dividers and fleur selection markers on a vignette |
| sleek | the-finals | 2023, live | 02 store, 06 contracts, 08 mastery, 11 scoreboard, 12 results | game-show branding: saturated red stage, condensed italic caps, square dark-red cards with thin rules, yellow only for rewards and the CTA, huge numbers. The template look's opposite: no rounding, no rims, loud through colour and type alone |
| sleek | rollerdrome | 2023, finished | 01 results, 08 leaderboard, 09 and 10 stage select, 13 dialog | dark slate panels with hairline teal frames, wide geometric caps, one yellow START bar, big letter-grade numerals |
| sleek | control-resonant | 2026 | 01 map, 03 archives, 05 quest log, 06 and 12 inventory, 10 upgrades | almost no panels: text and thin rules over a blurred scene, white fill marks the selected row, one cyan accent |
| sleek | pragmata | 2026 | 07 training, 09 status, 10 map, 13 archive | sci-fi blue: thin bright frames, angled header tabs, holographic blueprints, orange for the active objective only |
| sleek | 007-first-light | 2026 | 03 and 04 fail screens, 11 gadgets, 12 tutorials, 14 missions | cinematic restraint: tiny letterspaced caps, hairline dividers, photo cards with one gold edge, red smoke backdrop |
| sleek | marvel-rivals | 2024 | 07 team-up, 09 customize, 10 history, 12 achievements | pale slanted panels, italic condensed headings, yellow CTA and yellow selected-tile frame, dense left-aligned lists |
| playful | dispatch | 2026 | 05 review, 06 upgrade, 07 database, 08 episode | office-file folders and paper cards on a dark board, orange CTA, comic portraits in a bottom roster |
| playful | ball-x-pit | 2026 | 04 unlock, 05 blueprint, 07 and 08 book, 10 stats | dark plum panels with thin carved frames, hand-lettered display face, a book spread as a menu |
| playful | hi-fi-rush | 2023, finished | 05 difficulty, 07 main menu, 10 shop, 11 categories | comic-book slants, yellow selection bar with an arrow, black panels with red edge accents |
| playful | splatoon-2 | 2019, finished | 04 results, 11 and 12 menu tabs | ink-splat shapes, tilted headers, striped panels, tabs that differ in colour per tab |
| playful | animal-crossing | 2020, finished | 08 crafting, 09 inventory, 10 and 11 miles | paper textures, dotted leader lines, pill buttons, soft cream palette with one saturated accent |
