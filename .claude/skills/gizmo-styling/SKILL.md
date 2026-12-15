---
name: gizmo-styling
description: Roblox UI stylesheets with Gizmo. StyleSheet, StyleRule, selectors, tokens, themes, the gizmo.Style helper, inspect_style for rules that do nothing, and screenshot_ui. Use when building or debugging UI styling.
---

# Stylesheets

Full grammar (selectors, queries, stylable properties per class, CSS map, Style Editor layout): `references/roblox-styling.md`. The project theme is `ReplicatedStorage.Design` (see gizmo-ui). Stories and controllers link it and never build their own.

`gizmo.Style` in `run_luau` has `Check`, `Apply` and `Selector` for writing rules, and `Read` for seeing what they did.

## Writing rules

```lua
local sheet = Instance.new("StyleSheet")
sheet:SetAttribute("Accent", Color3.fromRGB(90, 140, 255)) -- a token
local rule = Instance.new("StyleRule")
gizmo.Style.Selector(rule, "TextButton")
gizmo.Style.Apply(rule, "TextButton", { BackgroundColor3 = "$Accent", TextSize = 18 })
rule.Parent = sheet
local link = Instance.new("StyleLink")
link.StyleSheet = sheet
link.Parent = screenGui
```

- Selectors: class, `.Tag` (CollectionService), `#Name`, `:Hover`, `:Press`, `@StyleQuery`, joined by `>` (child) and `>>` (descendant). Nested StyleRules merge selectors. Compound selectors work (`TextLabel.Center`, `.Tab.Active > .Marker`).
- Other states (selected tab, active panel) are tags you add and remove.
- Tokens are StyleSheet attributes. Keep tokens in one sheet and rules in another, joined by `StyleDerive`. Swapping attributes reskins everything.
- `SetPropertyTransition(property, tweenInfo)` is the CSS transition.
- `::UICorner`, `::UIStroke`, `::UIGradient`, `::UIPadding` and `::UIShadow` spawn phantom children from a rule.
- `Path2D` styles like anything else (`Color3`, `Thickness`, `Visible`, `ZIndex`). Control points are set directly (`gizmo-ui/references/path2d.md`).
- **Precedence:** a direct value beats every rule. Among rules, more specific wins, then higher `StyleRule.Priority`. Give state rules explicit priorities (hover 1, active 2).

## Silent failures

- **A StyleLink on a tree not yet in StarterGui never resolves.** Parent the ScreenGui, then the link (Parent before `StyleSheet`), then `task.wait(0.2)` before any `GetStyled` read.
- **`SetProperties` silently ignores properties the class lacks.** `gizmo.Style.Apply` returns the refused names and `Check` does the same without applying. Abstract classes like `GuiObject` can't be checked.
- **`SelectorError` is never surfaced.** `gizmo.Style.Selector` returns it, or nil.
- **Plain property reads never see styled values.** Use `GetStyled("Prop")` or `gizmo.Style.Read(instance, {...})`. Only computed properties (`AbsoluteSize`, `TextBounds`) reflect styling.
- **A direct value equal to the class default counts as unset**, so class rules take it. Needing a default against a class rule means its own rule (`TextLabel.Center`).
- **A rule value equal to the class default arrives empty in a playtest.** Prefer non-default values. Otherwise re-set it with `rule:SetProperty` from a LocalScript at startup.
- **Whole sheets copied from edit into play are lossy** (plates lost `SliceCenter`/`ScaleType`). The client always builds its own (`Design.Build()` checks `RunService:IsRunning()`).
- **Team Create reverts StyleSheet deletes and renames**, plus every sheet made within ~1s. Only add sheets in edit mode and repoint links (`gizmo-ui/references/ui-labs-internals.md`).
- **A comma selector list can match nothing with no error.** Use one selector per rule, or verify with `inspect_style`.
- **`.Name` is a tag, `#Name` is the name.** First move when a rule does nothing: `GetTags()`.
- **A transition can bake its value into the instance.** Replacing a rule with `SetPropertyTransition` on a live sheet can leave the tweened value set directly, and then no rule can change it. Reset the property to its class default. This is behind "I fixed it and it broke again".

## Debugging a rule that does nothing

`inspect_style root=<path> properties=[...]` does the whole checklist in one call: tags, class, and per property the direct, styled and default values, which wins, and every rule (through StyleDerive) that sets it, with priority, value, SelectorError and class-default flags. Use `context=client` when edit and play disagree.

By hand: `SelectorError`, then `GetTags()`/`Name`, then `GetStyled` vs direct value. Then probe the same selector with `Rotation = 5`: if it applies, it's a precedence fight; if not, it's the selector.

## Live edits vs regenerating

Live patching causes the bake-in trap and half-applied states. Beyond a one-property check, change the generator and rerun it so the tree is exactly what the source says. Probe live, fix in the file.

## Looking at it

`screenshot_ui` (root, context plugin/client, scale) draws the tree in render order through `GetStyled` and returns a PNG.
- Boxes, strokes, gradients, corners, rotation and clipping are exact.
- Text is a 5x7 bitmap font. Check overflow with `TextFits`, never judge fonts or baselines by it.
- Published `upload_image` assets are real pixels. Other images are tinted placeholders, and ViewportFrames are labelled boxes.
- Uncovered viewport is a grey checker, and the text names the empty edges. Put a full-size backdrop behind a fixed stage.
- `UIGradient.Color` multiplies into `BackgroundColor3`, and a gradient's `Transparency` fades the whole element.
- "doesn't know how to finish a ui job" means an old server. Restart the client.

## Fonts

- Never Arimo Legacy (`LegacyArimo`, `Enum.Font.Legacy`/`LegacyArial`). Plain Arimo is fine.
- Avoid the clichés: Zekton, PressStart2P, Michroma, Orbitron-style wide futurism, and default SourceSans/Gotham/BuilderSans for anything themed.
- Only bundled families load (`rbxasset://fonts/families/<Name>.json`). Anything else falls back silently.
- The families: AccanthisADFStd, AmaticSC, Arimo, Balthazar, Bangers, BuilderExtended [300-800], BuilderMono [300/400/700], BuilderSans, ComicNeueAngular, Creepster, DenkOne, Fondamento, FredokaOne, GrenzeGotisch, Guru, HighwayGothic, Inconsolata, IndieFlower, JosefinSans, Jura [300-700], Kalam, LuckiestGuy, Merriweather, Michroma, Montserrat, Nunito, Oswald, PatrickHand, PermanentMarker, PressStart2P, Roboto, RobotoCondensed, RobotoMono, RomanAntique, Sarpanch, SourceSansPro, SpecialElite, TitilliumWeb [200-900], Ubuntu, Zekton.
- Montserrat, BuilderMono and BuilderExtended have no Enum: `Font.new(path, weight)` only.
- Good pairings: Jura SemiBold + BuilderMono, TitilliumWeb + Inconsolata, BuilderExtended for wide headers.
- Condensed to wide swaps grow text ~30%. Run a `TextFits` sweep after.

## Alignment

Check it with numbers: print `AbsolutePosition.Y + AbsoluteSize.Y / 2` for every label, icon and bar in a row, and make the centres equal.
- Pick each bar's centreline once and derive every child's Y from it.
- Mixed TextSizes centred on one Y don't share a baseline. Nudge the smaller ~2px down or bottom-align both.
- Centre a text stack as a group next to a big icon, not piece by piece.
- Underlines in the same bar sit on one line.
- Equal centres aren't equal baselines across fonts (BuilderMono caps sit high, Jura's low). After the numeric pass, nudge 2–3px and confirm in Studio.
- Re-check after any font swap. Glyph width moves ink, not frames.
- `UIListLayout` sorts by Name (`P1, P10, P2`) unless `SortOrder = LayoutOrder`.
- A fixed stage under `UIScale` lands on fractional pixels when anchor-centred. Use 1/20 scale steps and `UDim2.fromOffset(floor(...))`.
- `GetStyled` can lag a rule change by a frame. `task.wait()` before probing.

## Edit view vs playtest drift

1. **A stale client.** PlayerGui is copied at spawn. Check `playtest status`, and restart the playtest before debugging a mismatch.
2. **A controller older than its generator.** Diff the live script Source against the generator before assuming a workaround failed.
3. **The default-valued rule trap.** It only shows in play, so a rule isn't verified until seen in a fresh playtest.

Every generator edit is followed by a rerun, or a matching live patch to both instances and controller Source, and then a playtest restart before judging.
