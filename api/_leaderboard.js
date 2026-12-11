// Shared pieces of the STAT 121 review leaderboard.
//
// A poll that belongs to a room and has a correct answer records each voter's
// points when they vote, but those points reach the room leaderboard only when
// the poll's results are revealed (SETTLE_LUA). Until then, nobody can work out
// the answer by watching scores move.

export const DEFAULT_LIMIT = 60;
export const BASE_POINTS = 10;
export const SPEED_BONUS = 5;

// Points for a correct answer: 10, plus a speed bonus of up to 5 that falls
// evenly to 0 over `limit` seconds from when the question is shown. Wrong
// answers get 0. Correctness drives the standings; speed separates players
// who got the same questions right.
export function pointsFor(correct, elapsedMs, limitSeconds = DEFAULT_LIMIT) {
  if (!correct) return 0;
  const fraction = Math.max(0, 1 - elapsedMs / (limitSeconds * 1000));
  return Math.round(BASE_POINTS + SPEED_BONUS * fraction);
}

// Lua helpers. Room hash fields: p:<voter> name, n:<name key> voter,
// s:<voter> score, t:<voter> total answer time (ms) for tiebreaks,
// k:<voter> correct answers, b:<voter> removed by the instructor.
// Poll hash fields: p:<voter> points, ms:<voter> answer time.
export const LEADERBOARD_LUA = `
local function pointsFor(correct, elapsed, limit)
  if not correct then return 0 end
  local fraction = math.max(0, 1 - elapsed / (limit * 1000))
  return math.floor(${BASE_POINTS} + ${SPEED_BONUS} * fraction + 0.5)
end
local function scorePoll(pollKey, poll, sign)
  if type(poll.room) ~= 'string' or type(poll.correct) ~= 'number' then return end
  local roomKey = 'stat121:room:' .. poll.room
  if redis.call('EXISTS', roomKey) == 0 then return end
  local fields = redis.call('HGETALL', pollKey)
  local times = {}
  for i = 1, #fields, 2 do
    if string.sub(fields[i], 1, 3) == 'ms:' then times[string.sub(fields[i], 4)] = tonumber(fields[i + 1]) end
  end
  for i = 1, #fields, 2 do
    local field = fields[i]
    if string.sub(field, 1, 2) == 'p:' then
      local voter = string.sub(field, 3)
      local points = tonumber(fields[i + 1]) or 0
      if redis.call('HEXISTS', roomKey, 'p:' .. voter) == 1 then
        redis.call('HINCRBY', roomKey, 's:' .. voter, sign * points)
        if points > 0 then
          redis.call('HINCRBY', roomKey, 't:' .. voter, sign * (times[voter] or 0))
          redis.call('HINCRBY', roomKey, 'k:' .. voter, sign)
        end
      end
    end
  end
end
local function settle(pollKey, poll)
  if poll.revealed and not poll.scored and type(poll.correct) == 'number' then
    scorePoll(pollKey, poll, 1)
    poll.scored = true
  end
end
local function unsettle(pollKey, poll)
  if poll.scored then
    scorePoll(pollKey, poll, -1)
    poll.scored = false
  end
end
local function showPoll(poll, now)
  if poll.shownAt == nil then poll.shownAt = now end
end
local function standings(roomKey)
  local fields = redis.call('HGETALL', roomKey)
  local players, byVoter = {}, {}
  for i = 1, #fields, 2 do
    if string.sub(fields[i], 1, 2) == 'p:' then
      local voter = string.sub(fields[i], 3)
      local player = {voter=voter, name=fields[i + 1], score=0, time=0, correct=0}
      byVoter[voter] = player
      table.insert(players, player)
    end
  end
  for i = 1, #fields, 2 do
    local prefix, voter = string.sub(fields[i], 1, 2), string.sub(fields[i], 3)
    local player = byVoter[voter]
    if player then
      local value = tonumber(fields[i + 1]) or 0
      if prefix == 's:' then player.score = value
      elseif prefix == 't:' then player.time = value
      elseif prefix == 'k:' then player.correct = value end
    end
  end
  table.sort(players, function(a, b)
    if a.score ~= b.score then return a.score > b.score end
    if a.time ~= b.time then return a.time < b.time end
    return a.name < b.name
  end)
  for i, player in ipairs(players) do player.rank = i end
  return players, byVoter
end
`;
