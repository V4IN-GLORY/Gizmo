--!strict
--!optimize 2

-- The panel's instance tree and its styling. There is no protocol, no state machine and no
-- validation in here -- it builds the widgets, styles them, and hands them back for you to wire.
--
--   local root = Panel.Mount(parent)
--
--   Panel.ConnectButton     TextButton
--   Panel.DisconnectButton  TextButton  (starts disabled; set .Interactable)
--   Panel.PortInput         TextBox
--   Panel.TokenInput        TextBox
--   Panel.StatusLine        TextLabel   the sentence under the buttons
--   Panel.StatusWord        TextLabel   the word beside the lamp
--
--   Panel.SetSignal("Idle" | "Work" | "Live" | "Fault")   lamp + hairline colour; Work animates
--   Panel.SetTokenOpen(open)                              the auth-token drawer
--   Panel.SetStatusWord(text)                              the word beside the lamp
--   Panel.SetStatusLine(text)                              the sentence under the buttons
--   Panel.SetConnectEnabled(enabled)                       ConnectButton.Interactable
--   Panel.SetDisconnectEnabled(enabled)                    DisconnectButton.Interactable
--   Panel.Destroy()
--
--   Panel.ConnectRequested      ()             Connect button clicked
--   Panel.DisconnectRequested   ()             Disconnect button clicked
--   Panel.PortChanged           (text: string) PortInput text edited
--   Panel.TokenChanged          (text: string) TokenInput text edited
--
-- Clicking the disclosure row toggles the drawer on its own. Everything else is yours.

local RunService = game:GetService("RunService")
local TweenService = game:GetService("TweenService")

local Style = require(script.Style)

local ADDRESS_PREFIX = "ws://127.0.0.1:"
local NARROW_WIDTH = 260
local MAX_CONTENT_WIDTH = 560
local FIELD_H = 32
local BUTTON_H = 34
local UPDATE_BUTTON_W = 76
local UPDATE_BUTTON_H = 28
local PAD = 16
local PAD_NARROW = 10

local EASE = TweenInfo.new(0.18, Enum.EasingStyle.Quint, Enum.EasingDirection.Out)

-- Filled in by Mount; this is the panel's whole public surface.
local Panel = {
	Root = nil :: any,
	ConnectButton = nil :: any,
	DisconnectButton = nil :: any,
	CheckButton = nil :: any,
	ServerUpdateButton = nil :: any,
	PluginUpdateButton = nil :: any,
	ServerLine = nil :: any,
	PluginLine = nil :: any,
	RestartLine = nil :: any,
	PortInput = nil :: any,
	TokenInput = nil :: any,
	StatusLine = nil :: any,
	StatusWord = nil :: any,
	ConnectRequested = nil :: any,
	DisconnectRequested = nil :: any,
	CheckUpdatesRequested = nil :: any,
	ServerUpdateRequested = nil :: any,
	PluginUpdateRequested = nil :: any,
	PortChanged = nil :: any,
	TokenChanged = nil :: any,
}

Panel._connectRequestedBindable = Instance.new("BindableEvent")
Panel._disconnectRequestedBindable = Instance.new("BindableEvent")
Panel._checkUpdatesBindable = Instance.new("BindableEvent")
Panel._serverUpdateBindable = Instance.new("BindableEvent")
Panel._pluginUpdateBindable = Instance.new("BindableEvent")
Panel._portChangedBindable = Instance.new("BindableEvent")
Panel._tokenChangedBindable = Instance.new("BindableEvent")
Panel.ConnectRequested = Panel._connectRequestedBindable.Event
Panel.DisconnectRequested = Panel._disconnectRequestedBindable.Event
Panel.CheckUpdatesRequested = Panel._checkUpdatesBindable.Event
Panel.ServerUpdateRequested = Panel._serverUpdateBindable.Event
Panel.PluginUpdateRequested = Panel._pluginUpdateBindable.Event
Panel.PortChanged = Panel._portChangedBindable.Event
Panel.TokenChanged = Panel._tokenChangedBindable.Event

local gradient: UIGradient
local tokenGroup: Frame
local toggleWord: TextLabel
local sweep: RBXScriptConnection? = nil
local resizeConn: RBXScriptConnection? = nil
local tokenOpen = false

---------------------------------------------------------------------- tree helpers

local orders: { [Instance]: number } = {}

local function new(class: string, props: { [string]: any }, parent: Instance?): any
	local inst = Instance.new(class)
	for key, value in props do
		(inst :: any)[key] = value
	end
	-- Siblings lay out in the order they are written below, so nothing hand-numbers LayoutOrder.
	if parent and inst:IsA("GuiObject") then
		local n = (orders[parent] or 0) + 1
		orders[parent] = n
		inst.LayoutOrder = n
	end
	inst.Parent = parent
	return inst
end

-- A transparent auto-height container and its layout. Every group in the panel is one of these.
local function box(name: string, parent: Instance, dir: Enum.FillDirection, gap: number): Frame
	local frame = new("Frame", {
		Name = name,
		Size = UDim2.new(1, 0, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		BackgroundTransparency = 1,
	}, parent)
	new("UIListLayout", {
		FillDirection = dir,
		Padding = UDim.new(0, gap),
		VerticalAlignment = Enum.VerticalAlignment.Center,
		SortOrder = Enum.SortOrder.LayoutOrder,
	}, frame)
	return frame
end

local function pad(parent: Instance, x: number, y: number): UIPadding
	return new("UIPadding", {
		PaddingLeft = UDim.new(0, x),
		PaddingRight = UDim.new(0, x),
		PaddingTop = UDim.new(0, y),
		PaddingBottom = UDim.new(0, y),
	}, parent)
end

local function label(name: string, text: string, parent: Instance): TextLabel
	local created = new("TextLabel", {
		Name = name,
		Text = text,
		AutomaticSize = Enum.AutomaticSize.X,
		Size = UDim2.fromOffset(0, 14),
		TextXAlignment = Enum.TextXAlignment.Left,
	}, parent)
	created:AddTag("FieldLabel")
	return created
end

-- A bordered input row. Active so the frame reports :Hover to the stroke rule.
local function field(name: string, parent: Instance): (Frame, UIPadding)
	local frame = new("Frame", { Name = name, Size = UDim2.new(1, 0, 0, FIELD_H), Active = true }, parent)
	frame:AddTag("Field")
	local padding = new("UIPadding", { PaddingLeft = UDim.new(0, 10), PaddingRight = UDim.new(0, 10) }, frame)
	return frame, padding
end

local function button(name: string, text: string, role: string, parent: Instance): TextButton
	local btn = new("TextButton", { Name = name, Text = text }, parent)
	btn:AddTag("Btn")
	btn:AddTag(role)
	return btn
end

---------------------------------------------------------------------- presentation

-- The lamp and the hairline share one colour. "Work" is the only one that animates, and the
-- sweep runs for exactly as long as that signal is showing.
function Panel.SetSignal(name: string)
	Style.SetSignal(name)

	local animate = name == "Work"
	gradient.Enabled = animate

	if not animate then
		if sweep then
			sweep:Disconnect()
			sweep = nil
		end
	elseif not sweep then
		sweep = RunService.Heartbeat:Connect(function()
			gradient.Offset = Vector2.new((os.clock() * 0.9) % 2 - 1, 0)
		end)
	end
end

function Panel.SetTokenOpen(open: boolean)
	if tokenOpen == open then
		return
	end
	tokenOpen = open

	TweenService:Create(tokenGroup, EASE, {
		Size = UDim2.new(1, 0, 0, if open then FIELD_H else 0),
	}):Play()
	toggleWord.Text = if open then "Hide" else "Show"

	if not open and Panel.TokenInput:IsFocused() then
		Panel.TokenInput:ReleaseFocus()
	end
end

function Panel.SetStatusWord(text: string)
	Panel.StatusWord.Text = text
end

function Panel.SetStatusLine(text: string)
	Panel.StatusLine.Text = text
end

function Panel.SetConnectEnabled(enabled: boolean)
	Panel.ConnectButton.Interactable = enabled
end

function Panel.SetDisconnectEnabled(enabled: boolean)
	Panel.DisconnectButton.Interactable = enabled
end

export type UpdatesView = {
	server: string, -- the line of text
	serverAction: boolean, -- whether the Update button is live
	plugin: string,
	pluginAction: boolean,
	restart: string?, -- shown when the disk has moved past the running server
	checking: boolean?,
}

-- The Updates section is always there; this only changes what it says and which buttons work.
function Panel.SetUpdates(view: UpdatesView)
	Panel.ServerLine.Text = view.server
	Panel.ServerUpdateButton.Interactable = view.serverAction
	Panel.PluginLine.Text = view.plugin
	Panel.PluginUpdateButton.Interactable = view.pluginAction
	Panel.RestartLine.Text = view.restart or ""
	Panel.RestartLine.Visible = view.restart ~= nil
	Panel.CheckButton.Interactable = not view.checking
end

---------------------------------------------------------------------- tree

function Panel.Mount(parent: Instance): Frame
	local root = new("Frame", {
		Name = "GizmoRoot",
		Size = UDim2.fromScale(1, 1),
	}, parent)
	new("UIListLayout", {
		FillDirection = Enum.FillDirection.Vertical,
		SortOrder = Enum.SortOrder.LayoutOrder,
	}, root)

	-- header: wordmark left, lamp and one-word status right
	local header = new("Frame", {
		Name = "Header",
		Size = UDim2.new(1, 0, 0, 44),
		BackgroundTransparency = 1,
	}, root)
	local headerPadding = pad(header, PAD, 0)
	new("UIListLayout", {
		FillDirection = Enum.FillDirection.Horizontal,
		VerticalAlignment = Enum.VerticalAlignment.Center,
		Padding = UDim.new(0, 8),
		SortOrder = Enum.SortOrder.LayoutOrder,
	}, header)

	new("TextLabel", {
		Name = "Wordmark",
		Text = "GIZMO",
		AutomaticSize = Enum.AutomaticSize.X,
		Size = UDim2.new(0, 0, 1, 0),
		TextXAlignment = Enum.TextXAlignment.Left,
	}, header)

	local statusGroup = new("Frame", {
		Name = "StatusGroup",
		Size = UDim2.new(0, 0, 1, 0),
		BackgroundTransparency = 1,
	}, header)
	new("UIFlexItem", { FlexMode = Enum.UIFlexMode.Fill }, statusGroup)
	new("UIListLayout", {
		FillDirection = Enum.FillDirection.Horizontal,
		HorizontalAlignment = Enum.HorizontalAlignment.Right,
		VerticalAlignment = Enum.VerticalAlignment.Center,
		Padding = UDim.new(0, 6),
		SortOrder = Enum.SortOrder.LayoutOrder,
	}, statusGroup)

	new("Frame", { Name = "Lamp", Size = UDim2.fromOffset(8, 8) }, statusGroup)
	Panel.StatusWord = label("StatusWord", "not connected", statusGroup)
	Panel.StatusWord.TextTruncate = Enum.TextTruncate.AtEnd
	new("UIFlexItem", { FlexMode = Enum.UIFlexMode.Shrink }, Panel.StatusWord)

	-- the hero: a full-bleed hairline carrying the signal colour
	local signalRule = new("Frame", { Name = "SignalRule", Size = UDim2.new(1, 0, 0, 1) }, root)
	gradient = new("UIGradient", {
		Enabled = false,
		Transparency = NumberSequence.new({
			NumberSequenceKeypoint.new(0, 0.7),
			NumberSequenceKeypoint.new(0.42, 0.7),
			NumberSequenceKeypoint.new(0.5, 0),
			NumberSequenceKeypoint.new(0.58, 0.7),
			NumberSequenceKeypoint.new(1, 0.7),
		}),
	}, signalRule)

	-- scrollable viewport so short or narrow docks never clip controls
	local scroll = new("ScrollingFrame", {
		Name = "Scroll",
		Size = UDim2.new(1, 0, 0, 0),
		AutomaticCanvasSize = Enum.AutomaticSize.Y,
		CanvasSize = UDim2.fromScale(0, 0),
		ScrollingDirection = Enum.ScrollingDirection.Y,
		BackgroundTransparency = 1,
		BorderSizePixel = 0,
		ScrollBarThickness = 4,
		ScrollBarImageTransparency = 0.5,
	}, root)
	new("UIFlexItem", { FlexMode = Enum.UIFlexMode.Fill }, scroll)
	new("UIListLayout", {
		FillDirection = Enum.FillDirection.Vertical,
		HorizontalAlignment = Enum.HorizontalAlignment.Center,
		SortOrder = Enum.SortOrder.LayoutOrder,
	}, scroll)

	local body = box("Body", scroll, Enum.FillDirection.Vertical, PAD)
	new("UISizeConstraint", { MaxSize = Vector2.new(MAX_CONTENT_WIDTH, math.huge) }, body)
	local bodyPadding = pad(body, PAD, PAD)

	-- port field: spells out the whole address, so the number is never a bare mystery integer
	local portGroup = box("PortGroup", body, Enum.FillDirection.Vertical, 6)
	label("PortLabel", "Bridge port", portGroup).Size = UDim2.new(1, 0, 0, 12)

	local portField, portFieldPadding = field("PortField", portGroup)
	new("UIListLayout", {
		FillDirection = Enum.FillDirection.Horizontal,
		VerticalAlignment = Enum.VerticalAlignment.Center,
		SortOrder = Enum.SortOrder.LayoutOrder,
	}, portField)

	new("TextLabel", {
		Name = "PortPrefix",
		Text = ADDRESS_PREFIX,
		AutomaticSize = Enum.AutomaticSize.X,
		Size = UDim2.new(0, 0, 1, 0),
	}, portField)

	Panel.PortInput = new("TextBox", {
		Name = "PortInput",
		Text = "",
		PlaceholderText = "8791",
		Size = UDim2.new(0, 0, 1, 0),
		TextXAlignment = Enum.TextXAlignment.Left,
	}, portField)
	new("UIFlexItem", { FlexMode = Enum.UIFlexMode.Fill }, Panel.PortInput)

	-- buttons: fill proportionally side-by-side when wide, stack full-width when narrow
	local buttonRow = box("ButtonRow", body, Enum.FillDirection.Horizontal, 8)
	local buttonRowLayout = buttonRow:FindFirstChildOfClass("UIListLayout") :: UIListLayout

	Panel.ConnectButton = button("Connect", "Connect", "Fill", buttonRow)
	Panel.ConnectButton.Size = UDim2.new(0, 0, 0, BUTTON_H)
	local connectFlex = new("UIFlexItem", { FlexMode = Enum.UIFlexMode.Fill, GrowRatio = 1.2 }, Panel.ConnectButton) :: UIFlexItem
	Panel.DisconnectButton = button("Disconnect", "Disconnect", "Ghost", buttonRow)
	Panel.DisconnectButton.Size = UDim2.new(0, 0, 0, BUTTON_H)
	local disconnectFlex = new("UIFlexItem", { FlexMode = Enum.UIFlexMode.Fill, GrowRatio = 1 }, Panel.DisconnectButton) :: UIFlexItem
	Panel.DisconnectButton.Interactable = false

	-- footer
	local footer = box("Footer", body, Enum.FillDirection.Vertical, 8)

	Panel.StatusLine = label("StatusLine", "Not connected", footer)
	Panel.StatusLine.Size = UDim2.new(1, 0, 0, 0)
	Panel.StatusLine.AutomaticSize = Enum.AutomaticSize.Y
	Panel.StatusLine.TextWrapped = true

	local disclosure = new("TextButton", { Name = "Disclosure", Text = "", Size = UDim2.new(1, 0, 0, 14) }, footer)
	new("UIListLayout", {
		FillDirection = Enum.FillDirection.Horizontal,
		VerticalAlignment = Enum.VerticalAlignment.Center,
		Padding = UDim.new(0, 6),
		SortOrder = Enum.SortOrder.LayoutOrder,
	}, disclosure)
	label("DisclosureLabel", "Auth token", disclosure)
	-- A word, not a caret glyph: it says what clicking does and needs no icon system.
	toggleWord = label("ToggleWord", "Show", disclosure)

	tokenGroup = new("Frame", {
		Name = "TokenGroup",
		Size = UDim2.new(1, 0, 0, 0),
		ClipsDescendants = true,
		BackgroundTransparency = 1,
	}, footer)

	local tokenField, tokenFieldPadding = field("TokenField", tokenGroup)
	Panel.TokenInput = new("TextBox", {
		Name = "TokenInput",
		Text = "",
		PlaceholderText = "paste the auth token",
		Size = UDim2.new(1, 0, 1, 0),
		TextXAlignment = Enum.TextXAlignment.Left,
		TextTruncate = Enum.TextTruncate.AtEnd,
	}, tokenField)

	-- updates: one row per half, always visible, buttons live only when there's something to do
	local updates = box("Updates", body, Enum.FillDirection.Vertical, 8)
	local updatesHeader = box("UpdatesHeader", updates, Enum.FillDirection.Horizontal, 6)
	label("UpdatesLabel", "Updates", updatesHeader)
	Panel.CheckButton = new("TextButton", { Name = "Check", Text = "Check", AutomaticSize = Enum.AutomaticSize.X, Size = UDim2.fromOffset(0, 14) }, updatesHeader)
	Panel.CheckButton:AddTag("FieldLabel")

	type UpdateRowRefs = {
		layout: UIListLayout,
		line: TextLabel,
		lineFlex: UIFlexItem,
		btn: TextButton,
	}
	local updateRows: { UpdateRowRefs } = {}

	local function updateRow(name: string, text: string): (TextLabel, TextButton)
		local row = box(name .. "Row", updates, Enum.FillDirection.Horizontal, 8)
		local rowLayout = row:FindFirstChildOfClass("UIListLayout") :: UIListLayout
		local line = label(name .. "Line", text, row)
		line.Size = UDim2.new(0, 0, 0, 0)
		line.AutomaticSize = Enum.AutomaticSize.Y
		line.TextWrapped = true
		local lineFlex = new("UIFlexItem", { FlexMode = Enum.UIFlexMode.Fill }, line) :: UIFlexItem
		local btn = button(name .. "Update", "Update", "Ghost", row)
		btn.Size = UDim2.fromOffset(UPDATE_BUTTON_W, UPDATE_BUTTON_H)
		btn.Interactable = false
		table.insert(updateRows, { layout = rowLayout, line = line, lineFlex = lineFlex, btn = btn })
		return line, btn
	end
	Panel.ServerLine, Panel.ServerUpdateButton = updateRow("Server", "Server: connect to check")
	Panel.PluginLine, Panel.PluginUpdateButton = updateRow("Plugin", "Plugin: connect to check")
	Panel.RestartLine = label("RestartLine", "", updates)
	Panel.RestartLine.Size = UDim2.new(1, 0, 0, 0)
	Panel.RestartLine.AutomaticSize = Enum.AutomaticSize.Y
	Panel.RestartLine.TextWrapped = true
	Panel.RestartLine.Visible = false

	Style.Attach(root)

	local lastNarrow: boolean? = nil
	local function applyResponsiveLayout()
		local width = root.AbsoluteSize.X
		if width <= 0 then
			return
		end
		local narrow = width < NARROW_WIDTH
		if narrow == lastNarrow then
			return
		end
		lastNarrow = narrow

		Style.SetCompact(narrow)

		local padX = if narrow then PAD_NARROW else PAD
		local fieldPadX = if narrow then 8 else 10
		headerPadding.PaddingLeft = UDim.new(0, padX)
		headerPadding.PaddingRight = UDim.new(0, padX)
		bodyPadding.PaddingLeft = UDim.new(0, padX)
		bodyPadding.PaddingRight = UDim.new(0, padX)
		bodyPadding.PaddingTop = UDim.new(0, padX)
		bodyPadding.PaddingBottom = UDim.new(0, padX)
		portFieldPadding.PaddingLeft = UDim.new(0, fieldPadX)
		portFieldPadding.PaddingRight = UDim.new(0, fieldPadX)
		tokenFieldPadding.PaddingLeft = UDim.new(0, fieldPadX)
		tokenFieldPadding.PaddingRight = UDim.new(0, fieldPadX)

		if narrow then
			buttonRowLayout.FillDirection = Enum.FillDirection.Vertical
			connectFlex.FlexMode = Enum.UIFlexMode.None
			disconnectFlex.FlexMode = Enum.UIFlexMode.None
			Panel.ConnectButton.Size = UDim2.new(1, 0, 0, BUTTON_H)
			Panel.DisconnectButton.Size = UDim2.new(1, 0, 0, BUTTON_H)
		else
			buttonRowLayout.FillDirection = Enum.FillDirection.Horizontal
			connectFlex.FlexMode = Enum.UIFlexMode.Fill
			disconnectFlex.FlexMode = Enum.UIFlexMode.Fill
			Panel.ConnectButton.Size = UDim2.new(0, 0, 0, BUTTON_H)
			Panel.DisconnectButton.Size = UDim2.new(0, 0, 0, BUTTON_H)
		end

		for _, row in updateRows do
			if narrow then
				row.layout.FillDirection = Enum.FillDirection.Vertical
				row.layout.HorizontalAlignment = Enum.HorizontalAlignment.Left
				row.lineFlex.FlexMode = Enum.UIFlexMode.None
				row.line.Size = UDim2.new(1, 0, 0, 0)
				row.btn.Size = UDim2.new(1, 0, 0, UPDATE_BUTTON_H)
			else
				row.layout.FillDirection = Enum.FillDirection.Horizontal
				row.layout.HorizontalAlignment = Enum.HorizontalAlignment.Left
				row.lineFlex.FlexMode = Enum.UIFlexMode.Fill
				row.line.Size = UDim2.new(0, 0, 0, 0)
				row.btn.Size = UDim2.fromOffset(UPDATE_BUTTON_W, UPDATE_BUTTON_H)
			end
		end
	end

	resizeConn = root:GetPropertyChangedSignal("AbsoluteSize"):Connect(applyResponsiveLayout)
	applyResponsiveLayout()
	Panel.CheckButton.Activated:Connect(function()
		Panel._checkUpdatesBindable:Fire()
	end)
	Panel.ServerUpdateButton.Activated:Connect(function()
		Panel._serverUpdateBindable:Fire()
	end)
	Panel.PluginUpdateButton.Activated:Connect(function()
		Panel._pluginUpdateBindable:Fire()
	end)
	disclosure.Activated:Connect(function()
		Panel.SetTokenOpen(not tokenOpen)
	end)

	Panel.ConnectButton.Activated:Connect(function()
		Panel._connectRequestedBindable:Fire()
	end)
	Panel.DisconnectButton.Activated:Connect(function()
		Panel._disconnectRequestedBindable:Fire()
	end)
	Panel.PortInput.FocusLost:Connect(function()
		Panel._portChangedBindable:Fire(Panel.PortInput.Text)
	end)
	Panel.TokenInput.FocusLost:Connect(function()
		Panel._tokenChangedBindable:Fire(Panel.TokenInput.Text)
	end)

	table.clear(orders)
	Panel.SetSignal("Idle")
	Panel.Root = root
	return root
end

function Panel.Destroy()
	Panel.SetSignal("Idle")
	if resizeConn then
		resizeConn:Disconnect()
		resizeConn = nil
	end
	Style.Destroy()
	if Panel.Root then
		Panel.Root:Destroy()
	end
	Panel._connectRequestedBindable:Destroy()
	Panel._disconnectRequestedBindable:Destroy()
	Panel._portChangedBindable:Destroy()
	Panel._tokenChangedBindable:Destroy()
	Panel._checkUpdatesBindable:Destroy()
	Panel._serverUpdateBindable:Destroy()
	Panel._pluginUpdateBindable:Destroy()
end

return Panel
