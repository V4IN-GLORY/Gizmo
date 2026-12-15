---
name: gizmo-ui
description: Build Roblox UI components as UI Labs stories with Gizmo. Instances for structure, Vide only for state and motion, one *.story per component, checked with mount_story. Use for any menu, HUD, panel, component, story or storybook.
---

# UI components and stories

> **Visual work runs inside gizmo-visual-loop.** If this piece has no `refs/spec.md` yet, load gizmo-visual-loop first, pick the tier and do its grill and reference steps.

A component is a folder. `init.luau` returns `function(props) -> Instance`, and `<Name>.story.luau` beside it is the contract both UI Labs (the human) and `mount_story` (you) run. Never judge layout from AbsolutePosition numbers alone.

```
src/client/UI/
  UI.storybook.luau          { name = "Gizmo UI", storyRoots = { script.Parent } }
  Assets.luau                rbxassetids, the only place ids live (see gizmo-icons)
  Make.luau                  Label / Box / Image builders; pixels on the design stage, tags for rules
  Stage.luau                 Stage.new(parent, size?) fits a fixed-pixel stage; Stage.Dummy() mannequin
  HexStat/init.luau          component
  HexStat/HexStat.story.luau story
src/design/init.luau         Design.Build() -> StyleSheet; tokens + themes
src/client/<Name>.client.luau  controller: Stage + Design.Link, mounts the screen
```

## The loop

1. `mount_story story=<component path> controls={...} audit=true` mounts into `StarterGui.GizmoStory` (1280×720 unless `size`), links `ReplicatedStorage.Design`, and returns the screenshot plus the `audit_ui` report in one call. `screenshot=false` for audit only, `keep=true` to leave the mount for `inspect_style` / `run_luau`.
2. Edit, let Rojo sync, mount again. Every module the story reaches is loaded fresh from source, so the edit is what runs.
3. Alignment is numbers: `run_luau` printing `AbsolutePosition.Y + AbsoluteSize.Y / 2` per item in a row. The bitmap font can't show baselines.
4. Audit limits come from `refs/spec.md`. A FAIL is fixed before anything else.
5. Before done: playtest and `screenshot_ui context=client`. A rule whose value equals the class default arrives empty on the client (gizmo-styling).

The human sees the same stories in UI Labs (asset 14293316215). Never rely on something only one of the two mounts provides.

## Writing a component

Structure is `Instance.new` through `Make`. A component takes props and returns its root unparented. Sizes are pixels on the 1920×1080 stage. The controller's `UIScale` fits it in 1/20 steps.

```lua
local function HexStat(props: Props): ImageLabel
	local hex = Make.Image(nil, Assets.hex, props.x - W / 2, props.y - H / 2, W, H)
	Make.Label(hex, props.name, 0, 22, W, 30, 20, { "Cyan" }, CENTER)
	local value = Make.Label(hex, "", W / 2 + 6, 62, 40, 40, 30, { "Cyan", "Mono" })
	local shown = Vide.spring(props.value, 0.4)
	Vide.effect(function()
		value.Text = tostring(math.round(shown()))
	end)
	return hex
end
```

- **Vide is for state and motion only.** A runtime-changing prop is a `source`, read in an `effect` or through a `spring`. Never `Vide.create` as the builder.
- Effects need a Vide root. `mount_story`, the UI Labs Vide runner and the controller's `Vide.root` provide one. An effect outside a root errors.
- **Colours and fonts come from rules.** Tag the instance (`{ "Cyan", "Mono" }`). Setting `TextColor3` directly beats every rule forever. Only geometry and text go on the instance.
- Icons are `Assets.<name>` (4096px white) tinted by an `ImageLabel.<Tag>` rule. New art goes through gizmo-icons, never `EditableImage`.
- Strokes that react to runtime data (dividers, progress arcs, connectors) are `Path2D`. See `references/path2d.md`.

## Not the generic look

The template look is a pale stroke round every rounded box, one radius, heavy font everywhere and flat fills. `audit_ui` fails it. The spec's depth model wins. When it's silent:

- **Plates first.** Panels, buttons, tabs and tiles are 9-slice plates from gizmo-icons, with bevel, lip, inner shade and texture baked in. Draw them in greys on white so `ImageColor3` tints them. `UICorner`/`UIStroke` frames are for dividers, bars, chips and tags, or a whole flat-style screen with square or slanted corners.
- **Outlines darker than the fill**, 2–4px. A bright rim marks the one selected item.
- **Depth is a bottom lip plus a lighter top**, or a hard offset shadow with no blur.
- **Heavy weight only for titles, numbers and buttons**, with a dark text outline. Body text is regular or medium, smaller, left-aligned.
- **2–3 radius sizes** by element type, or none. Never one value everywhere.
- **Values step**: background, then a panel a step off, then tiles a step off that.
- **One CTA colour.** **Selection is a fill swap plus a marker**, not a glow stroke.
- **Non-rectangles** where the look allows (ribbons, parallelograms, per-tab shapes), as plates or `Path2D`.

```lua
-- wrong
{ "Frame::UICorner", { CornerRadius = UDim.new(0, 12) } },
{ "Frame::UIStroke", { Color = Color3.fromRGB(255, 255, 255), Thickness = 2, Transparency = 0.5 } },
-- right
{ "ImageLabel.Panel", { Image = Assets.panelPlate, ScaleType = Enum.ScaleType.Slice, SliceCenter = Rect.new(320, 320, 3776, 3776) } },
{ "Frame.Tag::UIStroke", { Color = "$TagEdge", Thickness = 2 } }, -- tag fill darkened ~35%
{ "TextLabel.Title::UIStroke", { Color = "$TextOutline", Thickness = 3 } }, -- outlines glyphs on a TextLabel
```

## Writing a story

**Vide story.** Controls arrive as sources and the story runs once. Read static controls inside a `Vide.effect`, build inside a nested `Vide.root`, and `Vide.cleanup` both. Controls passed through as sources animate on their own.

```lua
story = function(props)
	local c = props.controls
	Vide.effect(function()
		local name, icon = c.name(), c.icon() -- read before the root, reads inside it aren't tracked
		local destroy, hex = Vide.root(function()
			return HexStat({ name = name, icon = icon, value = c.value, x = 200, y = 120 })
		end)
		hex.Parent = props.target
		Vide.cleanup(destroy)
		Vide.cleanup(function() hex:Destroy() end)
	end)
end,
```

**Generic story.** `render(props)` gets plain values and never re-renders by itself. Rebuild from `props.subscribe` and return a cleanup that unsubscribes and destroys.

Story rules:
- `require(script.Parent)` for the component, and `Design.Link(props.target)` first. Without the link, UI Labs shows grey default labels.
- Use `props.target` only: no `StarterGui`, `Players` or `gizmo.*`.
- Page stories go on `Stage.new(props.target, Vector2.new(1920, 990))`.
- Never yield. UI Labs abandons yielding stories (`CreateHumanoidModelFromDescription` yields, `Stage.Dummy()` doesn't).
- Every prop worth flipping is a control: `UILabs.Number(def, min, max, step)`, `String`, `Boolean`, `Choose(list, i)`, `EnumList`, `Datatype.Color3`. `mount_story` overrides take raw values; Color3 takes `"r,g,b"`.
- `mount_story` mounts with fixed values, so it can't catch a control that never updates. Only UI Labs shows that bug.

## Design module

`ReplicatedStorage.Design.Build()` creates the Style Editor layout under itself: `StyleSheet`, `TokenSheet`, and `Themes/<Group>/<Name>`. Rojo can't author StyleRule properties, so it's built on first require. `Design.SetTheme("Ice")` restyles everything.

Rules use tags (`TextLabel.Cyan`), pseudo-instances (`::UIStroke`, `::UICorner`) and tokens (`"$Cyan"`). Give `::UIStroke` only to the boxes the spec outlines, not a base class. Grammar: `gizmo-styling/references/roblox-styling.md`.

## Shipping

The controller makes the ScreenGui, a full-viewport backdrop, the 1920×1080 stage with `UIScale`, a `StyleLink` to `Design.Build()`, and mounts the top component inside `Vide.root`. Expose runtime state as sources on `_G.<Name>` so `run_luau vm=game` can poke it.

## Things that bite

- `UIListLayout` sorts by Name unless `SortOrder = LayoutOrder`.
- A `UIScale` off the 1/20 grid puts 1px lines on half-pixels.
- Anything that must look identical at every size is built at fixed pixels under one `UIScale`.
- `UIGradient` multiplies `BackgroundColor3`: set the base white.
- A default `UIAspectRatioConstraint` shrinks to fit. Set `AspectType`/`DominantAxis` on purpose.
- `.Tag` is a CollectionService tag, `#Name` is the name. Check `GetTags()` when a rule does nothing.
- Mixed `TextSize` labels centred vertically don't share a baseline. Nudge the smaller one 2px down or bottom-align both.
- `mount_story` runs in the plugin VM: requiring game modules is fine, reading `Players.LocalPlayer` isn't.
- `run_luau` sees raw properties. Styled values never land on them in edit mode, so judge styling by screenshot or `inspect_style`.
- A dotted path can't name a `.story` file (the dot splits it). Pass the component path.
- Works in mount_story but not UI Labs, a tool acting stale, or Design sheets breaking under Team Create: read `references/ui-labs-internals.md`.
