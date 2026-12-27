import { createHash, randomBytes } from 'node:crypto';
import { clearSessionCookie, isSiteAdmin, same, sessionCookie } from './_admin-auth.js';
import { POLL_SCRIPT, pollShape } from './polls.js';
import { LEADERBOARD_LUA } from './_leaderboard.js';
import { cleanName } from './_poll-names.js';
import { RESPONSE_LUA, TEXT_LUA } from './_text-answers.js';

// Instructor dashboard API. Uses the shared site admin session from /admin/
// (passkey or admin key). The signin action below still takes POLL_ADMIN_KEY
// and issues that same shared session.
const origin = 'https://www.jamesblair.me';
const ttl = 7 * 24 * 60 * 60;
const idPattern = /^[a-f0-9]{24}$/;
const hash = (value) => createHash('sha256').update(value).digest('hex');

// The secret argument is kept so callers like the presenter need no change.
export function isAdmin(req, secret) {
  return Boolean(secret) && isSiteAdmin(req);
}

const summaryScript = LEADERBOARD_LUA + TEXT_LUA + `
local out = {}
for _, key in ipairs(KEYS) do
  local kind = string.match(key, '^stat121:(%a+):')
  if kind == 'poll' then
    local raw = redis.call('HGET', key, 'meta')
    if raw then
      local poll = cjson.decode(raw)
      local counts, words = {}, nil
      if poll.type == 'text' then words = textWords(key, true)
      else for i = 0, #poll.options - 1 do counts[i + 1] = tonumber(redis.call('HGET', key, 'c:' .. i) or '0') end end
      table.insert(out, {kind='poll', id=poll.id, question=poll.question, options=poll.options, type=poll.type or 'choice', words=words, display=poll.display,
        open=poll.open, revealed=poll.revealed, expiresAt=poll.expiresAt, counts=counts,
        correct=poll.correct, limit=poll.limit, room=poll.room, scored=poll.scored,
        total=tonumber(redis.call('HGET', key, 'total') or '0')})
    end
  elseif kind == 'room' then
    local raw = redis.call('HGET', key, 'room')
    if raw then
      local room = cjson.decode(raw)
      local players = standings(key)
      table.insert(out, {kind='room', id=room.id, title=room.title, polls=room.polls, expiresAt=room.expiresAt, players=players,
        current=redis.call('HGET', key, 'current') or '',
        presenter=redis.call('EXISTS', 'stat121:presenter:' .. room.id) == 1})
    end
  end
end
return cjson.encode(out)
`;

const controlScript = LEADERBOARD_LUA + RESPONSE_LUA + `
local action, input = ARGV[1], cjson.decode(ARGV[2])
local key = KEYS[1]
if action == 'room' then
  local raw = redis.call('HGET', key, 'room')
  if not raw then return cjson.encode({error='missing'}) end
  local room = cjson.decode(raw)
  if input.current ~= '' then
    local member = false
    for _, id in ipairs(room.polls) do if id == input.current then member = true end end
    if not member then return cjson.encode({error='invalid'}) end
  end
  local previous = redis.call('HGET', key, 'current')
  if previous and previous ~= '' and previous ~= input.current then
    local old = redis.call('HGET', 'stat121:poll:' .. previous, 'meta')
    if old then
      local poll = cjson.decode(old)
      poll.open = false
      redis.call('HSET', 'stat121:poll:' .. previous, 'meta', cjson.encode(poll))
    end
  end
  if input.current ~= '' then
    local pollKey = 'stat121:poll:' .. input.current
    local nextRaw = redis.call('HGET', pollKey, 'meta')
    if not nextRaw then return cjson.encode({error='missing'}) end
    local poll = cjson.decode(nextRaw)
    showPoll(poll, tonumber(input.now))
    if not poll.revealed then poll.open = true end
    redis.call('HSET', pollKey, 'meta', cjson.encode(poll))
  end
  redis.call('HSET', key, 'current', input.current)
  return cjson.encode({ok=true})
end
local raw = redis.call('HGET', key, 'meta')
if not raw then return cjson.encode({error='missing'}) end
local poll = cjson.decode(raw)
if action == 'update' then
  if input.open ~= nil then poll.open = input.open end
  if input.revealed ~= nil then poll.revealed = input.revealed end
  if input.display ~= nil and poll.type == 'text' then poll.display = input.display end
  settle(key, poll)
  redis.call('HSET', key, 'meta', cjson.encode(poll))
elseif action == 'reset' then
  unsettle(key, poll)
  local fields = redis.call('HKEYS', key)
  for _, field in ipairs(fields) do
    if responseField(field) then redis.call('HDEL', key, field) end
  end
  redis.call('HSET', key, 'total', 0, 'meta', cjson.encode(poll))
elseif action == 'text-hide' then
  if poll.type ~= 'text' or redis.call('HEXISTS', key, 'w:' .. input.word) == 0 then return cjson.encode({error='missing'}) end
  if input.hidden then redis.call('HSET', key, 'h:' .. input.word, '1')
  else redis.call('HDEL', key, 'h:' .. input.word) end
elseif action == 'delete' then
  unsettle(key, poll)
  redis.call('DEL', key)
end
return cjson.encode({ok=true})
`;

// Leaderboard moderation for one room. Voters are identified by the hashed
// browser ID that the room's standings report.
const playerScript = RESPONSE_LUA + `
local action, input, key = ARGV[1], cjson.decode(ARGV[2]), KEYS[1]
if redis.call('EXISTS', key) == 0 then return cjson.encode({error='missing'}) end
local function dropName(voter)
  local fields = redis.call('HGETALL', key)
  for i = 1, #fields, 2 do
    if string.sub(fields[i], 1, 2) == 'n:' and fields[i + 1] == voter then redis.call('HDEL', key, fields[i]) end
  end
end
if action == 'player-rename' then
  if redis.call('HEXISTS', key, 'p:' .. input.voter) == 0 then return cjson.encode({error='player'}) end
  local owner = redis.call('HGET', key, 'n:' .. input.key)
  if owner and owner ~= input.voter then return cjson.encode({error='taken'}) end
  dropName(input.voter)
  redis.call('HSET', key, 'p:' .. input.voter, input.name, 'n:' .. input.key, input.voter)
elseif action == 'player-remove' then
  dropName(input.voter)
  redis.call('HDEL', key, 'p:' .. input.voter, 's:' .. input.voter, 't:' .. input.voter, 'k:' .. input.voter)
  redis.call('HSET', key, 'b:' .. input.voter, '1')
elseif action == 'scores-reset' then
  local fields = redis.call('HKEYS', key)
  for _, field in ipairs(fields) do
    local prefix = string.sub(field, 1, 2)
    if prefix == 's:' or prefix == 't:' or prefix == 'k:' then redis.call('HDEL', key, field) end
  end
  local room = cjson.decode(redis.call('HGET', key, 'room'))
  for _, pollId in ipairs(room.polls) do
    local pollKey = 'stat121:poll:' .. pollId
    local raw = redis.call('HGET', pollKey, 'meta')
    if raw then
      local poll = cjson.decode(raw)
      if poll.scored then
        poll.scored = false
        poll.revealed = false
        poll.open = false
        local pollFields = redis.call('HKEYS', pollKey)
        for _, field in ipairs(pollFields) do
          if responseField(field) then redis.call('HDEL', pollKey, field) end
        end
        poll.shownAt = nil
        redis.call('HSET', pollKey, 'total', 0, 'meta', cjson.encode(poll))
      end
    end
  end
end
return cjson.encode({ok=true})
`;

function bodyOf(req) {
  const input = req.body;
  if (!input) return {};
  try {
    const parsed = typeof input === 'string' ? JSON.parse(input) : input;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && JSON.stringify(parsed).length < 8000 ? parsed : {};
  } catch {
    return {};
  }
}

async function redis(command) {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  const response = await fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(command), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Storage unavailable');
  const data = await response.json();
  if (data.error) throw new Error('Storage command failed');
  return data.result;
}

async function scan(pattern) {
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await redis(['SCAN', cursor, 'MATCH', pattern, 'COUNT', 1000]);
    cursor = String(next);
    keys.push(...batch);
  } while (cursor !== '0' && keys.length < 2000);
  return keys;
}

const links = (room) => {
  const student = origin + '/stat-121/polls/room/?room=' + room;
  return { student, projector: student + '&view=projector', presenter: origin + '/api/poll-presenter/?room=' + room };
};

async function createPoll(value) {
  const id = randomBytes(12).toString('hex');
  const payload = { id, ...value, open: false, revealed: false, createdAt: Date.now(),
    expiresAt: new Date(Date.now() + ttl * 1000).toISOString(), hostHash: hash(randomBytes(32).toString('hex')) };
  const result = JSON.parse(await redis(['EVAL', POLL_SCRIPT, 1, 'stat121:poll:' + id, 'create', JSON.stringify(payload), '', '', ttl, Date.now()]));
  return result.error ? null : id;
}

async function createRoom(title, polls) {
  const id = randomBytes(12).toString('hex');
  const room = { id, title, polls, expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    hostHash: hash(randomBytes(32).toString('hex')) };
  const created = await redis(['EVAL',
    `if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
    redis.call('HSET', KEYS[1], 'room', ARGV[1], 'current', '')
    redis.call('EXPIRE', KEYS[1], ARGV[2])
    local room = cjson.decode(ARGV[1])
    for _, pollId in ipairs(room.polls) do
      local raw = redis.call('HGET', 'stat121:poll:' .. pollId, 'meta')
      if raw then
        local poll = cjson.decode(raw)
        poll.room = room.id
        redis.call('HSET', 'stat121:poll:' .. pollId, 'meta', cjson.encode(poll))
      end
    end
    return 1`,
    1, 'stat121:room:' + id, JSON.stringify(room), ttl]);
  return created === 1 ? id : null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const fail = (status, error) => res.status(status).json({ error });
  const secret = process.env.POLL_ADMIN_KEY;
  if (!secret || !(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL)) {
    return fail(503, 'Polls are not configured.');
  }
  const action = req.query?.action;
  if (req.method === 'GET' && action === 'session') return res.status(200).json({ signedIn: isAdmin(req, secret) });
  if (req.method === 'POST' && req.headers.origin !== origin) return fail(403, 'Open the admin page on www.jamesblair.me.');

  if (req.method === 'POST' && action === 'signin') {
    const { key } = bodyOf(req);
    if (!same(typeof key === 'string' ? key.trim() : '', secret)) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return fail(401, 'That admin key is not correct.');
    }
    res.setHeader('Set-Cookie', sessionCookie('key'));
    return res.status(200).json({ signedIn: true });
  }
  if (req.method === 'POST' && action === 'signout') {
    res.setHeader('Set-Cookie', clearSessionCookie());
    return res.status(200).json({ signedIn: false });
  }
  if (!isAdmin(req, secret)) return fail(401, 'Sign in as admin.');

  try {
    if (req.method === 'GET' && action === 'list') {
      const keys = [...await scan('stat121:poll:*'), ...await scan('stat121:room:*')]
        .filter((key) => /^stat121:(poll|room):[a-f0-9]{24}$/.test(key));
      const items = keys.length ? JSON.parse(await redis(['EVAL', summaryScript, keys.length, ...keys])) : [];
      const polls = items.filter((item) => item.kind === 'poll')
        .sort((a, b) => String(b.expiresAt).localeCompare(String(a.expiresAt)))
        .map((poll) => ({ ...poll, student: origin + '/stat-121/polls/?poll=' + poll.id,
          projector: origin + '/stat-121/polls/?poll=' + poll.id + '&present=1' }));
      const rooms = items.filter((item) => item.kind === 'room')
        .sort((a, b) => String(b.expiresAt).localeCompare(String(a.expiresAt)))
        .map((room) => {
          const { presenter, ...urls } = links(room.id);
          return { ...room, ...urls, presenter: room.presenter ? presenter : null };
        });
      return res.status(200).json({ polls, rooms });
    }
    if (req.method !== 'POST') return fail(405, 'Method not allowed.');
    const input = bodyOf(req);

    if (action === 'create') {
      const shape = pollShape(input);
      if (shape.error) return fail(400, shape.error);
      const id = await createPoll(shape.value);
      if (!id) return fail(503, 'Please try creating the poll again.');
      return res.status(201).json({ id });
    }
    if (action === 'room-create') {
      const title = typeof input.title === 'string' ? input.title.trim() : '';
      const polls = Array.isArray(input.polls) ? input.polls : [];
      if (!title || title.length > 100 || !polls.length || polls.length > 25 ||
          polls.some((id) => typeof id !== 'string' || !idPattern.test(id)) || new Set(polls).size !== polls.length) {
        return fail(400, 'Give the room a title and pick at least one poll.');
      }
      const id = await createRoom(title, polls);
      if (!id) return fail(503, 'Please try creating the room again.');
      return res.status(201).json({ id, ...links(id) });
    }
    // Start a fresh live room for a public deck, straight from the deck while signed in.
    // Same result as `node scripts/live-deck.mjs start`, without the admin key.
    if (action === 'deck-start') {
      const title = typeof input.title === 'string' ? input.title.trim() : '';
      const polls = Array.isArray(input.polls) ? input.polls : [];
      const shapes = polls.map((poll) => pollShape(poll && typeof poll === 'object' ? poll : {}));
      if (!title || title.length > 100 || !polls.length || polls.length > 25 || shapes.some((shape) => shape.error) ||
          polls.some((poll) => typeof poll.slide !== 'string' || !/^[a-z0-9-]{1,50}$/.test(poll.slide)) ||
          new Set(polls.map((poll) => poll.slide)).size !== polls.length) {
        return fail(400, 'This deck has no polls to start, or one is not valid.');
      }
      const config = {};
      for (const [i, poll] of polls.entries()) {
        const cloud = shapes[i].value.type === 'text' && poll.display === 'cloud' ? { display: 'cloud' } : {};
        const id = await createPoll({ ...shapes[i].value, ...cloud });
        if (!id) return fail(503, 'Please try starting the deck again.');
        config[poll.slide] = id;
      }
      const room = await createRoom(title, Object.values(config));
      if (!room) return fail(503, 'Please try starting the deck again.');
      await redis(['SET', 'stat121:presenter:' + room, JSON.stringify(config), 'EX', ttl]);
      return res.status(201).json({ room });
    }
    if (action === 'room') {
      if (typeof input.room !== 'string' || !idPattern.test(input.room) ||
          typeof input.current !== 'string' || (input.current !== '' && !idPattern.test(input.current))) {
        return fail(400, 'Invalid room request.');
      }
      const result = JSON.parse(await redis(['EVAL', controlScript, 1, 'stat121:room:' + input.room, 'room', JSON.stringify({ current: input.current, now: Date.now() })]));
      if (result.error) return fail(result.error === 'missing' ? 404 : 400, 'That room or poll is unavailable.');
      return res.status(200).json(result);
    }
    if (['player-rename', 'player-remove', 'scores-reset'].includes(action)) {
      if (typeof input.room !== 'string' || !idPattern.test(input.room)) return fail(400, 'Invalid room.');
      const data = {};
      if (action !== 'scores-reset') {
        if (typeof input.voter !== 'string' || !/^[a-f0-9]{64}$/.test(input.voter)) return fail(400, 'Invalid player.');
        data.voter = input.voter;
      }
      if (action === 'player-rename') {
        const checked = cleanName(input.name);
        if (checked.error) return fail(400, checked.error);
        Object.assign(data, { name: checked.name, key: checked.key });
      }
      const result = JSON.parse(await redis(['EVAL', playerScript, 1, 'stat121:room:' + input.room, action, JSON.stringify(data)]));
      if (result.error === 'taken') return fail(409, 'Another player already has that name.');
      if (result.error) return fail(404, 'That room or player is unavailable.');
      return res.status(200).json(result);
    }
    if (action === 'room-delete') {
      if (typeof input.room !== 'string' || !idPattern.test(input.room)) return fail(400, 'Invalid room.');
      await redis(['DEL', 'stat121:room:' + input.room, 'stat121:presenter:' + input.room, 'stat121:presenter:' + input.room + ':deck']);
      return res.status(200).json({ ok: true });
    }
    if (['update', 'reset', 'delete', 'text-hide'].includes(action)) {
      if (typeof input.id !== 'string' || !idPattern.test(input.id)) return fail(400, 'Invalid poll.');
      const controls = {};
      if (action === 'text-hide') {
        if (typeof input.word !== 'string' || !input.word || input.word.length > 80 || typeof input.hidden !== 'boolean') {
          return fail(400, 'Invalid word.');
        }
        Object.assign(controls, { word: input.word, hidden: input.hidden });
      }
      if (action === 'update') {
        if (typeof input.open === 'boolean') controls.open = input.open;
        if (typeof input.revealed === 'boolean') controls.revealed = input.revealed;
        if (['bars', 'cloud'].includes(input.display)) controls.display = input.display;
        if (!Object.keys(controls).length) return fail(400, 'Nothing to change.');
      }
      const result = JSON.parse(await redis(['EVAL', controlScript, 1, 'stat121:poll:' + input.id, action, JSON.stringify(controls)]));
      if (result.error) return fail(404, 'This poll has expired or does not exist.');
      return res.status(200).json(result);
    }
    return fail(400, 'Unknown admin action.');
  } catch {
    return fail(503, 'The poll connection is temporarily unavailable.');
  }
}
