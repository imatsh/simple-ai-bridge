-- Simple AI Bridge starter for a kids-friendly Roblox place.
-- Not affiliated with, endorsed by, or sponsored by Roblox Corporation.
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
local undoStacks = {}
local miniGameModels = {}
local PROTECTED_NAMES = { Baseplate = true, SpawnLocation = true, WelcomeSign = true, AIBuddy = true, Tree1 = true, Tree2 = true, Tree3 = true, Tree4 = true }
local MINI_GAME_NAMES = { BuddyObby = true, BuddyRace = true, BuddyHide = true, BuddyCarnival = true, BuddyTag = true }
local activePlayer = nil
local spawnBuild
local undoLastBuild
local clearMiniGames
local waveBuddy
local buildTag

local function showAiBadge(parent)
  local gui = Instance.new("BillboardGui")
  gui.Name = "AIDisclosure"
  gui.Size = UDim2.fromOffset(220, 48)
  gui.StudsOffsetWorldSpace = Vector3.new(0, 2.6, 0)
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
local function studioClean(text)
  if not RunService:IsStudio() then
    return nil
  end
  local clean = tostring(text or ""):gsub("[%c]", " "):sub(1, 180)
  if clean == "" then
    return nil
  end
  return clean
end

local function filterText(text, fromUserId)
  local ok, result = pcall(function()
    return TextService:FilterStringAsync(text, fromUserId)
  end)
  if not ok then
    return studioClean(text)
  end
  if result == nil then
    return nil
  end
  local okRead, filtered = pcall(function()
    return result:GetNonChatStringForBroadcastAsync()
  end)
  if not okRead or filtered == nil or filtered == "" then
    return studioClean(text)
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
  undoStacks[player.UserId] = nil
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

local function groundY()
  local base = workspace:FindFirstChild("Baseplate")
  if base and base:IsA("BasePart") then
    return math.max(0, base.Position.Y + (base.Size.Y / 2))
  end
  return 0
end

local function buildOrigin(player)
  local y = groundY()
  local fallback = Vector3.new(0, y, -14)
  local character = player and player.Character
  local hrp = character and character:FindFirstChild("HumanoidRootPart")
  if hrp == nil then
    return fallback
  end
  local pos = hrp.CFrame.Position + hrp.CFrame.LookVector * 14
  return Vector3.new(pos.X, math.max(0, y), pos.Z)
end

local function buildHouse(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyHouse"
  model.Parent = parent
  local wood = Color3.fromRGB(196, 154, 98)
  local roof = Color3.fromRGB(150, 78, 54)
  brick(model, "WallBack", Vector3.new(10, 6, 1), origin + Vector3.new(0, 3, -4), wood)
  brick(model, "WallLeft", Vector3.new(1, 6, 8), origin + Vector3.new(-5, 3, 0), wood)
  brick(model, "WallRight", Vector3.new(1, 6, 8), origin + Vector3.new(5, 3, 0), wood)
  brick(model, "WallFrontLeft", Vector3.new(3, 6, 1), origin + Vector3.new(-3.5, 3, 4), wood)
  brick(model, "WallFrontRight", Vector3.new(3, 6, 1), origin + Vector3.new(3.5, 3, 4), wood)
  brick(model, "DoorLintel", Vector3.new(4, 2, 1), origin + Vector3.new(0, 5, 4), wood)
  brick(model, "Window", Vector3.new(2, 2, 0.4), origin + Vector3.new(-5, 3.5, 0), Color3.fromRGB(170, 220, 240))
  brick(model, "Roof", Vector3.new(12, 1, 10), origin + Vector3.new(0, 6.5, 0), roof)
  return model
end

local function buildTower(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyTower"
  model.Parent = parent
  for i = 1, 5 do
    brick(model, "TowerBlock", Vector3.new(4, 2, 4), origin + Vector3.new(0, i * 2 - 1, 0), Color3.fromRGB(90, 160, 220))
  end
  return model
end

local function buildCastle(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyCastle"
  model.Parent = parent
  local stone = Color3.fromRGB(150, 150, 155)
  brick(model, "WallBack", Vector3.new(14, 6, 1), origin + Vector3.new(0, 3, -6), stone)
  brick(model, "WallLeft", Vector3.new(1, 6, 12), origin + Vector3.new(-7, 3, 0), stone)
  brick(model, "WallRight", Vector3.new(1, 6, 12), origin + Vector3.new(7, 3, 0), stone)
  brick(model, "WallFrontLeft", Vector3.new(5, 6, 1), origin + Vector3.new(-4.5, 3, 6), stone)
  brick(model, "WallFrontRight", Vector3.new(5, 6, 1), origin + Vector3.new(4.5, 3, 6), stone)
  brick(model, "GateLeft", Vector3.new(1, 5, 1), origin + Vector3.new(-1.5, 2.5, 6), stone)
  brick(model, "GateRight", Vector3.new(1, 5, 1), origin + Vector3.new(1.5, 2.5, 6), stone)
  brick(model, "GateTop", Vector3.new(4, 1, 1), origin + Vector3.new(0, 5.5, 6), stone)
  for _, x in ipairs({ -6, -3, 0, 3, 6 }) do
    brick(model, "Battlement", Vector3.new(1.4, 1.4, 1.4), origin + Vector3.new(x, 6.7, -6), stone)
    brick(model, "Battlement", Vector3.new(1.4, 1.4, 1.4), origin + Vector3.new(x, 6.7, 6), stone)
  end
  return model
end

local function buildBridge(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyBridge"
  model.Parent = parent
  local wood = Color3.fromRGB(168, 122, 72)
  brick(model, "Deck", Vector3.new(14, 1, 4), origin + Vector3.new(0, 0.5, 0), wood)
  brick(model, "RailLeft", Vector3.new(14, 1.4, 0.4), origin + Vector3.new(0, 1.7, -2), wood)
  brick(model, "RailRight", Vector3.new(14, 1.4, 0.4), origin + Vector3.new(0, 1.7, 2), wood)
  return model
end

local function buildArch(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyArch"
  model.Parent = parent
  brick(model, "Left", Vector3.new(2, 8, 2), origin + Vector3.new(-3, 4, 0), Color3.fromRGB(210, 170, 90))
  brick(model, "Right", Vector3.new(2, 8, 2), origin + Vector3.new(3, 4, 0), Color3.fromRGB(210, 170, 90))
  brick(model, "Top", Vector3.new(8, 2, 2), origin + Vector3.new(0, 9, 0), Color3.fromRGB(210, 170, 90))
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

local function pickPlayer(job)
  if type(job) == "table" then
    if type(job.userId) == "number" and job.userId > 0 then
      local found = Players:GetPlayerByUserId(job.userId)
      if found then
        return found
      end
    end
    if type(job.player) == "string" and job.player ~= "" then
      local named = Players:FindFirstChild(job.player)
      if named then
        return named
      end
    end
  end
  if activePlayer and activePlayer.Parent then
    return activePlayer
  end
  return Players:GetPlayers()[1]
end

local function applyPending(pending)
  if type(pending) ~= "table" then
    return
  end
  for _, job in ipairs(pending) do
    if type(job) == "table" then
      local player = pickPlayer(job)
      if type(job.reply) == "string" and job.reply ~= "" then
        notice(job.reply)
      end
      if job.action == "undo" and player then
        undoLastBuild(player)
      elseif job.action == "stop" or job.action == "riddle" then
        clearMiniGames(player)
      elseif job.action == "house" or job.action == "tower" or job.action == "castle" or job.action == "bridge" or job.action == "arch" or job.action == "ferris" or job.action == "obby" or job.action == "race" or job.action == "hide" or job.action == "carnival" or job.action == "tag" then
        if player then
          spawnBuild(player, job.action)
        end
      end
    end
  end
end

local function pingBridge()
  local ok, raw = pcall(function()
    return postJson("/api/calm/roblox/ping", { place = "starter" })
  end)
  if ok then
    local decodedOk, data = pcall(function()
      return HttpService:JSONDecode(raw)
    end)
    if decodedOk and type(data) == "table" then
      applyPending(data.pending)
    end
    pingWait = 4
    if httpNoticeShown or welcomePending then
      notice("Connected to Simple AI Bridge! Say hi in chat!")
    end
    httpNoticeShown = false
    welcomePending = false
    return true
  end
  local reason = tostring(raw or "")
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

local function pushUndo(player, model)
  if player == nil or model == nil then
    return
  end
  local stack = undoStacks[player.UserId]
  if stack == nil then
    stack = {}
    undoStacks[player.UserId] = stack
  end
  table.insert(stack, model)
  while #stack > 5 do
    table.remove(stack, 1)
  end
end

local function dropUndoModel(player, model)
  if player == nil or model == nil then
    return
  end
  local stack = undoStacks[player.UserId]
  if stack == nil then
    return
  end
  local kept = {}
  for _, item in ipairs(stack) do
    if item ~= model then
      table.insert(kept, item)
    end
  end
  undoStacks[player.UserId] = kept
end

undoLastBuild = function(player)
  local stack = player and undoStacks[player.UserId]
  if stack == nil or #stack == 0 then
    return false
  end
  while #stack > 0 do
    local model = table.remove(stack)
    if model and model.Parent and not PROTECTED_NAMES[model.Name] and string.sub(model.Name, 1, 4) ~= "Tree" then
      model:Destroy()
      return true
    end
  end
  return false
end

local function buildObby(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyObby"
  model.Parent = parent
  local pad = Color3.fromRGB(90, 170, 110)
  brick(model, "StartPad", Vector3.new(6, 1, 6), origin + Vector3.new(0, 0.5, 0), pad)
  brick(model, "Jump1", Vector3.new(4, 1, 4), origin + Vector3.new(8, 1.5, 0), pad)
  brick(model, "Jump2", Vector3.new(4, 1, 4), origin + Vector3.new(14, 2.5, 2), pad)
  brick(model, "Jump3", Vector3.new(4, 1, 4), origin + Vector3.new(20, 1.5, 0), pad)
  brick(model, "FinishPad", Vector3.new(6, 1, 6), origin + Vector3.new(28, 0.5, 0), Color3.fromRGB(240, 200, 70))
  return model
end

local function buildRace(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyRace"
  model.Parent = parent
  brick(model, "Track", Vector3.new(28, 1, 6), origin + Vector3.new(12, 0.5, 0), Color3.fromRGB(90, 90, 95))
  brick(model, "StartMark", Vector3.new(1, 3, 6), origin + Vector3.new(0, 2, 0), Color3.fromRGB(240, 240, 240))
  brick(model, "FinishMark", Vector3.new(1, 3, 6), origin + Vector3.new(24, 2, 0), Color3.fromRGB(80, 200, 90))
  return model
end

local function buildHide(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyHide"
  model.Parent = parent
  local wall = Color3.fromRGB(168, 122, 72)
  brick(model, "Floor", Vector3.new(18, 1, 18), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(120, 170, 90))
  brick(model, "WallN", Vector3.new(18, 6, 1), origin + Vector3.new(0, 3.5, -9), wall)
  brick(model, "WallS", Vector3.new(18, 6, 1), origin + Vector3.new(0, 3.5, 9), wall)
  brick(model, "WallW", Vector3.new(1, 6, 18), origin + Vector3.new(-9, 3.5, 0), wall)
  brick(model, "WallE", Vector3.new(1, 6, 18), origin + Vector3.new(9, 3.5, 0), wall)
  brick(model, "HideCrate", Vector3.new(3, 3, 3), origin + Vector3.new(-5, 2, -5), Color3.fromRGB(196, 154, 98))
  brick(model, "HideBush", Vector3.new(3, 3, 3), origin + Vector3.new(5, 2, 4), Color3.fromRGB(70, 140, 70))
  brick(model, "HideWall", Vector3.new(1, 4, 6), origin + Vector3.new(0, 2.5, 3), wall)
  return model
end

local function buildCarnival(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyCarnival"
  model.Parent = parent
  buildFerrisWheel(model)
  brick(model, "BoothLeft", Vector3.new(4, 4, 3), origin + Vector3.new(-10, 2, 0), Color3.fromRGB(210, 70, 80))
  brick(model, "BoothRight", Vector3.new(4, 4, 3), origin + Vector3.new(10, 2, 0), Color3.fromRGB(240, 190, 60))
  brick(model, "CarnivalTrim", Vector3.new(24, 0.4, 1), origin + Vector3.new(0, 0.4, 8), Color3.fromRGB(240, 240, 240))
  model:PivotTo(CFrame.new(origin + Vector3.new(0, 8, 0)))
  return model
end

clearMiniGames = function(player)
  if player then
    local old = miniGameModels[player.UserId]
    if old and old.Parent and not PROTECTED_NAMES[old.Name] then
      dropUndoModel(player, old)
      old:Destroy()
    end
    miniGameModels[player.UserId] = nil
    local stack = undoStacks[player.UserId]
    if stack then
      local kept = {}
      for _, item in ipairs(stack) do
        if item and item.Parent and not MINI_GAME_NAMES[item.Name] then
          table.insert(kept, item)
        end
      end
      undoStacks[player.UserId] = kept
    end
  end
  for _, child in ipairs(workspace:GetChildren()) do
    if MINI_GAME_NAMES[child.Name] and not PROTECTED_NAMES[child.Name] then
      child:Destroy()
    end
  end
end

spawnBuild = function(player, action)
  local origin = buildOrigin(player)
  local model = nil
  if action == "obby" or action == "race" or action == "hide" or action == "carnival" or action == "tag" then
    clearMiniGames(player)
  end
  if action == "house" then
    model = buildHouse(workspace, origin)
  elseif action == "tower" then
    model = buildTower(workspace, origin)
  elseif action == "castle" then
    model = buildCastle(workspace, origin)
  elseif action == "bridge" then
    model = buildBridge(workspace, origin)
  elseif action == "arch" then
    model = buildArch(workspace, origin)
  elseif action == "ferris" then
    model = Instance.new("Model")
    model.Name = "BuddyFerris"
    model.Parent = workspace
    buildFerrisWheel(model)
    model:PivotTo(CFrame.new(origin + Vector3.new(0, 8, 0)))
  elseif action == "obby" then
    model = buildObby(workspace, origin)
  elseif action == "race" then
    model = buildRace(workspace, origin)
  elseif action == "hide" then
    model = buildHide(workspace, origin)
  elseif action == "carnival" then
    model = buildCarnival(workspace, origin)
  elseif action == "tag" then
    model = buildTag(workspace, origin)
  end
  if model then
    pushUndo(player, model)
    if MINI_GAME_NAMES[model.Name] then
      miniGameModels[player.UserId] = model
    end
  end
  return model
end

local function handleChat(player, text)
  if typeof(text) ~= "string" then
    return
  end
  text = string.gsub(text, "^%s+", "")
  text = string.gsub(text, "%s+$", "")
  if text == "" or #text > 240 or string.sub(text, 1, 1) == "/" then
    return
  end
  activePlayer = player
  waveBuddy()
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
  setWorldText("Thinking...")
  local data = askBuddy(player, text)
  if data == nil or type(data.reply) ~= "string" then
    sayAsNpc(nil, player, "I could not reach the buddy on this computer. Leave Simple AI Bridge open and try again.")
    return
  end
  sayAsNpc(nil, player, data.reply)
  if data.action == "undo" then
    undoLastBuild(player)
  elseif data.action == "stop" or data.action == "riddle" then
    clearMiniGames(player)
  elseif data.action == "house" or data.action == "tower" or data.action == "castle" or data.action == "bridge" or data.action == "arch" or data.action == "ferris" or data.action == "obby" or data.action == "race" or data.action == "hide" or data.action == "carnival" or data.action == "tag" then
    spawnBuild(player, data.action)
  end
end

buildTag = function(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyTag"
  model.Parent = parent
  brick(model, "Arena", Vector3.new(20, 1, 20), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(90, 170, 110))
  brick(model, "StartMark", Vector3.new(4, 1, 4), origin + Vector3.new(-6, 1.1, 0), Color3.fromRGB(240, 240, 240))
  brick(model, "SafePad", Vector3.new(4, 1, 4), origin + Vector3.new(6, 1.1, 0), Color3.fromRGB(80, 200, 90))
  return model
end

local function buddyRoot()
  local buddy = workspace:FindFirstChild("AIBuddy")
  if buddy == nil then
    return nil, nil, nil
  end
  local root = buddy:FindFirstChild("HumanoidRootPart") or buddy:FindFirstChild("Torso")
  local humanoid = buddy:FindFirstChildOfClass("Humanoid")
  return buddy, root, humanoid
end

local function weldTo(part0, part1, name)
  if part0 == nil or part1 == nil then
    return nil
  end
  local existing = part1:FindFirstChild(name)
  if existing then
    return existing
  end
  local weld = Instance.new("Weld")
  weld.Name = name
  weld.Part0 = part0
  weld.Part1 = part1
  weld.C0 = part0.CFrame:ToObjectSpace(part1.CFrame)
  weld.C1 = CFrame.new()
  weld.Parent = part1
  return weld
end

local function dressBuddy()
  local buddy = workspace:FindFirstChild("AIBuddy")
  if buddy == nil then
    return
  end
  local torso = buddy:FindFirstChild("Torso")
  local root = buddy:FindFirstChild("HumanoidRootPart")
  if root == nil and torso and torso:IsA("BasePart") then
    root = Instance.new("Part")
    root.Name = "HumanoidRootPart"
    root.Size = Vector3.new(2, 2, 1)
    root.Transparency = 1
    root.CFrame = torso.CFrame
    root.Parent = buddy
  end
  if root == nil then
    return
  end
  buddy.PrimaryPart = root
  root.Anchored = false
  root.CanCollide = false
  root.Massless = false
  for _, part in ipairs(buddy:GetDescendants()) do
    if part:IsA("BasePart") then
      part.Anchored = false
      if part.Name == "HumanoidRootPart" or part.Name == "Head" or part.Name == "LeftArm" or part.Name == "RightArm" or part.Name == "Torso" then
        part.CanCollide = false
      elseif part.Name == "LeftLeg" or part.Name == "RightLeg" then
        part.CanCollide = true
      else
        part.CanCollide = false
      end
    end
  end
  if torso and torso:IsA("BasePart") then
    weldTo(root, torso, "RootJoint")
  end
  local joints = {
    Head = torso,
    LeftArm = torso,
    RightArm = torso,
    LeftLeg = torso,
    RightLeg = torso,
  }
  for name, parentPart in pairs(joints) do
    local part = buddy:FindFirstChild(name)
    if part and part:IsA("BasePart") and parentPart then
      local jointName = name == "RightArm" and "RightShoulder" or (name .. "Weld")
      weldTo(parentPart, part, jointName)
    end
  end
  local head = buddy:FindFirstChild("Head")
  if head and head:FindFirstChild("LeftEye") == nil then
    local function faceBit(name, size, offset, color)
      local bit = Instance.new("Part")
      bit.Name = name
      bit.Size = size
      bit.Color = color
      bit.Anchored = false
      bit.CanCollide = false
      bit.Massless = true
      bit.CFrame = head.CFrame * CFrame.new(offset)
      bit.Parent = buddy
      local weld = Instance.new("WeldConstraint")
      weld.Name = "BuddyWeld"
      weld.Part0 = head
      weld.Part1 = bit
      weld.Parent = bit
    end
    faceBit("LeftEye", Vector3.new(0.3, 0.3, 0.1), Vector3.new(-0.4, 0.1, -0.5), Color3.fromRGB(30, 30, 30))
    faceBit("RightEye", Vector3.new(0.3, 0.3, 0.1), Vector3.new(0.4, 0.1, -0.5), Color3.fromRGB(30, 30, 30))
    faceBit("Smile", Vector3.new(0.7, 0.1, 0.1), Vector3.new(0, -0.2, -0.5), Color3.fromRGB(180, 70, 80))
  end
  local colors = {
    Torso = Color3.fromRGB(46, 158, 91),
    LeftArm = Color3.fromRGB(70, 140, 210),
    RightArm = Color3.fromRGB(70, 140, 210),
    LeftLeg = Color3.fromRGB(40, 90, 70),
    RightLeg = Color3.fromRGB(40, 90, 70),
    Head = Color3.fromRGB(245, 214, 170),
  }
  for name, color in pairs(colors) do
    local part = buddy:FindFirstChild(name)
    if part and part:IsA("BasePart") then
      part.Color = color
    end
  end
end

local wavingUntil = 0
waveBuddy = function()
  wavingUntil = os.clock() + 1.2
end

local restShoulder = CFrame.new(1.5, 0.5, 0)
RunService.Heartbeat:Connect(function()
  local buddy, root, humanoid = buddyRoot()
  if buddy == nil or root == nil then
    return
  end
  local player = activePlayer
  if player == nil or player.Parent == nil then
    player = Players:GetPlayers()[1]
  end
  local character = player and player.Character
  local target = character and character:FindFirstChild("HumanoidRootPart")
  local walking = false
  if target then
    local offset = target.Position - root.Position
    local flat = Vector3.new(offset.X, 0, offset.Z)
    local dist = flat.Magnitude
    if dist > 7.2 then
      walking = true
      local goal = target.Position - flat.Unit * 7
      if humanoid then
        humanoid:MoveTo(Vector3.new(goal.X, root.Position.Y, goal.Z))
      end
    elseif dist > 0.4 then
      local look = Vector3.new(target.Position.X, root.Position.Y, target.Position.Z)
      if (look - root.Position).Magnitude > 0.2 then
        local faced = CFrame.new(root.Position, look)
        root.CFrame = root.CFrame:Lerp(faced, 0.12)
      end
    end
  end
  local rightArm = buddy:FindFirstChild("RightArm")
  local shoulder = rightArm and rightArm:FindFirstChild("RightShoulder")
  if shoulder and shoulder:IsA("Weld") then
    if wavingUntil > os.clock() then
      local swing = math.sin(os.clock() * 10) * 0.45
      shoulder.C0 = restShoulder * CFrame.Angles(math.rad(-110) + swing, 0, math.rad(12))
    else
      shoulder.C0 = restShoulder
    end
  end
end)

dressBuddy()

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
  local humanoid = buddy:FindFirstChildOfClass("Humanoid")
  if humanoid then
    humanoid.DisplayDistanceType = Enum.HumanoidDisplayDistanceType.None
  end
  local head = buddy:FindFirstChild("Head") or buddy:FindFirstChildWhichIsA("BasePart")
  if head and not head:FindFirstChild("AIDisclosure") then
    showAiBadge(head)
  end
  local badge = head and head:FindFirstChild("AIDisclosure")
  if badge then
    badge.StudsOffsetWorldSpace = Vector3.new(0, 2.6, 0)
  end
  if head and not head:FindFirstChild("SpeechBubble") then
    local bubble = Instance.new("BillboardGui")
    bubble.Name = "SpeechBubble"
    bubble.Size = UDim2.fromOffset(360, 110)
    bubble.StudsOffsetWorldSpace = Vector3.new(0, 5.4, 0)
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
  local speechBubble = head and head:FindFirstChild("SpeechBubble")
  if speechBubble then
    speechBubble.StudsOffsetWorldSpace = Vector3.new(0, 5.4, 0)
  end
end

chatEvent()
notice("Waiting for Simple AI Bridge on this computer.")

local exports = {
  showAiBadge = showAiBadge,
  filterText = filterText,
  sayAsNpc = sayAsNpc,
  chatReady = chatReady,
  buildFerrisWheel = buildFerrisWheel,
  buildObby = buildObby,
  buildRace = buildRace,
  buildHide = buildHide,
  buildCarnival = buildCarnival,
  partAllowed = partAllowed,
  placePart = placePart,
  shapes = SHAPES,
  materials = MATERIALS,
  watchSeat = watchSeat,
  hoverPath = hoverPath,
}
return exports
