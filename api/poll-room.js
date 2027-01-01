import { createHash, randomBytes } from 'node:crypto';
import { LEADERBOARD_LUA } from './_leaderboard.js';
import { cleanName } from './_poll-names.js';
import { checkKey, instructorKeys } from './_admin-auth.js';

const ttl = 7 * 24 * 60 * 60;
const idPattern = /^[a-f0-9]{24}$/;
const hostPattern = /^[a-f0-9]{64}$/;
const voterPattern = /^[a-zA-Z0-9-]{20,80}$/;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const boardSize = 10;

// One room is one review session: a QR code that follows the live poll, plus
// that session's leaderboard. Players are stored in the room hash (see
// _leaderboard.js), so they expire with the room.
const roomScript = LEADERBOARD_LUA + `
local action, input, host, voter, now = ARGV[1], cjson.decode(ARGV[2]), ARGV[3], ARGV[5], tonumber(ARGV[6])
local key = KEYS[1]
if action == 'create' then
  if redis.call('EXISTS', key) == 1 then return cjson.encode({error='collision'}) end
  redis.call('HSET', key, 'room', ARGV[2], 'current', '')
  redis.call('EXPIRE', key, ARGV[4])
  for _, pollId in ipairs(input.polls) do
    local pollKey = 'stat121:poll:' .. pollId
    local raw = redis.call('HGET', pollKey, 'meta')
    if raw then
      local poll = cjson.decode(raw)
      poll.room = input.id
      redis.call('HSET', pollKey, 'meta', cjson.encode(poll))
    end
  end
end
local value = redis.call('HGET', key, 'room')
if not value then return cjson.encode({error='missing'}) end
local room = cjson.decode(value)
if action == 'update' then
  if host ~= room.hostHash then return cjson.encode({error='unauthorized'}) end
  if input.current ~= '' then
    local valid = false
    for _, poll in ipairs(room.polls) do
      if poll == input.current then valid = true end
    end
    if not valid then return cjson.encode({error='invalid_poll'}) end
    local pollKey = 'stat121:poll:' .. input.current
    local raw = redis.call('HGET', pollKey, 'meta')
    if raw then
      local poll = cjson.decode(raw)
      showPoll(poll, now)
      redis.call('HSET', pollKey, 'meta', cjson.encode(poll))
    end
  end
  redis.call('HSET', key, 'current', input.current)
end
if action == 'join' then
  if redis.call('HEXISTS', key, 'b:' .. voter) == 1 then return cjson.encode({error='removed'}) end
  local owner = redis.call('HGET', key, 'n:' .. input.key)
  if owner and owner ~= voter then return cjson.encode({error='taken'}) end
  local previous = redis.call('HGET', key, 'p:' .. voter)
  if previous then
    local fields = redis.call('HGETALL', key)
    for i = 1, #fields, 2 do
      if string.sub(fields[i], 1, 2) == 'n:' and fields[i + 1] == voter then redis.call('HDEL', key, fields[i]) end
    end
  end
  redis.call('HSET', key, 'p:' .. voter, input.name, 'n:' .. input.key, voter)
end
local result = {id=room.id, title=room.title, current=redis.call('HGET', key, 'current'), expiresAt=room.expiresAt}
local players, byVoter = standings(key)
result.players = #players
if input.board then
  local top = {}
  for i = 1, math.min(#players, ${boardSize}) do
    local p = players[i]
    top[i] = {rank=p.rank, name=p.name, score=p.score, correct=p.correct}
  end
  result.leaderboard = top
end
if voter ~= '' then
  local me = byVoter[voter]
  if me then result.me = {name=me.name, score=me.score, rank=me.rank, correct=me.correct}
  elseif redis.call('HEXISTS', key, 'b:' .. voter) == 1 then result.removed = true end
end
return cjson.encode(result)
`;

function bodyOf(req) {
  if (typeof req.body !== 'string') return req.body;
  try { return JSON.parse(req.body); } catch { return null; }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const fail = (status, error) => res.status(status).json({ error });
  if (!['GET', 'POST', 'PATCH'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH');
    return fail(405, 'Method not allowed.');
  }
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token || !instructorKeys().length) return fail(503, 'Live poll rooms are not configured.');
  let id = req.query?.id;
  let action = 'read';
  let host = '';
  let payload = { board: req.query?.board === '1' };
  const voterHeader = req.headers['x-poll-voter'] || '';
  if (voterHeader && (typeof voterHeader !== 'string' || !voterPattern.test(voterHeader))) {
    return fail(400, 'Invalid player.');
  }
  const voter = voterHeader ? hash(voterHeader) : '';
  if (req.method === 'POST' && req.query?.action === 'join') {
    if (typeof id !== 'string' || !idPattern.test(id)) return fail(400, 'Invalid room link.');
    if (!voter) return fail(400, 'Reload the page and try again.');
    const checked = cleanName((bodyOf(req) || {}).name);
    if (checked.error) return fail(400, checked.error);
    action = 'join';
    payload = { name: checked.name, key: checked.key };
  } else if (req.method === 'POST') {
    const checked = await checkKey(req, req.headers['x-poll-admin'], instructorKeys());
    if (checked === 'locked') return fail(429, 'Too many wrong keys. Try again in 15 minutes.');
    if (checked !== 'ok') return fail(401, 'Instructor access is required.');
    const { title, polls } = bodyOf(req) || {};
    if (typeof title !== 'string' || !title.trim() || title.length > 100 ||
        !Array.isArray(polls) || polls.length === 0 || polls.length > 40 ||
        polls.some((poll) => typeof poll !== 'string' || !idPattern.test(poll)) ||
        new Set(polls).size !== polls.length) {
      return fail(400, 'Enter a room title and valid poll IDs.');
    }
    id = randomBytes(12).toString('hex');
    host = randomBytes(32).toString('hex');
    action = 'create';
    payload = { id, title: title.trim(), polls, expiresAt: new Date(Date.now() + ttl * 1000).toISOString(), hostHash: hash(host) };
  } else {
    if (typeof id !== 'string' || !idPattern.test(id)) return fail(400, 'Invalid room link.');
    if (req.method === 'PATCH') {
      host = req.headers['x-room-host'];
      if (typeof host !== 'string' || !hostPattern.test(host)) return fail(403, 'Instructor access is required.');
      const { current } = bodyOf(req) || {};
      if (typeof current !== 'string' || (current !== '' && !idPattern.test(current))) {
        return fail(400, 'Invalid active poll.');
      }
      action = 'update';
      payload = { current };
    }
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', roomScript, 1, `stat121:room:${id}`,
        action, JSON.stringify(payload), host ? hash(host) : '', ttl, voter, Date.now()]),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return fail(503, 'The room connection is unavailable.');
    const data = await response.json();
    const result = JSON.parse(data.result);
    if (result.error === 'missing') return fail(404, 'This room has expired or does not exist.');
    if (result.error === 'unauthorized') return fail(403, 'Instructor access is required.');
    if (result.error === 'invalid_poll') return fail(400, 'This poll does not belong to the room.');
    if (result.error === 'taken') return fail(409, 'Someone already has that name. Try another.');
    if (result.error === 'removed') return fail(403, 'Your instructor removed you from this leaderboard.');
    if (result.error) return fail(503, 'Please try again.');
    if (action === 'create') {
      delete result.players;
      return res.status(201).json({ ...result, hostToken: host });
    }
    return res.status(200).json(result);
  } catch {
    return fail(503, 'The room connection is unavailable.');
  }
}
