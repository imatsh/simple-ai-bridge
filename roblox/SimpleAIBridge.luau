-- Simple AI Bridge starter for a kids-friendly Roblox place.
-- What this script does: shows a visible AI badge, filters every AI line before anyone sees it,
-- uses TextChatService for player chat, and keeps NPC chat in RAM for this visit only.
-- What it never does: it does not save chat for the next visit, and it does not phone home.

local TextService = game:GetService("TextService")
local TextChatService = game:GetService("TextChatService")
local Players = game:GetService("Players")

-- Set this to your own Roblox user id before you publish. FilterStringAsync needs a real fromUserId.
local FROM_USER_ID = 0

local sessionChat = {}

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
  label.Text = "AI character"
  label.Parent = gui
  gui.Parent = parent
  return gui
end

-- Fail closed: if the filter does not answer, nobody sees the line.
local function filterText(text, fromUserId)
  local ok, result = pcall(function()
    return TextService:FilterStringAsync(text, fromUserId)
  end)
  if not ok or result == nil then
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
  local filtered = filterText(text, FROM_USER_ID)
  if filtered == nil then
    return false
  end
  rememberLine(player.UserId, filtered)
  if TextChatService then
    local channels = TextChatService:FindFirstChild("TextChannels")
    local channel = channels and channels:FindFirstChild("RBXGeneral")
    if channel then
      channel:DisplaySystemMessage(tostring(filtered))
    end
  end
  return true
end

Players.PlayerRemoving:Connect(function(player)
  sessionChat[player.UserId] = nil
end)

-- Player chat goes through TextChatService. NPC lines stay in sessionChat and are dropped when the player leaves.
local PathfindingService = game:GetService("PathfindingService")
local RunService = game:GetService("RunService")
local lastPathAt = 0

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
}
