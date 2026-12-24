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
local PROTECTED_NAMES = { Baseplate = true, SpawnLocation = true, WelcomeSign = true, WelcomePad = true, AIBuddy = true, Tree1 = true, Tree2 = true, Tree3 = true, Tree4 = true, VillageHouse = true, VillageFriend = true, StarterVillage = true, BuddyCar = true, BuddyPlane = true }
local PACK_NAMES = { family_flat = "PackFamilyFlat", fort_battle = "PackFortBattle", streamer_stage = "PackStreamerStage", mega_collab = "PackMegaCollab" }
local PACK_TITLES = { family_flat = "family flat", fort_battle = "fort battle", streamer_stage = "streamer stage", mega_collab = "mega collab" }
local starterVillageTried = false
local flyingUntil = 0
local MINI_GAME_NAMES = { BuddyObby = true, BuddyRace = true, BuddyHide = true, BuddyCarnival = true, BuddyTag = true, BuddyRiddle = true }
local activePlayer = nil
local spawnBuild
local undoLastBuild
local clearMiniGames
local waveBuddy
local buildTag
local buddyRoot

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

local function buildHouse(parent, origin, kind)
  local model = Instance.new("Model")
  model.Name = kind == "cottage" and "BuddyCottage" or (kind == "cabin" and "BuddyCabin" or "BuddyHouse")
  model.Parent = parent
  local wood = kind == "cabin" and Color3.fromRGB(120, 84, 48) or Color3.fromRGB(196, 154, 98)
  local roof = kind == "cabin" and Color3.fromRGB(90, 58, 36) or Color3.fromRGB(150, 78, 54)
  local w, d = 22, 16
  brick(model, "Floor", Vector3.new(w, 1, d), origin + Vector3.new(0, 0.5, 0), wood)
  brick(model, "WallBack", Vector3.new(w, 9, 1), origin + Vector3.new(0, 5, -d / 2), wood)
  brick(model, "WallLeft", Vector3.new(1, 9, d), origin + Vector3.new(-w / 2, 5, 0), wood)
  brick(model, "WallRight", Vector3.new(1, 9, d), origin + Vector3.new(w / 2, 5, 0), wood)
  brick(model, "WallFrontLeft", Vector3.new(8, 9, 1), origin + Vector3.new(-7, 5, d / 2), wood)
  brick(model, "WallFrontRight", Vector3.new(8, 9, 1), origin + Vector3.new(7, 5, d / 2), wood)
  brick(model, "DoorLintel", Vector3.new(6, 2, 1), origin + Vector3.new(0, 8.5, d / 2), wood)
  brick(model, "InnerWall", Vector3.new(1, 9, d - 2), origin + Vector3.new(0, 5, 0), wood)
  brick(model, "DoorGap", Vector3.new(3, 6, 1.2), origin + Vector3.new(0, 3.5, 0), wood)
  brick(model, "Window", Vector3.new(2, 2, 0.4), origin + Vector3.new(-w / 2, 5, 0), Color3.fromRGB(170, 220, 240))
  brick(model, "Window2", Vector3.new(2, 2, 0.4), origin + Vector3.new(w / 2, 5, 0), Color3.fromRGB(170, 220, 240))
  brick(model, "Bed", Vector3.new(4, 1, 6), origin + Vector3.new(-6, 1.2, -3), Color3.fromRGB(180, 60, 70))
  brick(model, "Table", Vector3.new(3, 2, 3), origin + Vector3.new(6, 1.5, -3), Color3.fromRGB(120, 80, 40))
  brick(model, "Chest", Vector3.new(3, 2, 2), origin + Vector3.new(6, 1.5, 4), Color3.fromRGB(150, 100, 40))
  brick(model, "Chair", Vector3.new(2, 2, 2), origin + Vector3.new(6, 1.5, -6), Color3.fromRGB(110, 70, 36))
  brick(model, "Shelf", Vector3.new(3, 4, 1), origin + Vector3.new(-6, 2.5, 5), Color3.fromRGB(130, 90, 50))
  brick(model, "Roof", Vector3.new(w + 2, 1, d + 2), origin + Vector3.new(0, 10, 0), roof)
  if kind == "cabin" then
    brick(model, "Porch", Vector3.new(w, 0.6, 4), origin + Vector3.new(0, 0.4, d / 2 + 2), Color3.fromRGB(140, 100, 60))
    brick(model, "PorchRailL", Vector3.new(0.4, 2, 4), origin + Vector3.new(-w / 2, 1.6, d / 2 + 2), wood)
    brick(model, "PorchRailR", Vector3.new(0.4, 2, 4), origin + Vector3.new(w / 2, 1.6, d / 2 + 2), wood)
  end
  if kind == "cottage" then
    brick(model, "FlowerBed", Vector3.new(6, 0.6, 2), origin + Vector3.new(0, 0.4, d / 2 + 2), Color3.fromRGB(70, 130, 60))
  end
  return model
end

local function buildTower(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyTower"
  model.Parent = parent
  local stone = Color3.fromRGB(140, 140, 148)
  brick(model, "TowerFloor", Vector3.new(8, 1, 8), origin + Vector3.new(0, 0.5, 0), stone)
  brick(model, "TowerBack", Vector3.new(8, 18, 1), origin + Vector3.new(0, 9.5, -3.5), stone)
  brick(model, "TowerLeft", Vector3.new(1, 18, 8), origin + Vector3.new(-3.5, 9.5, 0), stone)
  brick(model, "TowerRight", Vector3.new(1, 18, 8), origin + Vector3.new(3.5, 9.5, 0), stone)
  brick(model, "TowerFrontLeft", Vector3.new(2.5, 18, 1), origin + Vector3.new(-2.75, 9.5, 3.5), stone)
  brick(model, "TowerFrontRight", Vector3.new(2.5, 18, 1), origin + Vector3.new(2.75, 9.5, 3.5), stone)
  brick(model, "TowerLintel", Vector3.new(3, 14, 1), origin + Vector3.new(0, 11.5, 3.5), stone)
  brick(model, "TowerDeck", Vector3.new(9, 1, 9), origin + Vector3.new(0, 19, 0), stone)
  brick(model, "LookoutRail", Vector3.new(9, 1.4, 0.4), origin + Vector3.new(0, 20.2, -4.3), stone)
  stoneStairs(model, origin + Vector3.new(0, 1, -1.6), 14, stone)
  brick(model, "TowerLamp", Vector3.new(1, 1, 1), origin + Vector3.new(0, 20.4, 0), Color3.fromRGB(255, 220, 120))
  return model
end

local function stoneStairs(model, origin, steps, color)
  for i = 1, steps do
    brick(model, "Stair", Vector3.new(3, 1, 1.4), origin + Vector3.new(0, i - 0.5, (i - 1) * 1.2), color)
  end
end

local function hollowTower(model, origin, stone)
  brick(model, "TowerFloor", Vector3.new(6, 1, 6), origin + Vector3.new(0, 0.5, 0), stone)
  brick(model, "TowerBack", Vector3.new(6, 16, 1), origin + Vector3.new(0, 8.5, -2.5), stone)
  brick(model, "TowerLeft", Vector3.new(1, 16, 6), origin + Vector3.new(-2.5, 8.5, 0), stone)
  brick(model, "TowerRight", Vector3.new(1, 16, 6), origin + Vector3.new(2.5, 8.5, 0), stone)
  brick(model, "TowerFrontLeft", Vector3.new(2, 16, 1), origin + Vector3.new(-2, 8.5, 2.5), stone)
  brick(model, "TowerFrontRight", Vector3.new(2, 16, 1), origin + Vector3.new(2, 8.5, 2.5), stone)
  brick(model, "TowerLintel", Vector3.new(2, 12, 1), origin + Vector3.new(0, 10.5, 2.5), stone)
  brick(model, "TowerDeck", Vector3.new(6, 1, 6), origin + Vector3.new(0, 16.5, 0), stone)
  brick(model, "TowerTop", Vector3.new(7, 1, 7), origin + Vector3.new(0, 17.5, 0), stone)
  stoneStairs(model, origin + Vector3.new(0, 1, -1.4), 12, stone)
end

local function buildCastle(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyCastle"
  model.Parent = parent
  local stone = Color3.fromRGB(150, 150, 155)
  local moss = Color3.fromRGB(120, 130, 120)
  brick(model, "Courtyard", Vector3.new(28, 1, 28), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(90, 140, 70))
  brick(model, "WallBack", Vector3.new(28, 10, 2), origin + Vector3.new(0, 5.5, -13), stone)
  brick(model, "WallLeft", Vector3.new(2, 10, 28), origin + Vector3.new(-13, 5.5, 0), stone)
  brick(model, "WallRight", Vector3.new(2, 10, 28), origin + Vector3.new(13, 5.5, 0), stone)
  brick(model, "WallFrontLeft", Vector3.new(10, 10, 2), origin + Vector3.new(-9, 5.5, 13), stone)
  brick(model, "WallFrontRight", Vector3.new(10, 10, 2), origin + Vector3.new(9, 5.5, 13), stone)
  brick(model, "GateTop", Vector3.new(8, 2, 2), origin + Vector3.new(0, 10, 13), stone)
  for _, pos in ipairs({ Vector3.new(-13, 0, -13), Vector3.new(13, 0, -13), Vector3.new(-13, 0, 13), Vector3.new(13, 0, 13) }) do
    hollowTower(model, origin + pos, stone)
  end
  brick(model, "KeepFloor", Vector3.new(10, 1, 10), origin + Vector3.new(0, 1, 0), stone)
  brick(model, "KeepBack", Vector3.new(10, 16, 1), origin + Vector3.new(0, 9, -4.5), stone)
  brick(model, "KeepLeft", Vector3.new(1, 16, 10), origin + Vector3.new(-4.5, 9, 0), stone)
  brick(model, "KeepRight", Vector3.new(1, 16, 10), origin + Vector3.new(4.5, 9, 0), stone)
  brick(model, "KeepFrontLeft", Vector3.new(3.5, 16, 1), origin + Vector3.new(-3.25, 9, 4.5), stone)
  brick(model, "KeepFrontRight", Vector3.new(3.5, 16, 1), origin + Vector3.new(3.25, 9, 4.5), stone)
  brick(model, "KeepLintel", Vector3.new(3, 12, 1), origin + Vector3.new(0, 11, 4.5), stone)
  brick(model, "KeepRoom", Vector3.new(8, 1, 8), origin + Vector3.new(0, 8, 0), Color3.fromRGB(120, 90, 50))
  brick(model, "KeepRoof", Vector3.new(11, 1, 11), origin + Vector3.new(0, 17.5, 0), moss)
  stoneStairs(model, origin + Vector3.new(2.2, 1.5, -2.5), 7, stone)
  brick(model, "SideFloor", Vector3.new(6, 1, 6), origin + Vector3.new(-8, 1, 6), stone)
  brick(model, "SideBack", Vector3.new(6, 6, 1), origin + Vector3.new(-8, 4, 3.5), stone)
  brick(model, "SideLeft", Vector3.new(1, 6, 6), origin + Vector3.new(-10.5, 4, 6), stone)
  brick(model, "SideRight", Vector3.new(1, 6, 6), origin + Vector3.new(-5.5, 4, 6), stone)
  brick(model, "SideFrontLeft", Vector3.new(2, 6, 1), origin + Vector3.new(-9.5, 4, 8.5), stone)
  brick(model, "SideFrontRight", Vector3.new(2, 6, 1), origin + Vector3.new(-6.5, 4, 8.5), stone)
  brick(model, "SideLintel", Vector3.new(2, 2, 1), origin + Vector3.new(-8, 6.5, 8.5), stone)
  brick(model, "SideRoof", Vector3.new(7, 1, 7), origin + Vector3.new(-8, 7.5, 6), moss)
  brick(model, "SideBed", Vector3.new(3, 1, 4), origin + Vector3.new(-8, 1.7, 5), Color3.fromRGB(180, 60, 70))
  for _, x in ipairs({ -10, -6, -2, 2, 6, 10 }) do
    brick(model, "Battlement", Vector3.new(1.6, 1.6, 1.6), origin + Vector3.new(x, 11.2, -13), stone)
    brick(model, "Battlement", Vector3.new(1.6, 1.6, 1.6), origin + Vector3.new(x, 11.2, 13), stone)
  end
  return model
end

local function buildCar(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyCar"
  model.Parent = parent
  brick(model, "Body", Vector3.new(6, 2, 10), origin + Vector3.new(0, 2, 0), Color3.fromRGB(40, 110, 200))
  local seat = Instance.new("VehicleSeat")
  seat.Name = "DriveSeat"
  seat.Size = Vector3.new(2, 1, 2)
  seat.Anchored = false
  seat.Parent = model
  seat.CFrame = CFrame.new(origin + Vector3.new(0, 3.2, 0))
  return model
end

local function buildPlane(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyPlane"
  model.Parent = parent
  brick(model, "Body", Vector3.new(4, 3, 12), origin + Vector3.new(0, 4, 0), Color3.fromRGB(230, 230, 235))
  brick(model, "Wing", Vector3.new(16, 0.6, 4), origin + Vector3.new(0, 4, 0), Color3.fromRGB(200, 60, 60))
  local seat = Instance.new("VehicleSeat")
  seat.Name = "PilotSeat"
  seat.Size = Vector3.new(2, 1, 2)
  seat.Parent = model
  seat.CFrame = CFrame.new(origin + Vector3.new(0, 5.2, 1))
  return model
end

local function spotClear(pos, size)
  local ignore = {}
  local base = workspace:FindFirstChild("Baseplate")
  if base then
    table.insert(ignore, base)
  end
  local params = OverlapParams.new()
  params.FilterType = Enum.RaycastFilterType.Exclude
  params.FilterDescendantsInstances = ignore
  local hits = workspace:GetPartBoundsInBox(CFrame.new(pos), size, params)
  for _, part in ipairs(hits) do
    if part and part.Name ~= "Baseplate" then
      return false
    end
  end
  return true
end

local function villageHouse(parent, name, origin, wall, roof)
  if not spotClear(origin + Vector3.new(0, 5, 0), Vector3.new(16, 10, 14)) then
    return nil
  end
  local model = Instance.new("Model")
  model.Name = name
  model.Parent = parent
  brick(model, "Floor", Vector3.new(14, 1, 12), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(168, 122, 72))
  brick(model, "WallBack", Vector3.new(14, 8, 1), origin + Vector3.new(0, 4.5, -5.5), wall)
  brick(model, "WallLeft", Vector3.new(1, 8, 12), origin + Vector3.new(-6.5, 4.5, 0), wall)
  brick(model, "WallRight", Vector3.new(1, 8, 12), origin + Vector3.new(6.5, 4.5, 0), wall)
  brick(model, "WallFrontLeft", Vector3.new(5, 8, 1), origin + Vector3.new(-4.5, 4.5, 5.5), wall)
  brick(model, "WallFrontRight", Vector3.new(5, 8, 1), origin + Vector3.new(4.5, 4.5, 5.5), wall)
  brick(model, "DoorLintel", Vector3.new(4, 2, 1), origin + Vector3.new(0, 7.5, 5.5), wall)
  brick(model, "InnerWall", Vector3.new(1, 8, 10), origin + Vector3.new(0, 4.5, -0.5), wall)
  brick(model, "Window", Vector3.new(2, 2, 0.4), origin + Vector3.new(-6.5, 4.5, 0), Color3.fromRGB(170, 220, 240))
  brick(model, "Window2", Vector3.new(2, 2, 0.4), origin + Vector3.new(6.5, 4.5, 0), Color3.fromRGB(170, 220, 240))
  brick(model, "Bed", Vector3.new(4, 1, 6), origin + Vector3.new(-3.5, 1.2, -2), Color3.fromRGB(180, 60, 70))
  brick(model, "Table", Vector3.new(3, 2, 3), origin + Vector3.new(3.5, 1.5, -2), Color3.fromRGB(120, 80, 40))
  brick(model, "Chest", Vector3.new(3, 2, 2), origin + Vector3.new(3.5, 1.5, 3), Color3.fromRGB(150, 100, 40))
  brick(model, "Roof", Vector3.new(16, 1, 14), origin + Vector3.new(0, 9, 0), roof)
  return model
end

local function friendFigure(parent, name, pos, shirt)
  local model = Instance.new("Model")
  model.Name = name
  model.Parent = parent
  local skin = Color3.fromRGB(232, 196, 160)
  brick(model, "LeftLeg", Vector3.new(1, 2, 1), pos + Vector3.new(-0.5, 1, 0), Color3.fromRGB(50, 70, 110))
  brick(model, "RightLeg", Vector3.new(1, 2, 1), pos + Vector3.new(0.5, 1, 0), Color3.fromRGB(50, 70, 110))
  brick(model, "Torso", Vector3.new(2, 2, 1), pos + Vector3.new(0, 3, 0), shirt)
  brick(model, "LeftArm", Vector3.new(1, 2, 1), pos + Vector3.new(-1.5, 3, 0), skin)
  brick(model, "RightArm", Vector3.new(1, 2, 1), pos + Vector3.new(1.5, 3, 0), skin)
  local head = brick(model, "Head", Vector3.new(1.4, 1.4, 1.4), pos + Vector3.new(0, 4.7, 0), skin)
  local gui = Instance.new("BillboardGui")
  gui.Name = "FriendName"
  gui.Size = UDim2.fromOffset(140, 28)
  gui.StudsOffsetWorldSpace = Vector3.new(0, 1.6, 0)
  gui.AlwaysOnTop = true
  local label = Instance.new("TextLabel")
  label.Size = UDim2.fromScale(1, 1)
  label.BackgroundTransparency = 0.25
  label.TextScaled = true
  label.Text = name
  label.Parent = gui
  gui.Parent = head
  return model
end

local function buildVillage(parent, origin)
  if parent:FindFirstChild("StarterVillage") then
    return parent:FindFirstChild("StarterVillage")
  end
  local model = Instance.new("Model")
  model.Name = "StarterVillage"
  model.Parent = parent
  local path = Color3.fromRGB(150, 120, 80)
  brick(model, "PathX", Vector3.new(48, 0.4, 4), origin + Vector3.new(0, 0.2, 18), path)
  brick(model, "PathZ", Vector3.new(4, 0.4, 36), origin + Vector3.new(0, 0.2, 8), path)
  brick(model, "Plaza", Vector3.new(12, 0.5, 12), origin + Vector3.new(0, 0.25, 18), Color3.fromRGB(130, 130, 125))
  villageHouse(model, "VillageHouse", origin + Vector3.new(18, 0, 18), Color3.fromRGB(196, 154, 98), Color3.fromRGB(150, 78, 54))
  villageHouse(model, "VillageHouse2", origin + Vector3.new(-18, 0, 18), Color3.fromRGB(176, 140, 96), Color3.fromRGB(120, 70, 50))
  villageHouse(model, "VillageHouse3", origin + Vector3.new(18, 0, -20), Color3.fromRGB(160, 150, 120), Color3.fromRGB(90, 90, 100))
  friendFigure(model, "FarmerFern", origin + Vector3.new(4, 0, 16), Color3.fromRGB(80, 140, 90))
  friendFigure(model, "BuilderBo", origin + Vector3.new(-4, 0, 16), Color3.fromRGB(70, 110, 170))
  friendFigure(model, "LibrarianLumi", origin + Vector3.new(3, 0, 22), Color3.fromRGB(140, 90, 160))
  friendFigure(model, "VillageFriend", origin + Vector3.new(-3, 0, 22), Color3.fromRGB(180, 120, 70))
  return model
end

local function ensureStarterVillage()
  if starterVillageTried then
    return
  end
  starterVillageTried = true
  if workspace:FindFirstChild("StarterVillage") then
    return
  end
  buildVillage(workspace, Vector3.new(0, groundY(), 0))
end

local function packOrigin()
  return Vector3.new(0, groundY(), 110)
end

local function buildFamilyFlat(parent, origin)
  local model = Instance.new("Model")
  model.Name = "PackFamilyFlat"
  model.Parent = parent
  brick(model, "Plaza", Vector3.new(36, 1, 36), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(150, 150, 145))
  brick(model, "PathX", Vector3.new(112, 0.4, 6), origin + Vector3.new(0, 0.3, 0), Color3.fromRGB(150, 120, 80))
  brick(model, "PathZ", Vector3.new(6, 0.4, 112), origin + Vector3.new(0, 0.3, 0), Color3.fromRGB(150, 120, 80))
  brick(model, "Campfire", Vector3.new(3, 1, 3), origin + Vector3.new(0, 1.1, 0), Color3.fromRGB(180, 90, 40))
  brick(model, "BenchN", Vector3.new(6, 1, 1.4), origin + Vector3.new(0, 1.1, -4), Color3.fromRGB(120, 80, 40))
  brick(model, "BenchS", Vector3.new(6, 1, 1.4), origin + Vector3.new(0, 1.1, 4), Color3.fromRGB(120, 80, 40))
  for i, plot in ipairs({ Vector3.new(36, 0, 36), Vector3.new(-36, 0, 36), Vector3.new(-36, 0, -36), Vector3.new(36, 0, -36) }) do
    brick(model, "Plot", Vector3.new(28, 0.4, 28), origin + plot + Vector3.new(0, 0.2, 0), Color3.fromRGB(90, 150, 70))
    brick(model, "FenceN", Vector3.new(28, 2, 0.4), origin + plot + Vector3.new(0, 1.2, -14), Color3.fromRGB(120, 80, 40))
    brick(model, "FenceS", Vector3.new(28, 2, 0.4), origin + plot + Vector3.new(0, 1.2, 14), Color3.fromRGB(120, 80, 40))
    brick(model, "FenceE", Vector3.new(0.4, 2, 28), origin + plot + Vector3.new(14, 1.2, 0), Color3.fromRGB(120, 80, 40))
    brick(model, "FenceW", Vector3.new(0.4, 2, 28), origin + plot + Vector3.new(-14, 1.2, 0), Color3.fromRGB(120, 80, 40))
    brick(model, "Chest", Vector3.new(3, 2, 2), origin + plot + Vector3.new(-8, 1.4, 0), Color3.fromRGB(150, 100, 40))
    villageHouse(model, "FamilyHome" .. i, origin + plot + Vector3.new(4, 0, 2), Color3.fromRGB(196, 154, 98), Color3.fromRGB(150, 78, 54))
  end
  return model
end

local function buildFortBattle(parent, origin)
  local model = Instance.new("Model")
  model.Name = "PackFortBattle"
  model.Parent = parent
  local stone = Color3.fromRGB(140, 140, 145)
  brick(model, "Bridge", Vector3.new(48, 1, 8), origin + Vector3.new(0, 1.4, 0), Color3.fromRGB(110, 80, 50))
  brick(model, "Moat", Vector3.new(12, 0.6, 56), origin + Vector3.new(0, 0.2, 0), Color3.fromRGB(50, 90, 160))
  for _, team in ipairs({ { x = -40, color = Color3.fromRGB(180, 50, 50) }, { x = 40, color = Color3.fromRGB(50, 80, 180) } }) do
    local base = origin + Vector3.new(team.x, 0, 0)
    brick(model, "FortFloor", Vector3.new(24, 1, 24), base + Vector3.new(0, 0.5, 0), stone)
    brick(model, "FortBack", Vector3.new(24, 12, 1), base + Vector3.new(0, 6.5, -11.5), stone)
    brick(model, "FortLeft", Vector3.new(1, 12, 24), base + Vector3.new(-11.5, 6.5, 0), stone)
    brick(model, "FortRight", Vector3.new(1, 12, 24), base + Vector3.new(11.5, 6.5, 0), stone)
    brick(model, "FortFrontL", Vector3.new(8, 12, 1), base + Vector3.new(-8, 6.5, 11.5), stone)
    brick(model, "FortFrontR", Vector3.new(8, 12, 1), base + Vector3.new(8, 6.5, 11.5), stone)
    brick(model, "GateLintel", Vector3.new(8, 3, 1), base + Vector3.new(0, 11, 11.5), stone)
    hollowTower(model, base + Vector3.new(-11, 0, -11), stone)
    hollowTower(model, base + Vector3.new(11, 0, -11), stone)
    hollowTower(model, base + Vector3.new(-11, 0, 11), stone)
    hollowTower(model, base + Vector3.new(11, 0, 11), stone)
    brick(model, "Banner", Vector3.new(1, 8, 1), base + Vector3.new(0, 14, -11), team.color)
    brick(model, "Pad", Vector3.new(5, 0.4, 5), base + Vector3.new(0, 1.2, 0), team.color)
    brick(model, "Keep", Vector3.new(8, 10, 8), base + Vector3.new(0, 5.5, -4), stone)
    brick(model, "KeepRoom", Vector3.new(6, 1, 6), base + Vector3.new(0, 6, -4), Color3.fromRGB(120, 90, 50))
  end
  return model
end

local function buildStreamerStage(parent, origin)
  local model = Instance.new("Model")
  model.Name = "PackStreamerStage"
  model.Parent = parent
  brick(model, "Stage", Vector3.new(32, 2, 16), origin + Vector3.new(0, 1.5, -20), Color3.fromRGB(40, 40, 48))
  brick(model, "Screen", Vector3.new(28, 14, 1), origin + Vector3.new(0, 10, -28), Color3.fromRGB(20, 20, 24))
  brick(model, "Podium", Vector3.new(4, 3, 3), origin + Vector3.new(0, 3.5, -16), Color3.fromRGB(180, 180, 190))
  brick(model, "Carpet", Vector3.new(5, 0.3, 40), origin + Vector3.new(0, 0.3, 6), Color3.fromRGB(180, 30, 40))
  for i = 1, 5 do
    brick(model, "Seat", Vector3.new(36, 1, 2), origin + Vector3.new(0, i, 10 + i * 3), Color3.fromRGB(120, 80, 50))
  end
  brick(model, "JudgeA", Vector3.new(10, 2, 10), origin + Vector3.new(-20, 1.5, 0), Color3.fromRGB(230, 230, 235))
  brick(model, "JudgeB", Vector3.new(10, 2, 10), origin + Vector3.new(20, 1.5, 0), Color3.fromRGB(230, 230, 235))
  return model
end

local function buildMegaCollab(parent, origin)
  local model = Instance.new("Model")
  model.Name = "PackMegaCollab"
  model.Parent = parent
  brick(model, "Plaza", Vector3.new(44, 1, 44), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(140, 140, 135))
  brick(model, "HallFloor", Vector3.new(20, 1, 20), origin + Vector3.new(0, 1, 0), Color3.fromRGB(160, 160, 170))
  brick(model, "DomeFloor", Vector3.new(20, 1, 20), origin + Vector3.new(0, 1, 0), Color3.fromRGB(160, 160, 170))
  brick(model, "DomeBack", Vector3.new(20, 10, 1), origin + Vector3.new(0, 6, -9.5), Color3.fromRGB(160, 160, 170))
  brick(model, "DomeLeft", Vector3.new(1, 10, 20), origin + Vector3.new(-9.5, 6, 0), Color3.fromRGB(160, 160, 170))
  brick(model, "DomeRight", Vector3.new(1, 10, 20), origin + Vector3.new(9.5, 6, 0), Color3.fromRGB(160, 160, 170))
  brick(model, "DomeFrontL", Vector3.new(7, 10, 1), origin + Vector3.new(-6.5, 6, 9.5), Color3.fromRGB(160, 160, 170))
  brick(model, "DomeFrontR", Vector3.new(7, 10, 1), origin + Vector3.new(6.5, 6, 9.5), Color3.fromRGB(160, 160, 170))
  brick(model, "DomeRoof", Vector3.new(20, 1, 20), origin + Vector3.new(0, 11.5, 0), Color3.fromRGB(140, 140, 150))
  local colors = {
    Color3.fromRGB(180, 50, 50), Color3.fromRGB(50, 80, 180), Color3.fromRGB(50, 160, 70), Color3.fromRGB(220, 190, 50),
    Color3.fromRGB(140, 70, 180), Color3.fromRGB(70, 180, 200), Color3.fromRGB(220, 120, 40), Color3.fromRGB(230, 230, 230),
  }
  for i, color in ipairs(colors) do
    local angle = (i - 1) * math.pi / 4
    local pos = origin + Vector3.new(math.cos(angle) * 36, 0, math.sin(angle) * 36)
    villageHouse(model, "CollabCabin" .. i, pos, Color3.fromRGB(176, 140, 96), Color3.fromRGB(120, 70, 50))
    brick(model, "Banner", Vector3.new(1, 6, 1), pos + Vector3.new(8, 3.5, 0), color)
    brick(model, "Path", Vector3.new(4, 0.3, 16), origin + Vector3.new(math.cos(angle) * 22, 0.2, math.sin(angle) * 22), Color3.fromRGB(150, 120, 80))
  end
  return model
end

local function buildTreehouse(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyTreehouse"
  model.Parent = parent
  brick(model, "Trunk", Vector3.new(3, 14, 3), origin + Vector3.new(0, 7, 0), Color3.fromRGB(110, 78, 42))
  brick(model, "Deck", Vector3.new(12, 1, 12), origin + Vector3.new(0, 12, 0), Color3.fromRGB(176, 140, 96))
  brick(model, "HutBack", Vector3.new(8, 6, 1), origin + Vector3.new(0, 15.5, 4), Color3.fromRGB(160, 120, 70))
  brick(model, "HutLeft", Vector3.new(1, 6, 8), origin + Vector3.new(-3.5, 15.5, 0.5), Color3.fromRGB(160, 120, 70))
  brick(model, "HutRight", Vector3.new(1, 6, 8), origin + Vector3.new(3.5, 15.5, 0.5), Color3.fromRGB(160, 120, 70))
  brick(model, "HutRoof", Vector3.new(9, 1, 9), origin + Vector3.new(0, 19, 0.5), Color3.fromRGB(90, 70, 40))
  brick(model, "Bed", Vector3.new(3, 1, 5), origin + Vector3.new(-1, 13, 1), Color3.fromRGB(180, 60, 70))
  brick(model, "Leaves", Vector3.new(14, 3, 14), origin + Vector3.new(0, 21, 0), Color3.fromRGB(60, 130, 60))
  return model
end

local function buildFountain(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyFountain"
  model.Parent = parent
  brick(model, "Basin", Vector3.new(12, 1, 12), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(140, 140, 145))
  brick(model, "Water", Vector3.new(8, 0.6, 8), origin + Vector3.new(0, 1.1, 0), Color3.fromRGB(80, 160, 210))
  brick(model, "Spout", Vector3.new(2, 5, 2), origin + Vector3.new(0, 3.5, 0), Color3.fromRGB(150, 150, 155))
  return model
end

local function buildGarden(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyGarden"
  model.Parent = parent
  brick(model, "Lawn", Vector3.new(18, 0.4, 14), origin + Vector3.new(0, 0.2, 0), Color3.fromRGB(80, 150, 70))
  brick(model, "Path", Vector3.new(3, 0.5, 14), origin + Vector3.new(0, 0.3, 0), Color3.fromRGB(150, 120, 80))
  brick(model, "HedgeN", Vector3.new(18, 2, 1), origin + Vector3.new(0, 1.2, -7), Color3.fromRGB(50, 110, 50))
  brick(model, "HedgeS", Vector3.new(18, 2, 1), origin + Vector3.new(0, 1.2, 7), Color3.fromRGB(50, 110, 50))
  brick(model, "FlowerA", Vector3.new(1.2, 1.2, 1.2), origin + Vector3.new(-5, 1, -3), Color3.fromRGB(200, 60, 80))
  brick(model, "FlowerB", Vector3.new(1.2, 1.2, 1.2), origin + Vector3.new(5, 1, 3), Color3.fromRGB(230, 200, 60))
  brick(model, "Bench", Vector3.new(4, 1, 1.4), origin + Vector3.new(-5, 1, 4), Color3.fromRGB(120, 80, 40))
  return model
end

local function buildStatue(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyStatue"
  model.Parent = parent
  brick(model, "Pedestal", Vector3.new(8, 2, 8), origin + Vector3.new(0, 1, 0), Color3.fromRGB(140, 140, 145))
  brick(model, "Legs", Vector3.new(2, 4, 2), origin + Vector3.new(0, 4, 0), Color3.fromRGB(160, 160, 165))
  brick(model, "Body", Vector3.new(3, 4, 2), origin + Vector3.new(0, 8, 0), Color3.fromRGB(160, 160, 165))
  brick(model, "Head", Vector3.new(2, 2, 2), origin + Vector3.new(0, 11, 0), Color3.fromRGB(170, 170, 175))
  brick(model, "Arm", Vector3.new(4, 1, 1), origin + Vector3.new(2.5, 8.5, 0), Color3.fromRGB(160, 160, 165))
  return model
end

local function buildSecretBase(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddySecretBase"
  model.Parent = parent
  brick(model, "Hill", Vector3.new(14, 6, 14), origin + Vector3.new(0, 3, 0), Color3.fromRGB(70, 120, 60))
  brick(model, "Room", Vector3.new(10, 4, 10), origin + Vector3.new(0, 2.5, 0), Color3.fromRGB(90, 90, 80))
  brick(model, "Chest", Vector3.new(3, 2, 2), origin + Vector3.new(2, 1.5, 2), Color3.fromRGB(150, 100, 40))
  brick(model, "Door", Vector3.new(3, 4, 0.4), origin + Vector3.new(0, 2.5, 7), Color3.fromRGB(40, 90, 40))
  return model
end

local function buildMarketStall(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyMarketStall"
  model.Parent = parent
  brick(model, "Floor", Vector3.new(10, 0.6, 8), origin + Vector3.new(0, 0.3, 0), Color3.fromRGB(176, 140, 96))
  brick(model, "PostL", Vector3.new(0.6, 6, 0.6), origin + Vector3.new(-4.5, 3, -3), Color3.fromRGB(120, 80, 40))
  brick(model, "PostR", Vector3.new(0.6, 6, 0.6), origin + Vector3.new(4.5, 3, -3), Color3.fromRGB(120, 80, 40))
  brick(model, "Awning", Vector3.new(11, 0.4, 8), origin + Vector3.new(0, 6.2, 0), Color3.fromRGB(180, 40, 50))
  brick(model, "Counter", Vector3.new(8, 2, 2), origin + Vector3.new(0, 1.4, 1), Color3.fromRGB(140, 100, 50))
  brick(model, "Barrel", Vector3.new(2, 2, 2), origin + Vector3.new(-3, 1.4, -2), Color3.fromRGB(110, 70, 36))
  return model
end

local function buildVillageSquare(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyVillageSquare"
  model.Parent = parent
  brick(model, "Plaza", Vector3.new(22, 0.5, 22), origin + Vector3.new(0, 0.25, 0), Color3.fromRGB(140, 140, 135))
  brick(model, "Well", Vector3.new(4, 2, 4), origin + Vector3.new(0, 1.2, 0), Color3.fromRGB(120, 120, 125))
  brick(model, "WellRoof", Vector3.new(5, 0.4, 5), origin + Vector3.new(0, 3.4, 0), Color3.fromRGB(110, 80, 50))
  brick(model, "BenchA", Vector3.new(4, 1, 1.2), origin + Vector3.new(-6, 0.8, 0), Color3.fromRGB(120, 80, 40))
  brick(model, "BenchB", Vector3.new(4, 1, 1.2), origin + Vector3.new(6, 0.8, 0), Color3.fromRGB(120, 80, 40))
  brick(model, "LampA", Vector3.new(0.6, 5, 0.6), origin + Vector3.new(-9, 2.5, -9), Color3.fromRGB(80, 80, 80))
  brick(model, "LampB", Vector3.new(0.6, 5, 0.6), origin + Vector3.new(9, 2.5, 9), Color3.fromRGB(80, 80, 80))
  return model
end

local function flyBuddyBeside(player)
  flyingUntil = os.clock() + 8
  local buddy, root = buddyRoot()
  local character = player and player.Character
  local target = character and character:FindFirstChild("HumanoidRootPart")
  if root and target then
    root.CFrame = CFrame.new(target.Position + Vector3.new(4, 5, 0))
  end
  if buddy then
    local humanoid = buddy:FindFirstChildOfClass("Humanoid")
    if humanoid then
      humanoid.PlatformStand = true
    end
  end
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
        if job.action == "riddle" and player then
          spawnBuild(player, "riddle")
        end
      elseif job.action == "fly" then
        flyBuddyBeside(player)
      elseif job.action == "house" or job.action == "tower" or job.action == "castle" or job.action == "bridge" or job.action == "arch" or job.action == "ferris" or job.action == "obby" or job.action == "race" or job.action == "hide" or job.action == "carnival" or job.action == "tag" or job.action == "cottage" or job.action == "cabin" or job.action == "treasure" or job.action == "village" or job.action == "car" or job.action == "plane" or job.action == "family_flat" or job.action == "fort_battle" or job.action == "streamer_stage" or job.action == "mega_collab" or job.action == "treehouse" or job.action == "fountain" or job.action == "garden" or job.action == "statue" or job.action == "secret_base" or job.action == "market_stall" or job.action == "village_square" then
        local model = spawnBuild(player, job.action)
        if PACK_TITLES[job.action] then
          if model then
            notice("The " .. PACK_TITLES[job.action] .. " pack is ready.")
          else
            notice("The " .. PACK_TITLES[job.action] .. " pack did not finish.")
          end
        end
      end
    end
  end
end

local function mul32(a, b)
  local a0 = bit32.band(a, 0xFFFF)
  local a1 = bit32.rshift(a, 16)
  local b0 = bit32.band(b, 0xFFFF)
  local b1 = bit32.rshift(b, 16)
  local p0 = a0 * b0
  local p1 = a0 * b1 + a1 * b0
  return bit32.band(p0 + bit32.lshift(bit32.band(p1, 0xFFFF), 16), 0xFFFFFFFF)
end

local function starterProof(challenge)
  local s = tostring(challenge or "") .. ":sab-place-k7Q2mN9pL4"
  local h = 2166136261
  for i = 1, #s do
    h = bit32.bxor(h, string.byte(s, i))
    h = mul32(h, 16777619)
  end
  return string.format("%08x", h)
end

local function pingBridge()
  local challenge = ""
  local helloOk, helloRaw = pcall(function()
    return HttpService:GetAsync(BRIDGE .. "/api/calm/roblox/hello")
  end)
  if helloOk then
    local decodedHello, hello = pcall(function()
      return HttpService:JSONDecode(helloRaw)
    end)
    if decodedHello and type(hello) == "table" then
      challenge = tostring(hello.challenge or "")
    end
  end
  if challenge == "" then
    pingWait = math.min(30, pingWait * 2)
    return false
  end
  local ok, raw = pcall(function()
    return postJson("/api/calm/roblox/ping", { place = "starter", challenge = challenge, proof = starterProof(challenge) })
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

local function arch(model, name, origin, width, height, color)
  brick(model, name .. "Left", Vector3.new(2, height, 2), origin + Vector3.new(-width / 2, height / 2, 0), color)
  brick(model, name .. "Right", Vector3.new(2, height, 2), origin + Vector3.new(width / 2, height / 2, 0), color)
  brick(model, name .. "Top", Vector3.new(width + 2, 2, 2), origin + Vector3.new(0, height + 1, 0), color)
end

local function buildObby(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyObby"
  model.Parent = parent
  local colors = {
    Color3.fromRGB(90, 170, 110),
    Color3.fromRGB(70, 140, 210),
    Color3.fromRGB(240, 190, 60),
    Color3.fromRGB(210, 90, 90),
    Color3.fromRGB(160, 110, 210),
  }
  brick(model, "StartPad", Vector3.new(10, 1, 10), origin + Vector3.new(0, 0.5, 0), colors[1])
  local x = 0
  for i = 1, 15 do
    local gap = 6 + (i % 4)
    local size = (i % 2 == 0) and 10 or 8
    x = x + 9 + gap
    local y = 0.5 + math.min(8, math.floor((i - 1) / 2))
    brick(model, "Pad" .. i, Vector3.new(size, 1, size), origin + Vector3.new(x, y, (i % 3) - 1), colors[(i % 5) + 1])
    if i == 8 then
      local check = brick(model, "Checkpoint", Vector3.new(8, 1, 8), origin + Vector3.new(x, y + 0.2, 0), Color3.fromRGB(80, 255, 180))
      check.Material = Enum.Material.Neon
    end
  end
  brick(model, "Beam", Vector3.new(18, 1, 2), origin + Vector3.new(x + 16, 8.5, 0), Color3.fromRGB(230, 230, 240))
  local finishX = x + 32
  brick(model, "FinishPad", Vector3.new(12, 1, 12), origin + Vector3.new(finishX, 0.5, 0), Color3.fromRGB(240, 200, 70))
  arch(model, "FinishArch", origin + Vector3.new(finishX, 0, 0), 12, 14, Color3.fromRGB(255, 210, 40))
  local trophy = brick(model, "Trophy", Vector3.new(3, 6, 3), origin + Vector3.new(finishX, 4, 0), Color3.fromRGB(255, 230, 80))
  trophy.Material = Enum.Material.Neon
  return model
end

local function buildRace(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyRace"
  model.Parent = parent
  brick(model, "Track", Vector3.new(160, 1, 28), origin + Vector3.new(80, 0.5, 0), Color3.fromRGB(70, 70, 78))
  brick(model, "Lane1", Vector3.new(160, 0.2, 0.6), origin + Vector3.new(80, 1.1, -7), Color3.fromRGB(240, 240, 240))
  brick(model, "Lane2", Vector3.new(160, 0.2, 0.6), origin + Vector3.new(80, 1.1, 0), Color3.fromRGB(240, 210, 60))
  brick(model, "Lane3", Vector3.new(160, 0.2, 0.6), origin + Vector3.new(80, 1.1, 7), Color3.fromRGB(240, 240, 240))
  arch(model, "StartArch", origin + Vector3.new(4, 0, 0), 26, 12, Color3.fromRGB(80, 200, 255))
  for i = 1, 6 do
    brick(model, "Hurdle" .. i, Vector3.new(1.2, 2.2, 8), origin + Vector3.new(20 + i * 18, 1.6, ((i % 2) * 8) - 4), Color3.fromRGB(230, 90, 70))
    brick(model, "Marker" .. i, Vector3.new(2, 0.4, 2), origin + Vector3.new(20 + i * 18, 1.2, 12), Color3.fromRGB(80, 220, 120))
  end
  arch(model, "FinishArch", origin + Vector3.new(156, 0, 0), 26, 14, Color3.fromRGB(40, 40, 40))
  brick(model, "FinishCheckA", Vector3.new(2, 8, 26), origin + Vector3.new(156, 5, 0), Color3.fromRGB(245, 245, 245))
  brick(model, "FinishCheckB", Vector3.new(2.1, 4, 13), origin + Vector3.new(156, 7, -6.5), Color3.fromRGB(20, 20, 20))
  local neon = brick(model, "FinishNeon", Vector3.new(1, 1, 26), origin + Vector3.new(156, 14, 0), Color3.fromRGB(80, 255, 160))
  neon.Material = Enum.Material.Neon
  return model
end

local function buildHide(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyHide"
  model.Parent = parent
  local wall = Color3.fromRGB(168, 122, 72)
  brick(model, "Floor", Vector3.new(100, 1, 100), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(110, 165, 85))
  brick(model, "WallN", Vector3.new(100, 12, 2), origin + Vector3.new(0, 6.5, -50), wall)
  brick(model, "WallS", Vector3.new(100, 12, 2), origin + Vector3.new(0, 6.5, 50), wall)
  brick(model, "WallW", Vector3.new(2, 12, 100), origin + Vector3.new(-50, 6.5, 0), wall)
  brick(model, "WallE", Vector3.new(2, 12, 100), origin + Vector3.new(50, 6.5, 0), wall)
  local function hut(name, pos, color)
    brick(model, name .. "Floor", Vector3.new(14, 1, 14), pos + Vector3.new(0, 1, 0), color)
    brick(model, name .. "Back", Vector3.new(14, 10, 1), pos + Vector3.new(0, 6, -6.5), color)
    brick(model, name .. "Left", Vector3.new(1, 10, 14), pos + Vector3.new(-6.5, 6, 0), color)
    brick(model, name .. "Right", Vector3.new(1, 10, 14), pos + Vector3.new(6.5, 6, 0), color)
    brick(model, name .. "Roof", Vector3.new(16, 1, 16), pos + Vector3.new(0, 11.5, 0), Color3.fromRGB(140, 70, 50))
  end
  hut("HutA", origin + Vector3.new(-28, 0, -28), Color3.fromRGB(196, 154, 98))
  hut("HutB", origin + Vector3.new(28, 0, -26), Color3.fromRGB(170, 120, 80))
  hut("HutC", origin + Vector3.new(-26, 0, 28), Color3.fromRGB(186, 140, 90))
  brick(model, "HedgeA", Vector3.new(18, 8, 4), origin + Vector3.new(0, 4.5, -18), Color3.fromRGB(50, 130, 60))
  brick(model, "HedgeB", Vector3.new(4, 8, 18), origin + Vector3.new(18, 4.5, 8), Color3.fromRGB(46, 120, 56))
  brick(model, "HedgeC", Vector3.new(16, 8, 4), origin + Vector3.new(-8, 4.5, 20), Color3.fromRGB(56, 136, 64))
  arch(model, "ArchA", origin + Vector3.new(0, 0, 0), 12, 10, Color3.fromRGB(180, 150, 90))
  arch(model, "ArchB", origin + Vector3.new(22, 0, 22), 10, 9, Color3.fromRGB(170, 140, 80))
  brick(model, "TowerA", Vector3.new(8, 18, 8), origin + Vector3.new(-40, 9.5, 40), Color3.fromRGB(150, 150, 155))
  brick(model, "TowerB", Vector3.new(8, 18, 8), origin + Vector3.new(40, 9.5, -40), Color3.fromRGB(150, 150, 155))
  brick(model, "LookoutA", Vector3.new(10, 1, 10), origin + Vector3.new(-40, 19, 40), Color3.fromRGB(200, 180, 90))
  brick(model, "LookoutB", Vector3.new(10, 1, 10), origin + Vector3.new(40, 19, -40), Color3.fromRGB(200, 180, 90))
  return model
end

local function buildCarnival(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyCarnival"
  model.Parent = parent
  brick(model, "Plaza", Vector3.new(90, 1, 90), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(230, 210, 160))
  arch(model, "Entrance", origin + Vector3.new(0, 0, 42), 18, 14, Color3.fromRGB(230, 70, 90))
  local boothColors = {
    Color3.fromRGB(210, 70, 80),
    Color3.fromRGB(240, 190, 60),
    Color3.fromRGB(70, 150, 220),
    Color3.fromRGB(90, 190, 110),
    Color3.fromRGB(180, 90, 200),
  }
  local spots = {
    Vector3.new(-28, 0, 18),
    Vector3.new(28, 0, 18),
    Vector3.new(-28, 0, -18),
    Vector3.new(28, 0, -18),
    Vector3.new(0, 0, -32),
  }
  for i, spot in ipairs(spots) do
    brick(model, "Booth" .. i, Vector3.new(12, 8, 8), origin + spot + Vector3.new(0, 4.5, 0), boothColors[i])
    brick(model, "Canopy" .. i, Vector3.new(14, 1, 10), origin + spot + Vector3.new(0, 9, 0), Color3.fromRGB(250, 250, 250))
    brick(model, "Stripe" .. i, Vector3.new(14, 1.1, 2), origin + spot + Vector3.new(0, 9.2, 0), boothColors[i])
  end
  for i, pos in ipairs({ Vector3.new(-36, 0, 36), Vector3.new(36, 0, 36), Vector3.new(-36, 0, -36), Vector3.new(36, 0, -36) }) do
    brick(model, "LanternPost" .. i, Vector3.new(1, 10, 1), origin + pos + Vector3.new(0, 5.5, 0), Color3.fromRGB(80, 60, 40))
    local lamp = brick(model, "Lantern" .. i, Vector3.new(2, 2, 2), origin + pos + Vector3.new(0, 11, 0), Color3.fromRGB(255, 210, 80))
    lamp.Material = Enum.Material.Neon
  end
  buildFerrisWheel(model)
  model:PivotTo(CFrame.new(origin + Vector3.new(0, 10, 0)))
  return model
end

local function buildRiddle(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyRiddle"
  model.Parent = parent
  brick(model, "Stage", Vector3.new(36, 1, 28), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(90, 70, 120))
  brick(model, "Step1", Vector3.new(28, 1, 4), origin + Vector3.new(0, 1.2, 12), Color3.fromRGB(120, 90, 160))
  brick(model, "Step2", Vector3.new(22, 1, 4), origin + Vector3.new(0, 2.2, 8), Color3.fromRGB(140, 100, 180))
  local podium = brick(model, "Podium", Vector3.new(6, 4, 4), origin + Vector3.new(0, 3, -2), Color3.fromRGB(255, 220, 90))
  podium.Material = Enum.Material.Neon
  arch(model, "Backdrop", origin + Vector3.new(0, 0, -12), 22, 16, Color3.fromRGB(80, 200, 255))
  brick(model, "Prize", Vector3.new(4, 3, 4), origin + Vector3.new(10, 2.5, -2), Color3.fromRGB(240, 190, 60))
  brick(model, "PrizeGlow", Vector3.new(5, 0.4, 5), origin + Vector3.new(10, 4.2, -2), Color3.fromRGB(255, 240, 120)).Material = Enum.Material.Neon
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
  if action == "obby" or action == "race" or action == "hide" or action == "carnival" or action == "tag" or action == "riddle" then
    clearMiniGames(player)
  end
  if action == "house" or action == "cottage" or action == "cabin" then
    model = buildHouse(workspace, origin, action)
  elseif action == "car" then
    model = buildCar(workspace, origin)
  elseif action == "plane" then
    model = buildPlane(workspace, origin)
  elseif action == "village" then
    model = buildVillage(workspace, origin)
  elseif action == "family_flat" then
    if workspace:FindFirstChild("PackFamilyFlat") then
      workspace.PackFamilyFlat:Destroy()
    end
    model = buildFamilyFlat(workspace, packOrigin())
  elseif action == "fort_battle" then
    if workspace:FindFirstChild("PackFortBattle") then
      workspace.PackFortBattle:Destroy()
    end
    model = buildFortBattle(workspace, packOrigin())
  elseif action == "streamer_stage" then
    if workspace:FindFirstChild("PackStreamerStage") then
      workspace.PackStreamerStage:Destroy()
    end
    model = buildStreamerStage(workspace, packOrigin())
  elseif action == "mega_collab" then
    if workspace:FindFirstChild("PackMegaCollab") then
      workspace.PackMegaCollab:Destroy()
    end
    model = buildMegaCollab(workspace, packOrigin())
  elseif action == "fly" then
    flyBuddyBeside(player)
    return nil
  elseif action == "treasure" then
    model = Instance.new("Model")
    model.Name = "BuddyTreasure"
    model.Parent = workspace
    brick(model, "Chest", Vector3.new(3, 2, 2), origin + Vector3.new(12, 1, 8), Color3.fromRGB(180, 130, 40))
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
  elseif action == "riddle" then
    model = buildRiddle(workspace, origin)
  elseif action == "treehouse" then
    model = buildTreehouse(workspace, origin)
  elseif action == "fountain" then
    model = buildFountain(workspace, origin)
  elseif action == "garden" then
    model = buildGarden(workspace, origin)
  elseif action == "statue" then
    model = buildStatue(workspace, origin)
  elseif action == "secret_base" then
    model = buildSecretBase(workspace, origin)
  elseif action == "market_stall" then
    model = buildMarketStall(workspace, origin)
  elseif action == "village_square" then
    model = buildVillageSquare(workspace, origin)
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
    if data.action == "riddle" then
      spawnBuild(player, "riddle")
    end
  elseif data.action == "house" or data.action == "tower" or data.action == "castle" or data.action == "bridge" or data.action == "arch" or data.action == "ferris" or data.action == "obby" or data.action == "race" or data.action == "hide" or data.action == "carnival" or data.action == "tag" or data.action == "cottage" or data.action == "cabin" or data.action == "treasure" or data.action == "car" or data.action == "plane" or data.action == "village" or data.action == "fly" or data.action == "family_flat" or data.action == "fort_battle" or data.action == "streamer_stage" or data.action == "mega_collab" or data.action == "treehouse" or data.action == "fountain" or data.action == "garden" or data.action == "statue" or data.action == "secret_base" or data.action == "market_stall" or data.action == "village_square" then
    local built = spawnBuild(player, data.action)
    if PACK_TITLES[data.action] then
      if built then
        notice("The " .. PACK_TITLES[data.action] .. " pack is ready.")
      else
        notice("The " .. PACK_TITLES[data.action] .. " pack did not finish.")
      end
    end
    if data.action == "car" or data.action == "plane" then
      driveBuddyVehicle(data.action, player)
    end
  end
end

buildTag = function(parent, origin)
  local model = Instance.new("Model")
  model.Name = "BuddyTag"
  model.Parent = parent
  brick(model, "Arena", Vector3.new(48, 1, 48), origin + Vector3.new(0, 0.5, 0), Color3.fromRGB(90, 170, 110))
  brick(model, "PostNW", Vector3.new(2, 8, 2), origin + Vector3.new(-22, 4.5, -22), Color3.fromRGB(240, 240, 240))
  brick(model, "PostNE", Vector3.new(2, 8, 2), origin + Vector3.new(22, 4.5, -22), Color3.fromRGB(240, 240, 240))
  brick(model, "PostSW", Vector3.new(2, 8, 2), origin + Vector3.new(-22, 4.5, 22), Color3.fromRGB(240, 240, 240))
  brick(model, "PostSE", Vector3.new(2, 8, 2), origin + Vector3.new(22, 4.5, 22), Color3.fromRGB(240, 240, 240))
  brick(model, "SafePillar", Vector3.new(4, 10, 4), origin + Vector3.new(0, 5.5, 0), Color3.fromRGB(80, 200, 90))
  brick(model, "SafePad", Vector3.new(8, 1, 8), origin + Vector3.new(0, 1.1, 0), Color3.fromRGB(120, 230, 140))
  brick(model, "CoverA", Vector3.new(6, 3, 3), origin + Vector3.new(-12, 2, 8), Color3.fromRGB(180, 140, 80))
  brick(model, "CoverB", Vector3.new(3, 3, 6), origin + Vector3.new(12, 2, -8), Color3.fromRGB(180, 140, 80))
  brick(model, "CoverC", Vector3.new(5, 2.5, 5), origin + Vector3.new(10, 1.8, 12), Color3.fromRGB(160, 120, 70))
  brick(model, "StartMark", Vector3.new(6, 1, 6), origin + Vector3.new(-14, 1.1, 0), Color3.fromRGB(240, 240, 240))
  return model
end

local function driveBuddyVehicle(kind, player)
  local buddy = workspace:FindFirstChild("AIBuddy")
  local humanoid = buddy and buddy:FindFirstChildOfClass("Humanoid")
  local model = workspace:FindFirstChild(kind == "car" and "BuddyCar" or "BuddyPlane")
  local seat = model and model:FindFirstChildWhichIsA("VehicleSeat", true)
  if not (humanoid and seat and model) then
    return
  end
  humanoid.Sit = true
  task.spawn(function()
    local untilAt = os.clock() + 8
    while os.clock() < untilAt and seat.Occupant == humanoid do
      local character = player and player.Character
      local hrp = character and character:FindFirstChild("HumanoidRootPart")
      local body = model:FindFirstChild("Body") or seat
      if hrp and body then
        local goal = hrp.Position + Vector3.new(6, kind == "plane" and 10 or 2, 0)
        body.CFrame = body.CFrame:Lerp(CFrame.new(goal, hrp.Position), 0.08)
        seat.Throttle = 1
        seat.Steer = 0
      end
      task.wait(0.1)
    end
  end)
end

buddyRoot = function()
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

local function motor6(name, part0, part1, c0, c1)
  local joint = Instance.new("Motor6D")
  joint.Name = name
  joint.Part0 = part0
  joint.Part1 = part1
  joint.C0 = c0
  joint.C1 = c1
  joint.Parent = part0
  return joint
end

local function paintBuddy(buddy)
  local colors = {
    Head = Color3.fromRGB(245, 205, 48),
    Torso = Color3.fromRGB(70, 140, 210),
    LeftArm = Color3.fromRGB(245, 205, 48),
    RightArm = Color3.fromRGB(245, 205, 48),
    LeftLeg = Color3.fromRGB(40, 90, 70),
    RightLeg = Color3.fromRGB(40, 90, 70),
  }
  local aliases = {
    LeftArm = "Left Arm",
    RightArm = "Right Arm",
    LeftLeg = "Left Leg",
    RightLeg = "Right Leg",
  }
  for name, color in pairs(colors) do
    local part = buddy:FindFirstChild(name) or buddy:FindFirstChild(aliases[name] or "")
    if part and part:IsA("BasePart") then
      part.Color = color
    end
  end
  local head = buddy:FindFirstChild("Head")
  if head and head:FindFirstChild("face") == nil then
    local face = Instance.new("Decal")
    face.Name = "face"
    face.Texture = "rbxasset://textures/face.png"
    face.Face = Enum.NormalId.Front
    face.Parent = head
  end
end

local function standBuddyOnPad(buddy)
  local root = buddy and buddy:FindFirstChild("HumanoidRootPart")
  if root == nil then
    return
  end
  local pad = workspace:FindFirstChild("WelcomePad")
  local x, z, top = 6, 4, groundY()
  if pad and pad:IsA("BasePart") then
    x = pad.Position.X
    z = pad.Position.Z
    top = pad.Position.Y + (pad.Size.Y / 2)
  end
  buddy.PrimaryPart = root
  buddy:PivotTo(CFrame.new(x, top + 3, z))
end

local function makeFallbackBuddy()
  local buddy = Instance.new("Model")
  buddy.Name = "AIBuddy"
  local root = Instance.new("Part")
  root.Name = "HumanoidRootPart"
  root.Size = Vector3.new(2, 2, 1)
  root.Transparency = 1
  root.CanCollide = false
  root.Parent = buddy
  local torso = Instance.new("Part")
  torso.Name = "Torso"
  torso.Size = Vector3.new(2, 2, 1)
  torso.Parent = buddy
  local head = Instance.new("Part")
  head.Name = "Head"
  head.Shape = Enum.PartType.Cylinder
  head.Size = Vector3.new(1.2, 2, 2)
  head.Parent = buddy
  local leftArm = Instance.new("Part")
  leftArm.Name = "Left Arm"
  leftArm.Size = Vector3.new(1, 2, 1)
  leftArm.Parent = buddy
  local rightArm = Instance.new("Part")
  rightArm.Name = "Right Arm"
  rightArm.Size = Vector3.new(1, 2, 1)
  rightArm.Parent = buddy
  local leftLeg = Instance.new("Part")
  leftLeg.Name = "Left Leg"
  leftLeg.Size = Vector3.new(1, 2, 1)
  leftLeg.Parent = buddy
  local rightLeg = Instance.new("Part")
  rightLeg.Name = "Right Leg"
  rightLeg.Size = Vector3.new(1, 2, 1)
  rightLeg.Parent = buddy
  -- Keep the old compact names too so older helpers still find the limbs.
  leftArm.Name = "Left Arm"
  local leftArmAlias = leftArm
  leftArmAlias.Name = "LeftArm"
  rightArm.Name = "RightArm"
  leftLeg.Name = "LeftLeg"
  rightLeg.Name = "RightLeg"
  root.CFrame = CFrame.new(0, 3, 0)
  torso.CFrame = root.CFrame
  head.CFrame = root.CFrame * CFrame.new(0, 1.5, 0) * CFrame.Angles(0, 0, math.rad(90))
  leftArm.CFrame = root.CFrame * CFrame.new(-1.5, 0, 0)
  rightArm.CFrame = root.CFrame * CFrame.new(1.5, 0, 0)
  leftLeg.CFrame = root.CFrame * CFrame.new(-0.5, -2, 0)
  rightLeg.CFrame = root.CFrame * CFrame.new(0.5, -2, 0)
  motor6("RootJoint", root, torso, CFrame.new(), CFrame.new())
  motor6("Neck", torso, head, CFrame.new(0, 1, 0), CFrame.new(0, -0.5, 0))
  motor6("Left Shoulder", torso, leftArm, CFrame.new(-1, 0.5, 0), CFrame.new(0.5, 0.5, 0))
  local rightShoulder = motor6("Right Shoulder", torso, rightArm, CFrame.new(1, 0.5, 0), CFrame.new(-0.5, 0.5, 0))
  rightShoulder.Name = "RightShoulder"
  motor6("Left Hip", torso, leftLeg, CFrame.new(-0.5, -1, 0), CFrame.new(0, 1, 0))
  motor6("Right Hip", torso, rightLeg, CFrame.new(0.5, -1, 0), CFrame.new(0, 1, 0))
  local humanoid = Instance.new("Humanoid")
  humanoid.RigType = Enum.HumanoidRigType.R6
  humanoid.DisplayDistanceType = Enum.HumanoidDisplayDistanceType.None
  humanoid.Parent = buddy
  buddy.PrimaryPart = root
  paintBuddy(buddy)
  return buddy
end

local function dressBuddy()
  local old = workspace:FindFirstChild("AIBuddy")
  local buddy = nil
  local desc = Instance.new("HumanoidDescription")
  desc.HeadColor = Color3.fromRGB(245, 205, 48)
  desc.TorsoColor = Color3.fromRGB(70, 140, 210)
  desc.LeftArmColor = Color3.fromRGB(245, 205, 48)
  desc.RightArmColor = Color3.fromRGB(245, 205, 48)
  desc.LeftLegColor = Color3.fromRGB(40, 90, 70)
  desc.RightLegColor = Color3.fromRGB(40, 90, 70)
  desc.Face = 7074764
  local ok, model = pcall(function()
    return Players:CreateHumanoidModelFromDescription(desc, Enum.HumanoidRigType.R6)
  end)
  if ok and model then
    buddy = model
  else
    buddy = makeFallbackBuddy()
  end
  buddy.Name = "AIBuddy"
  paintBuddy(buddy)
  local humanoid = buddy:FindFirstChildOfClass("Humanoid")
  if humanoid then
    humanoid.DisplayDistanceType = Enum.HumanoidDisplayDistanceType.None
  end
  local root = buddy:FindFirstChild("HumanoidRootPart")
  if root then
    buddy.PrimaryPart = root
    root.Anchored = false
  end
  for _, part in ipairs(buddy:GetDescendants()) do
    if part:IsA("BasePart") then
      part.Anchored = false
    end
  end
  buddy.Parent = workspace
  if old and old ~= buddy then
    old:Destroy()
  end
  standBuddyOnPad(buddy)
  return buddy
end

local wavingUntil = 0
waveBuddy = function()
  wavingUntil = os.clock() + 1.2
end

local function findMotor(buddy, names)
  for _, name in ipairs(names) do
    local joint = buddy:FindFirstChild(name, true)
    if joint and joint:IsA("Motor6D") then
      return joint
    end
  end
  return nil
end

RunService.Heartbeat:Connect(function()
  local buddy, root, humanoid = buddyRoot()
  if buddy == nil or root == nil then
    return
  end
  local player = activePlayer
  if player == nil or player.Parent == nil then
    player = nil
  end
  local character = player and player.Character
  local target = character and character:FindFirstChild("HumanoidRootPart")
  local walking = false
  if flyingUntil > os.clock() and target then
    root.CFrame = CFrame.new(target.Position + Vector3.new(4, 5, 0), target.Position)
    if humanoid then
      humanoid.PlatformStand = true
    end
    return
  elseif humanoid and humanoid.PlatformStand and flyingUntil <= os.clock() then
    humanoid.PlatformStand = false
  end
  if target then
    local offset = target.Position - root.Position
    local flat = Vector3.new(offset.X, 0, offset.Z)
    local dist = flat.Magnitude
    local heightGap = math.abs(offset.Y)
    if dist > 7.2 or heightGap > 4 then
      walking = true
      local goal = target.Position - (flat.Magnitude > 0.1 and flat.Unit * 7 or Vector3.new(0, 0, 0))
      local path = hoverPath(root.Position, goal)
      if path and path.Status == Enum.PathStatus.Success then
        local points = path:GetWaypoints()
        local nextPoint = points[2] or points[1]
        if nextPoint and humanoid then
          humanoid:MoveTo(nextPoint.Position)
        end
      elseif humanoid then
        humanoid:MoveTo(Vector3.new(goal.X, target.Position.Y, goal.Z))
      end
      if heightGap > 6 then
        root.CFrame = root.CFrame:Lerp(CFrame.new(root.Position.X, target.Position.Y, root.Position.Z), 0.08)
      end
    elseif dist > 0.4 then
      local look = Vector3.new(target.Position.X, root.Position.Y, target.Position.Z)
      if (look - root.Position).Magnitude > 0.2 then
        local faced = CFrame.new(root.Position, look)
        root.CFrame = root.CFrame:Lerp(faced, 0.12)
      end
    end
  end
  local swing = walking and (math.sin(os.clock() * 8) * 0.45) or 0
  local leftShoulder = findMotor(buddy, { "Left Shoulder", "LeftShoulder" })
  local rightShoulder = findMotor(buddy, { "Right Shoulder", "RightShoulder" })
  local leftHip = findMotor(buddy, { "Left Hip", "LeftHip" })
  local rightHip = findMotor(buddy, { "Right Hip", "RightHip" })
  if leftShoulder then
    leftShoulder.Transform = CFrame.Angles(swing, 0, 0)
  end
  if leftHip then
    leftHip.Transform = CFrame.Angles(-swing, 0, 0)
  end
  if rightHip then
    rightHip.Transform = CFrame.Angles(swing, 0, 0)
  end
  if rightShoulder then
    if wavingUntil > os.clock() then
      local wave = math.sin(os.clock() * 10) * 0.45
      rightShoulder.Transform = CFrame.Angles(math.rad(-110) + wave, 0, math.rad(12))
      rightShoulder.C0 = rightShoulder.C0
    else
      rightShoulder.Transform = CFrame.Angles(-swing, 0, 0)
    end
  end
  local shoulder = rightShoulder
  if shoulder then
    shoulder.C0 = shoulder.C0
  end
end)

dressBuddy()

chatEvent().OnServerEvent:Connect(function(player, text)
  handleChat(player, text)
end)

local function watchPlayer(player)
  if activePlayer == nil then
    activePlayer = player
  end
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
ensureStarterVillage()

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
