--!strict

-- Counts the tells of generated-looking UI on a mounted tree, so "it looks generic" is a number
-- that fails a pass before the critique runs: a stroke on every rounded box, one corner radius
-- everywhere, an outline lighter than its fill, flat fills with no depth cue, bold on every label.
-- Strokes, corners, gradients and shadows mostly arrive as `::` phantoms from rules and never
-- exist as children, so each rule's last compound (Class.Tag#Name) is matched against the tree.
-- Ancestry (`>`, `>>`) and state (`:Hover`) are ignored, which makes the counts approximate.

local CollectionService = game:GetService("CollectionService")

local Path = require(script.Parent.Parent.Path)
local Style = require(script.Parent.Parent.Lib.Style)

type Result = {
	content: { { type: "text", text: string } },
	isError: boolean?,
}

type Compound = {
	className: string?,
	tags: { string },
	name: string?,
}

type PhantomRule = {
	compound: Compound,
	modifier: string,
	properties: { [string]: any },
}

type Surface = {
	instance: GuiObject,
	fill: Color3?,
	isPlate: boolean,
	cornerRadius: UDim?,
	borderStroke: Color3?,
	borderStrokeTransparency: number,
	hasGradient: boolean,
	hasShadow: boolean,
}

type Check = {
	name: string,
	value: number,
	limit: number,
	failed: boolean,
	note: string,
	offenders: { GuiObject },
}

local Tool = {}

Tool.Definition = {
	name = "audit_ui",
	description = "Scores a mounted UI tree for the tells of generated-looking UI and fails the ones over "
		.. "their limit: strokeAndCorner (share of boxes with both a border stroke and a corner), lightRim "
		.. "(border strokes lighter than their fill; the selected state is the only place for one), "
		.. "radiusTiers (one corner radius on every rounded box), flatShare (boxes with no gradient, shadow "
		.. "or painted plate), heavyText (share of labels at Bold or heavier), heavySmallText (bold on the "
		.. "smaller half of the text), fontFamilies, centeredBody (multi-line text centred). Reads styled "
		.. "values and `::` phantom rules from the linked sheets. Run after mount_story keep=true, or with "
		.. "context client on a playtest. Limits are defaults; pass the ones refs/spec.md sets.",
	inputSchema = {
		type = "object",
		properties = {
			root = { type = "string", description = "Dotted path to the UI root. Defaults to StarterGui.GizmoStory." },
			limits = {
				type = "object",
				description = "Overrides by check name, e.g. {\"flatShare\":0.8}.",
				additionalProperties = { type = "number" },
			},
			context = {
				type = "string",
				description = "Which DataModel. Defaults to plugin.",
				enum = { "plugin", "server", "client" },
			},
			player = {
				type = "integer",
				description = "Which test client, 1-based. Only meaningful with context client.",
				minimum = 1,
				maximum = 8,
			},
		},
	},
	tags = { title = "Audit UI", readOnly = true },
	timeoutMs = 20000,
}

local DEFAULT_LIMITS: { [string]: number } = {
	strokeAndCorner = 0.25;
	lightRim = 1;
	radiusTiers = 1;
	flatShare = 0.6;
	heavyText = 0.5;
	heavySmallText = 0.2;
	fontFamilies = 2;
	centeredBody = 0.3;
}

local STYLE_RESOLVE_WAIT = 0.2 -- the first frame after linking still reads class defaults
local MIN_SURFACE_PIXELS = 4
local LIGHT_RIM_MARGIN = 0.08 -- luminance a stroke has to clear its fill by to read as a highlight rim
local OFFENDERS_SHOWN = 5
local MODIFIERS = { "UIStroke", "UICorner", "UIGradient", "UIShadow" }

local function luminance(color: Color3): number
	return 0.2126 * color.R + 0.7152 * color.G + 0.0722 * color.B
end

local function styled(instance: Instance, property: string): any
	local ok, value = pcall(function()
		return (instance :: any):GetStyled(property)
	end)
	return if ok then value else nil
end

-- "Frame.Outline", ".Row.Active > Frame.RowPlate", "#CenterViewport:Hover" -> the last compound,
-- or nil when it carries a state, since a hover rule isn't the resting look.
local function parseCompound(selector: string): Compound?
	local last = selector:match("([^%s>]+)%s*$")
	if not last or last:find(":") then
		return nil
	end
	local compound: Compound = { className = last:match("^([%a][%w]*)"), tags = {}, name = last:match("#([%w_]+)") }
	for tag in last:gmatch("%.([%w_]+)") do
		table.insert(compound.tags, tag)
	end
	return compound
end

local function matches(compound: Compound, instance: Instance): boolean
	if compound.className and not instance:IsA(compound.className) then
		return false
	end
	if compound.name and instance.Name ~= compound.name then
		return false
	end
	for _, tag in compound.tags do
		if not CollectionService:HasTag(instance, tag) then
			return false
		end
	end
	return true
end

local function resolveToken(value: any, sheets: { StyleSheet }): any
	if typeof(value) ~= "string" or value:sub(1, 1) ~= "$" then
		return value
	end
	local tokenName = value:sub(2)
	for _, sheet in sheets do
		local tokenValue = sheet:GetAttribute(tokenName)
		if tokenValue ~= nil then
			return tokenValue
		end
	end
	return nil
end

local function collectPhantoms(sheets: { StyleSheet }): { PhantomRule }
	local phantoms: { PhantomRule } = {}
	for _, sheet in sheets do
		for _, rule in sheet:GetDescendants() do
			if not rule:IsA("StyleRule") then
				continue
			end
			local base, modifier = rule.Selector:match("^(.-)::(%w+)%s*$")
			if not base or not modifier or not table.find(MODIFIERS, modifier) then
				continue
			end
			local compound = parseCompound(base)
			if not compound then
				continue
			end
			local properties = {}
			for propertyName, propertyValue in rule:GetProperties() do
				properties[propertyName] = resolveToken(propertyValue, sheets)
			end
			table.insert(phantoms, { compound = compound, modifier = modifier :: string, properties = properties })
		end
	end
	return phantoms
end

-- Real modifier children first, then phantoms that match; a later phantom overrides an earlier one
-- the way the cascade usually would.
local function modifiersOf(instance: GuiObject, phantoms: { PhantomRule }): { [string]: { [string]: any } }
	local found: { [string]: { [string]: any } } = {}
	for _, child in instance:GetChildren() do
		local className = child.ClassName
		if not table.find(MODIFIERS, className) then
			continue
		end
		local enabled = styled(child, "Enabled")
		if enabled == false then
			continue
		end
		found[className] = {
			Color = if className == "UIStroke" then styled(child, "Color") else nil,
			Transparency = if className == "UIStroke" then styled(child, "Transparency") else nil,
			ApplyStrokeMode = if className == "UIStroke" then styled(child, "ApplyStrokeMode") else nil,
			CornerRadius = if className == "UICorner" then styled(child, "CornerRadius") else nil,
		}
	end
	for _, phantom in phantoms do
		if matches(phantom.compound, instance) then
			found[phantom.modifier] = phantom.properties
		end
	end
	return found
end

local function isTextObject(instance: GuiObject): boolean
	return instance:IsA("TextLabel") or instance:IsA("TextButton") or instance:IsA("TextBox")
end

local function readSurface(instance: GuiObject, phantoms: { PhantomRule }): Surface?
	local backgroundTransparency: number = styled(instance, "BackgroundTransparency") or 1
	local image: string = if instance:IsA("ImageLabel") or instance:IsA("ImageButton") then styled(instance, "Image") or "" else ""
	local isPlate: boolean = image ~= ""
	local modifiers = modifiersOf(instance, phantoms)
	local stroke = modifiers.UIStroke
	local strokeIsTextOutline = stroke ~= nil
		and isTextObject(instance)
		and stroke.ApplyStrokeMode ~= Enum.ApplyStrokeMode.Border
	local corner = modifiers.UICorner
	local isOutlineOnly = stroke ~= nil and not strokeIsTextOutline -- a see-through box with a border still draws a box
	if backgroundTransparency >= 0.95 and image == "" and not isOutlineOnly then
		return nil
	end

	return {
		instance = instance,
		fill = if backgroundTransparency < 0.95 then styled(instance, "BackgroundColor3") else nil,
		isPlate = isPlate,
		cornerRadius = if corner then corner.CornerRadius or UDim.new(0, 8) else nil, -- 8px is UICorner's default
		borderStroke = if stroke and not strokeIsTextOutline then stroke.Color or Color3.new(0, 0, 0) else nil,
		borderStrokeTransparency = if stroke then stroke.Transparency or 0 else 1,
		hasGradient = modifiers.UIGradient ~= nil,
		hasShadow = modifiers.UIShadow ~= nil,
	}
end

local function share(count: number, total: number): number
	return if total > 0 then math.round(count / total * 100) / 100 else 0
end

local function audit(root: Instance, limits: { [string]: number }): { Check }
	local phantoms = collectPhantoms(Style.Sheets(root))
	local surfaces: { Surface } = {}
	local texts: { GuiObject } = {}
	for _, descendant in root:GetDescendants() do
		if not descendant:IsA("GuiObject") then
			continue
		end
		local guiObject = descendant :: GuiObject
		if not guiObject.Visible then
			continue
		end
		if guiObject.AbsoluteSize.X < MIN_SURFACE_PIXELS or guiObject.AbsoluteSize.Y < MIN_SURFACE_PIXELS then
			continue
		end
		local surface = readSurface(guiObject, phantoms)
		if surface then
			table.insert(surfaces, surface)
		end
		if isTextObject(guiObject) and (guiObject :: any).Text ~= "" then
			table.insert(texts, guiObject)
		end
	end

	local boxes: { Surface } = {}
	for _, surface in surfaces do
		if not surface.isPlate then
			table.insert(boxes, surface)
		end
	end

	local strokedAndCornered: { GuiObject } = {}
	local lightRims: { GuiObject } = {}
	local flatBoxes: { GuiObject } = {}
	local radii: { [string]: boolean } = {}
	local radiusCount = 0
	local corneredCount = 0
	for _, box in boxes do
		if box.borderStroke and box.cornerRadius then
			table.insert(strokedAndCornered, box.instance)
		end
		if box.borderStroke and box.fill and box.borderStrokeTransparency < 0.5
			and luminance(box.borderStroke) > luminance(box.fill) + LIGHT_RIM_MARGIN then
			table.insert(lightRims, box.instance)
		end
		if not box.hasGradient and not box.hasShadow then
			table.insert(flatBoxes, box.instance)
		end
		if box.cornerRadius then
			corneredCount += 1
			local radiusKey = tostring(box.cornerRadius)
			if not radii[radiusKey] then
				radii[radiusKey] = true
				radiusCount += 1
			end
		end
	end

	local textSizes: { number } = {}
	for _, text in texts do
		table.insert(textSizes, styled(text, "TextSize") or 14)
	end
	table.sort(textSizes)
	local medianTextSize = textSizes[math.max(1, math.ceil(#textSizes / 2))] or 0

	local heavy: { GuiObject } = {}
	local heavySmall: { GuiObject } = {}
	local smallCount = 0
	local families: { [string]: boolean } = {}
	local familyCount = 0
	local multiLine: { GuiObject } = {}
	local centeredMultiLine: { GuiObject } = {}
	for _, text in texts do
		local fontFace: Font? = styled(text, "FontFace")
		local textSize: number = styled(text, "TextSize") or 14
		local isHeavy = fontFace ~= nil and fontFace.Weight.Value >= Enum.FontWeight.Bold.Value
		if isHeavy then
			table.insert(heavy, text)
		end
		if textSize < medianTextSize then
			smallCount += 1
			if isHeavy then
				table.insert(heavySmall, text)
			end
		end
		if fontFace and not families[fontFace.Family] then
			families[fontFace.Family] = true
			familyCount += 1
		end
		if (text :: any).TextBounds.Y > textSize * 1.6 then
			table.insert(multiLine, text)
			if styled(text, "TextXAlignment") == Enum.TextXAlignment.Center then
				table.insert(centeredMultiLine, text)
			end
		end
	end

	local function check(name: string, value: number, note: string, offenders: { GuiObject }, failWhen: ((number, number) -> boolean)?): Check
		local limit = limits[name]
		local failed = if failWhen then failWhen(value, limit) else value > limit
		return { name = name, value = value, limit = limit, failed = failed, note = note, offenders = offenders }
	end

	return {
		check("strokeAndCorner", share(#strokedAndCornered, #boxes), `{#strokedAndCornered} of {#boxes} boxes`, strokedAndCornered),
		check("lightRim", #lightRims, "outlines lighter than their fill", lightRims),
		check("radiusTiers", radiusCount, `{corneredCount} rounded boxes, radii: {radiusCount}`, {}, function(value, limit)
			return corneredCount >= 5 and value <= limit
		end),
		check("flatShare", share(#flatBoxes, #boxes), `{#flatBoxes} of {#boxes} boxes with no gradient or shadow (plates: {#surfaces - #boxes})`, flatBoxes),
		check("heavyText", share(#heavy, #texts), `{#heavy} of {#texts} labels`, heavy),
		check("heavySmallText", share(#heavySmall, smallCount), `{#heavySmall} of {smallCount} labels under {medianTextSize}px`, heavySmall),
		check("fontFamilies", familyCount, "distinct families", {}),
		check("centeredBody", share(#centeredMultiLine, #multiLine), `{#centeredMultiLine} of {#multiLine} multi-line labels`, centeredMultiLine),
	}
end

local function fail(text: string): Result
	return { content = { { type = "text", text = text } }, isError = true }
end

function Tool.Run(arguments: { root: string?, limits: { [string]: number }? }): Result
	local rootPath = arguments.root or "StarterGui.GizmoStory"
	local found, problem = Path.Resolve(rootPath)
	if not found then
		return fail(problem :: string)
	end
	local limits = table.clone(DEFAULT_LIMITS)
	local overrides: { [string]: number } = arguments.limits or {}
	for checkName, limit in overrides do
		if limits[checkName] == nil then
			return fail(`unknown check "{checkName}"`)
		end
		limits[checkName] = limit
	end
	task.wait(STYLE_RESOLVE_WAIT)

	local checks = audit(found :: Instance, limits)
	local failedCount = 0
	local lines = {}
	for _, result in checks do
		if result.failed then
			failedCount += 1
		end
		local verdict = if result.failed then "FAIL" else "pass"
		table.insert(lines, `{verdict} {result.name} = {result.value} (limit {result.limit}) -- {result.note}`)
		if result.failed then
			for index = 1, math.min(OFFENDERS_SHOWN, #result.offenders) do
				table.insert(lines, `    {result.offenders[index]:GetFullName()}`)
			end
		end
	end
	table.insert(lines, 1, `audit_ui {rootPath}: {failedCount} of {#checks} failed`)
	return { content = { { type = "text", text = table.concat(lines, "\n") } } }
end

return Tool
