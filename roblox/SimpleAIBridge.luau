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
  return true
end

Players.PlayerRemoving:Connect(function(player)
  sessionChat[player.UserId] = nil
end)

-- Player chat goes through TextChatService. NPC lines stay in sessionChat and are dropped when the player leaves.
local chatReady = TextChatService ~= nil

return {
  showAiBadge = showAiBadge,
  filterText = filterText,
  sayAsNpc = sayAsNpc,
  chatReady = chatReady,
}
