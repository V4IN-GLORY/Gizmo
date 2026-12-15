# Path2D, distilled from the official docs

Sources: [ui/2D-paths](https://create.roblox.com/docs/ui/2D-paths), [reference/Path2D](https://create.roblox.com/docs/reference/engine/classes/Path2D), [datatypes/Path2DControlPoint](https://create.roblox.com/docs/reference/engine/datatypes/Path2DControlPoint).

A `Path2D` is a GuiObject-adjacent instance (parented under a `ScreenGui`/`SurfaceGui`, or under
any GuiObject) that draws a stroked spline through a list of control points — a UI-native vector
line, no image asset. Good for dividers, progress rings/arcs, connector lines between nodes,
graph-editor curves, and paths to arrange or animate other GuiObjects along. Not a fill: it draws
a stroke only, so a filled vector shape is still a `gizmo-icons` SVG asset, not a Path2D.

## Making one

```lua
local path = Instance.new("Path2D")
path.Closed = false
path.Color3 = Color3.fromRGB(90, 140, 255)
path.Thickness = 3
path:SetControlPoints({
	Path2DControlPoint.new(UDim2.fromOffset(0, 0)),
	Path2DControlPoint.new(UDim2.fromOffset(100, 40),
		UDim2.fromOffset(-20, 0),   -- LeftTangent, relative to Position
		UDim2.fromOffset(20, 0)),  -- RightTangent, relative to Position
	Path2DControlPoint.new(UDim2.fromOffset(200, 0)),
})
path.Parent = frame
```

`Path2DControlPoint.new()` / `.new(Position)` / `.new(Position, LeftTangent, RightTangent)` — all
three fields are `UDim2`, and tangents are offsets from the point's own `Position`, not absolute.
A point with no tangents is a straight corner; either tangent present makes that segment a Bézier.
`Closed = true` joins the last point back to the first.

In Studio: select the Path2D to get the viewport widget (Add Point tool `P` by default — click to
place points, drag while placing to grow tangents at the same time; Select tool `V` to drag points
or tangent markers; right-click a point for Delete Point / Clear Tangents / Break Tangents
(independent) vs Mirror Tangents (default, dragging one tangent moves its pair)). Positions read
in the Properties window (`SelectedControlPointData`) are relative to the Path2D's parent, same as
any other `UDim2` position.

## Properties

`Closed`, `Color3`, `Thickness` (pixels), `Visible`, `ZIndex` — all four are styleable through
`StyleRule` (see `gizmo-styling`, the class table already lists `Path2D`). `SelectedControlPoint` /
`SelectedControlPointData` are edit-time only, not replicated — don't read them at runtime.

## Sampling and animating along the curve

`GetPositionOnCurveArcLength(t)` returns a `UDim2` at arc-length fraction `t` (`0`–`1`, evenly
spaced along the curve's actual length — not per-segment `t`, so points don't bunch up on short
segments). `GetTangentOnCurveArcLength(t)` returns the direction vector there — the piece for
rotating something to face along the path. Plain (non-arc-length) `GetPositionOnCurve` /
`GetTangentOnCurve` take a segment index + local `t` instead.

Arrange children evenly along a path:

```lua
local path = parent:FindFirstChildWhichIsA("Path2D")

local function arrangeChildren()
	local objects = {}
	for _, child in parent:GetChildren() do
		if child:IsA("GuiObject") then table.insert(objects, child) end
	end
	for idx, child in objects do
		child.Position = path:GetPositionOnCurveArcLength(idx / (#objects + 1))
	end
end
arrangeChildren()
parent.ChildAdded:Connect(arrangeChildren)
parent.ChildRemoved:Connect(arrangeChildren)
```

Animate something along the path with `TweenService` driving a proxy `NumberValue` (Path2D has no
built-in "follow" tween — this is the documented pattern, not a workaround):

```lua
local sample = Instance.new("NumberValue")
local tween = TweenService:Create(sample, TweenInfo.new(4, Enum.EasingStyle.Cubic, Enum.EasingDirection.InOut, 0, true, 2), { Value = 1 })
sample.Changed:Connect(function()
	objectToAnimate.Position = path:GetPositionOnCurveArcLength(sample.Value)
end)
tween:Play()
```

`GetLength()` (total arc length in pixels) and `GetBoundingRect()` (a `Rect`) are the two other
whole-curve queries — useful for e.g. sizing a container to a hand-drawn path instead of hardcoding it.

`ControlPointChanged` fires on any control-point edit (Studio tooling or script) — a live editor
or a "regenerate downstream layout" hook listens here instead of polling `GetControlPoints()`.

## Where this fits next to the rest of the UI stack

- A Path2D is Instances-for-structure, same rule as everything else in `gizmo-ui` — build it with
  `Instance.new`, don't reach for Vide unless a control point genuinely animates every frame (then
  it's a `Vide.effect` calling `SetControlPoints`/`UpdateControlPoint`, same pattern as any other
  reactive property write).
- It's styled like any other class (`Path2D.Cyan { Color3 = "$Cyan" }`) — the silent failures in
  `gizmo-styling` (default-valued rule, direct-value-wins, `GetStyled` vs plain property read) all
  apply to it too.
- It replaces hand-drawn dividers/rings/connectors that would otherwise be a `gizmo-icons` SVG
  asset — reach for Path2D first when the shape is a stroke and needs to react to runtime data
  (a progress arc, a graph line); reach for an icon asset when it's a fixed filled shape.
