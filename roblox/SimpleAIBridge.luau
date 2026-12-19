-- Simple AI Bridge starter for a kids-friendly Roblox place.
-- What this script does: pings the local bridge, filters chat, shows an AI badge, and builds small shapes near the buddy.
-- What it never does: it does not save chat for the next visit, and it does not phone home. HTTP stays on this computer.
local TextService = game:GetService("TextService")
local TextChatService = game:GetService("TextChatService")
local Players = game:GetService("Players")
local HttpService = game:GetService("HttpService")
local PathfindingService = game:GetService("PathfindingService")
local RunService = game:GetService("RunService")

-- Set this to your own Roblox user id before you publish. FilterStringAsync needs a real fromUserId.
local FROM_USER_ID = 0
local BRIDGE = "http://localhost:3850"
local sessionChat = {}
local pingWait = 4
local httpNoticeShown = false
local welcomePending = true
local lastPathAt = 0

local function showAiBadge(parent)
  local gui = Instance.new("BillboardGui")
  gui.Name = "AIDisclosure"
  gui.Size = UDim2.fromOffset(220, 48)
  gui.StudsOffset = Vector3.new(0, 3, 0)
  gui.AlwaysOnTop = true
  local label = Instance.new("TextLabel")
  label.Size = UDim2.fromScale(1, 1)
  label.BackgroundTransparency = 0.15
  label.TextScaled = true
  label.Text = "AI character — not a real person"
  label.Parent = gui
  gui.Parent = parent
  return gui
end

-- Chat display uses TextChatService on the client. The server only fires AIBuddyChat.
local function chatEvent()
  local folder = game:GetService("ReplicatedStorage")
  local event = folder:FindFirstChild("AIBuddyChat")
  if event == nil then
    event = Instance.new("RemoteEvent")
    event.Name = "AIBuddyChat"
    event.Parent = folder
  end
  return event
end

local function setWorldText(text)
  local line = tostring(text or "")
  local buddy = workspace:FindFirstChild("AIBuddy")
  local head = buddy and buddy:FindFirstChild("Head")
  local bubble = head and head:FindFirstChild("SpeechBubble")
  local bubbleText = bubble and bubble:FindFirstChild("SpeechText")
  if bubbleText then
    bubbleText.Text = line
  end
  local sign = workspace:FindFirstChild("WelcomeSign")
  local gui = sign and sign:FindFirstChild("WelcomeGui")
  local welcome = gui and gui:FindFirstChild("WelcomeText")
  if welcome then
    welcome.Text = line
  end
end

local function notice(text)
  setWorldText(text)
  chatEvent():FireAllClients(tostring(text))
end

-- Fail closed when the filter answers with nothing. Unpublished Play Solo can throw, so that case uses a short local fallback.
local function filterText(text, fromUserId)
  local ok, result = pcall(function()
    return TextService:FilterStringAsync(text, fromUserId)
  end)
  if not ok then
    if not RunService:IsStudio() then
      return nil
    end
    local clean = tostring(text or ""):gsub("[%c]", " "):sub(1, 180)
    if clean == "" then
      return nil
    end
    return clean
  end
  if result == nil then
    return nil
  end
  local okRead, filtered = pcall(function()
    return result:GetNonChatStringForBroadcastAsync()
  end)
  if not okRead or filtered == nil or filtered == "" then
    return nil
  end
  return filtered
end

local function rememberLine(userId, line)
  local bucket = sessionChat[userId]
  if bucket == nil then
    bucket = {}
    sessionChat[userId] = bucket
  end
  table.insert(bucket, line)
end

local function sayAsNpc(npc, player, text)
  local fromId = FROM_USER_ID
  if player and type(player.UserId) == "number" and player.UserId > 0 then
    fromId = player.UserId
  end
  local filtered = filterText(text, fromId)
  if filtered == nil then
    return false
  end
  rememberLine(player.UserId, filtered)
  notice(filtered)
  return true
end

Players.PlayerRemoving:Connect(function(player)
  sessionChat[player.UserId] = nil
end)

local function claimOwner(part)
  if part:IsA("BasePart") and not part.Anchored then
    part:SetNetworkOwner(nil)
  end
end

local function claimModel(model)
  for _, part in ipairs(model:GetDescendants()) do
    if part:IsA("BasePart") or part:IsA("VehicleSeat") then
      claimOwner(part)
    end
  end
end

local function afterUnseat(model)
  RunService.Heartbeat:Wait()
  claimModel(model)
end

local function watchSeat(humanoid, model)
  humanoid.Seated:Connect(function(seated, seatPart)
    if seated and seatPart == nil then
      return
    end
    if not seated then
      task.spawn(function()
        afterUnseat(model)
      end)
    end
  end)
end

local function hoverPath(fromPos, toPos)
  local now = os.clock()
  if now - lastPathAt < 0.5 then
    return nil
  end
  lastPathAt = now
  local path = PathfindingService:CreatePath({ AgentHeight = 5, AgentCanJump = true })
  path:ComputeAsync(fromPos, toPos)
  return path
end

local function brick(parent, name, size, pos, color)
  local part = Instance.new("Part")
  part.Name = name
  part.Anchored = true
  part.CanCollide = true
  part.Size = size
  part.Position = pos
  part.Color = color
  part.Parent = parent
  return part
end

local function buildTower(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyTower"
  model.Parent = parent
  for i = 1, 5 do
    brick(model, "TowerBlock", Vector3.new(4, 2, 4), origin + Vector3.new(8, i * 2, 0), Color3.fromRGB(90, 160, 220))
  end
  return model
end

local function buildArch(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyArch"
  model.Parent = parent
  brick(model, "Left", Vector3.new(2, 8, 2), origin + Vector3.new(6, 4, 6), Color3.fromRGB(210, 170, 90))
  brick(model, "Right", Vector3.new(2, 8, 2), origin + Vector3.new(12, 4, 6), Color3.fromRGB(210, 170, 90))
  brick(model, "Top", Vector3.new(8, 2, 2), origin + Vector3.new(9, 9, 6), Color3.fromRGB(210, 170, 90))
  return model
end

local function buildFerrisWheel(parent)
  local hub = Instance.new("Part")
  hub.Name = "FerrisHub"
  hub.Anchored = true
  hub.Parent = parent
  local hubAtt = Instance.new("Attachment")
  hubAtt.Name = "HubAttachment"
  hubAtt.Parent = hub
  local wheel = Instance.new("Part")
  wheel.Name = "FerrisWheel"
  wheel.Anchored = false
  wheel.Parent = parent
  local wheelAtt = Instance.new("Attachment")
  wheelAtt.Name = "WheelAttachment"
  wheelAtt.Parent = wheel
  local hinge = Instance.new("HingeConstraint")
  hinge.Attachment0 = hubAtt
  hinge.Attachment1 = wheelAtt
  hinge.ActuatorType = Enum.ActuatorType.Motor
  hinge.AngularVelocity = 0.35
  hinge.MotorMaxTorque = 100000
  hinge.Parent = wheel
  for index = 1, 8 do
    local cabin = Instance.new("Part")
    cabin.Name = "Cabin"
    cabin.Anchored = false
    cabin.Parent = wheel
    local weld = Instance.new("WeldConstraint")
    weld.Part0 = wheel
    weld.Part1 = cabin
    weld.Parent = cabin
    local seat = Instance.new("Seat")
    seat.Name = "CabinSeat"
    seat.Anchored = false
    seat.Parent = cabin
    local seatWeld = Instance.new("WeldConstraint")
    seatWeld.Part0 = cabin
    seatWeld.Part1 = seat
    seatWeld.Parent = seat
    claimOwner(cabin)
    claimOwner(seat)
  end
  claimOwner(wheel)
  return hinge
end

local chatReady = TextChatService ~= nil

local SHAPES = { Block = true, Ball = true, Cylinder = true, Wedge = true, CornerWedge = true }
local MATERIALS = {
  Plastic = true, SmoothPlastic = true, Wood = true, WoodPlanks = true, Slate = true, Concrete = true, Metal = true,
  CorrodedMetal = true, DiamondPlate = true, Foil = true, Grass = true, Ice = true, Brick = true, Sand = true, Fabric = true,
  Granite = true, Marble = true, Pebble = true, Cobblestone = true, Neon = true, Glass = true, ForceField = true,
  Asphalt = true, Basalt = true, CrackedLava = true, Glacier = true, Ground = true, LeafyGrass = true, Limestone = true,
  Mud = true, Pavement = true, Rock = true, Salt = true, Sandstone = true, Snow = true,
}
local KIDS_MATERIALS = {
  Plastic = true, SmoothPlastic = true, Wood = true, WoodPlanks = true, Slate = true, Concrete = true, Grass = true,
  Ice = true, Brick = true, Sand = true, Fabric = true, Granite = true, Marble = true, Pebble = true, Cobblestone = true,
  Glass = true, Ground = true, LeafyGrass = true, Limestone = true, Mud = true, Pavement = true, Rock = true, Salt = true,
  Sandstone = true, Snow = true, Glacier = true,
}

local function unsafeScript(text)
  local s = string.lower(tostring(text or ""))
  return string.find(s, "loadstring", 1, true) or string.find(s, "getfenv", 1, true) or string.find(s, "setfenv", 1, true)
end

local function partAllowed(shape, material, kids)
  if unsafeScript(shape) or unsafeScript(material) then return false end
  if not SHAPES[shape] or not MATERIALS[material] then return false end
  if kids ~= false and not KIDS_MATERIALS[material] then return false end
  return true
end

local function placePart(parent, shape, material, kids)
  if not partAllowed(shape, material, kids) then return nil end
  local part = Instance.new("Part")
  part.Shape = Enum.PartType[shape == "CornerWedge" and "Block" or shape] or Enum.PartType.Block
  part.Material = Enum.Material[material]
  part.Anchored = true
  part.Parent = parent
  return part
end

local function postJson(path, payload)
  return HttpService:PostAsync(BRIDGE .. path, HttpService:JSONEncode(payload), Enum.HttpContentType.ApplicationJson)
end

local function pingBridge()
  local ok, err = pcall(function()
    postJson("/api/calm/roblox/ping", { place = "starter" })
  end)
  if ok then
    pingWait = 4
    if httpNoticeShown or welcomePending then
      notice("Connected to Simple AI Bridge! Say hi in chat!")
    end
    httpNoticeShown = false
    welcomePending = false
    return true
  end
  local reason = tostring(err or "")
  local line = "Turn on Allow HTTP Requests in Studio Game Settings -> Security"
  if reason ~= "" and not string.find(string.lower(reason), "http requests are not enabled", 1, true) then
    line = line .. " (" .. reason .. ")"
  end
  notice(line)
  httpNoticeShown = true
  pingWait = math.min(30, pingWait * 2)
  return false
end

local function askBuddy(player, text)
  local ok, raw = pcall(function()
    return postJson("/api/calm/roblox/chat", { text = text, player = player.Name, userId = player.UserId })
  end)
  if not ok or type(raw) ~= "string" then
    return nil
  end
  local decodedOk, data = pcall(function()
    return HttpService:JSONDecode(raw)
  end)
  if not decodedOk or type(data) ~= "table" then
    return nil
  end
  return data
end

local recentChat = {}
local chatCool = {}

local function handleChat(player, text)
  if typeof(text) ~= "string" then
    return
  end
  text = string.gsub(text, "^%s+", "")
  text = string.gsub(text, "%s+$", "")
  if text == "" or #text > 240 or string.sub(text, 1, 1) == "/" then
    return
  end
  local stamp = tostring(player.UserId) .. "\n" .. text
  local now = os.clock()
  if recentChat[stamp] and now - recentChat[stamp] < 1.5 then
    return
  end
  if chatCool[player.UserId] and now - chatCool[player.UserId] < 2 then
    return
  end
  recentChat[stamp] = now
  chatCool[player.UserId] = now
  local data = askBuddy(player, text)
  if data == nil or type(data.reply) ~= "string" then
    sayAsNpc(nil, player, "I could not reach the buddy on this computer. Leave Simple AI Bridge open and try again.")
    return
  end
  sayAsNpc(nil, player, data.reply)
  local origin = Vector3.new(0, 3, 0)
  local function replaceNamed(name, builder)
    local old = workspace:FindFirstChild(name)
    if old then
      old:Destroy()
    end
    return builder()
  end
  if data.action == "tower" then
    replaceNamed("BuddyTower", function()
      return buildTower(workspace, origin)
    end)
  elseif data.action == "arch" then
    replaceNamed("BuddyArch", function()
      return buildArch(workspace, origin)
    end)
  elseif data.action == "ferris" then
    replaceNamed("FerrisWheel", function()
      return buildFerrisWheel(workspace)
    end)
  end
end

chatEvent().OnServerEvent:Connect(function(player, text)
  handleChat(player, text)
end)

local function watchPlayer(player)
  player.Chatted:Connect(function(text)
    handleChat(player, text)
  end)
end

local function bindChat()
  for _, player in ipairs(Players:GetPlayers()) do
    watchPlayer(player)
  end
  Players.PlayerAdded:Connect(watchPlayer)
end

task.spawn(function()
  while true do
    pingBridge()
    task.wait(pingWait)
  end
end)

bindChat()

local buddy = workspace:FindFirstChild("AIBuddy")
if buddy then
  local head = buddy:FindFirstChild("Head") or buddy:FindFirstChildWhichIsA("BasePart")
  if head and not head:FindFirstChild("AIDisclosure") then
    showAiBadge(head)
  end
  if head and not head:FindFirstChild("SpeechBubble") then
    local bubble = Instance.new("BillboardGui")
    bubble.Name = "SpeechBubble"
    bubble.Size = UDim2.fromOffset(360, 110)
    bubble.StudsOffset = Vector3.new(0, 5.2, 0)
    bubble.AlwaysOnTop = true
    local speech = Instance.new("TextLabel")
    speech.Name = "SpeechText"
    speech.Size = UDim2.fromScale(1, 1)
    speech.BackgroundTransparency = 0.2
    speech.TextScaled = true
    speech.TextWrapped = true
    speech.Text = "Say hi in chat to talk to your AI buddy!"
    local speechLimit = Instance.new("UITextSizeConstraint")
    speechLimit.MinTextSize = 11
    speechLimit.MaxTextSize = 20
    speechLimit.Parent = speech
    speech.Parent = bubble
    bubble.Parent = head
  end
end

chatEvent()
notice("Waiting for Simple AI Bridge on this computer.")

return {
  showAiBadge = showAiBadge,
  filterText = filterText,
  sayAsNpc = sayAsNpc,
  chatReady = chatReady,
  buildFerrisWheel = buildFerrisWheel,
  partAllowed = partAllowed,
  placePart = placePart,
  shapes = SHAPES,
  materials = MATERIALS,
  watchSeat = watchSeat,
  hoverPath = hoverPath,
}
