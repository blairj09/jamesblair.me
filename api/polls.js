import { createHash, randomBytes } from 'node:crypto';
import { DEFAULT_LIMIT, LEADERBOARD_LUA } from './_leaderboard.js';
import { TEXT_LUA, cleanAnswer } from './_text-answers.js';
import { checkKey, instructorKeys, isSiteAdmin } from './_admin-auth.js';

const TTL = 7 * 24 * 60 * 60;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const idPattern = /^[a-f0-9]{24}$/;
const voterPattern = /^[a-zA-Z0-9-]{20,80}$/;

// One atomic operation keeps voting, closing a poll, and reading counts consistent
// across independent Vercel instances. The whole poll expires after seven days.
export const POLL_SCRIPT = LEADERBOARD_LUA + TEXT_LUA + `
local action = ARGV[1]
local input = cjson.decode(ARGV[2])
local key = KEYS[1]
if action == 'create' then
  if redis.call('EXISTS', key) == 1 then return cjson.encode({error='collision'}) end
  redis.call('HSET', key, 'meta', ARGV[2], 'total', 0)
  redis.call('EXPIRE', key, ARGV[5])
end
local raw = redis.call('HGET', key, 'meta')
if not raw then return cjson.encode({error='missing'}) end
local poll = cjson.decode(raw)
local host = ARGV[3] ~= '' and ARGV[3] == poll.hostHash
if action == 'update' then
  if not host then return cjson.encode({error='unauthorized'}) end
  if input.open ~= nil then poll.open = input.open end
  if input.revealed ~= nil then poll.revealed = input.revealed end
  if input.display ~= nil and poll.type == 'text' then poll.display = input.display end
  settle(key, poll)
  redis.call('HSET', key, 'meta', cjson.encode(poll))
end
local now = tonumber(ARGV[6]) or 0
if action == 'vote' then
  local previous = redis.call('HGET', key, 'v:' .. ARGV[4])
  if previous then return cjson.encode({accepted=true, alreadyVoted=true}) end
  if not poll.open then return cjson.encode({error='closed'}) end
  if poll.type == 'text' then
    if type(input.key) ~= 'string' or type(input.text) ~= 'string' then return cjson.encode({error='text'}) end
    redis.call('HSET', key, 'v:' .. ARGV[4], input.key, 'a:' .. ARGV[4], input.text)
    redis.call('HINCRBY', key, 'w:' .. input.key, 1)
    redis.call('HSETNX', key, 'd:' .. input.key, input.text)
    redis.call('HINCRBY', key, 'total', 1)
    return cjson.encode({accepted=true, alreadyVoted=false})
  end
  if type(input.option) ~= 'number' then return cjson.encode({error='option'}) end
  if input.option < 0 or input.option >= #poll.options then
    return cjson.encode({error='option'})
  end
  redis.call('HSET', key, 'v:' .. ARGV[4], input.option)
  redis.call('HINCRBY', key, 'c:' .. input.option, 1)
  redis.call('HINCRBY', key, 'total', 1)
  if type(poll.correct) == 'number' then
    local shown = tonumber(poll.shownAt) or tonumber(poll.createdAt) or now
    local elapsed = math.max(0, now - shown)
    redis.call('HSET', key, 'p:' .. ARGV[4], pointsFor(input.option == poll.correct, elapsed, tonumber(poll.limit) or ${DEFAULT_LIMIT}),
      'ms:' .. ARGV[4], elapsed)
  end
  return cjson.encode({accepted=true, alreadyVoted=false})
end
local result = {
  id=poll.id, question=poll.question, options=poll.options, type=poll.type or 'choice',
  open=poll.open, revealed=poll.revealed, expiresAt=poll.expiresAt,
  total=tonumber(redis.call('HGET', key, 'total') or '0'), host=host
}
if poll.type == 'text' then
  if host or poll.revealed then result.words = textWords(key, false) end
  if ARGV[4] ~= '' then result.answer = textAnswer(key, ARGV[4]) end
  result.scored = false
  result.display = poll.display or 'bars'
  return cjson.encode(result)
end
if host or poll.revealed then
  local counts = {}
  for i=0,#poll.options-1 do
    counts[i+1] = tonumber(redis.call('HGET', key, 'c:' .. i) or '0')
  end
  result.counts = counts
  if type(poll.correct) == 'number' then result.correct = poll.correct end
end
result.scored = type(poll.correct) == 'number'
if ARGV[4] ~= '' then
  local vote = redis.call('HGET', key, 'v:' .. ARGV[4])
  if vote then result.vote = tonumber(vote) end
  if vote and poll.revealed and type(poll.correct) == 'number' then
    result.points = tonumber(redis.call('HGET', key, 'p:' .. ARGV[4]) or '0')
  end
end
return cjson.encode(result)
`;

// Optional leaderboard settings for a new poll: the correct option's index and
// the seconds over which points fall from 100 to 50.
export function scoringOf(input, optionCount) {
  const value = {};
  if (input.correct !== undefined && input.correct !== null) {
    if (!Number.isInteger(input.correct) || input.correct < 0 || input.correct >= optionCount) {
      return { error: 'Choose which answer is correct.' };
    }
    value.correct = input.correct;
  }
  if (input.limit !== undefined && input.limit !== null) {
    if (!Number.isInteger(input.limit) || input.limit < 5 || input.limit > 600) {
      return { error: 'Set the scoring time between 5 and 600 seconds.' };
    }
    value.limit = input.limit;
  }
  return { value };
}

// The question, answers, and scoring for a new poll. A free-text poll
// (type 'text') has no answer choices and is never scored.
export function pollShape(input) {
  const question = typeof input.question === 'string' ? input.question.trim() : '';
  if (input.type === 'text') {
    if (!question || question.length > 240) return { error: 'Enter a question of up to 240 characters.' };
    return { value: { type: 'text', question } };
  }
  const options = Array.isArray(input.options) ? input.options.map(x => typeof x === 'string' ? x.trim() : '').filter(Boolean) : [];
  if (!question || question.length > 240 || options.length < 2 || options.length > 6 ||
      options.some(x => x.length > 120) || new Set(options.map(x => x.toLowerCase())).size !== options.length) {
    return { error: 'Enter a question and 2–6 different answers.' };
  }
  const scoring = scoringOf(input, options.length);
  if (scoring.error) return { error: scoring.error };
  return { value: { question, options, ...scoring.value } };
}

// Creating a poll takes the site admin session (from /admin/, on this site's own
// pages) or, for scripts, the admin key in an x-poll-admin header. Wrong keys count
// toward the same lockout as the /admin/ sign-in.
async function instructorCheck(req) {
  let originHost = '';
  try { originHost = new URL(req.headers.origin || '').host; } catch {}
  if (originHost && originHost === req.headers.host && isSiteAdmin(req)) return 'ok';
  if (req.headers['x-poll-admin'] === undefined) return 'signin';
  return checkKey(req, req.headers['x-poll-admin'], instructorKeys());
}

function bodyOf(req) {
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return null; }
  }
  return req.body;
}

async function execute(action, id, input, hostToken = '', voter = '') {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(['EVAL', POLL_SCRIPT, 1, `stat121:poll:${id}`,
      action, JSON.stringify(input), hostToken ? hash(hostToken) : '', voter ? hash(voter) : '', TTL, Date.now()]),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Storage unavailable');
  const data = await response.json();
  if (data.error || typeof data.result !== 'string') throw new Error('Storage command failed');
  return JSON.parse(data.result);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const fail = (status, error, code) => res.status(status).json({ error, code });
  if (!['GET', 'POST', 'PATCH'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH');
    return fail(405, 'Method not allowed.');
  }
  if (!(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) ||
      !(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN) ||
      !instructorKeys().length) {
    return fail(503, 'Class polls are not set up yet. Please contact your instructor.', 'SETUP_REQUIRED');
  }
  const input = req.method === 'GET' ? {} : bodyOf(req);
  if (!input || typeof input !== 'object' || Array.isArray(input) || JSON.stringify(input).length > 6000) {
    return fail(400, 'Invalid poll request.');
  }
  const create = req.method === 'POST' && input.action === 'create';
  let id = req.query?.id;
  let action = req.method === 'GET' ? 'read' : req.method === 'PATCH' ? 'update' : 'vote';
  let hostToken = req.headers['x-poll-host'] || '';
  const voter = req.headers['x-poll-voter'] || '';
  if (typeof hostToken !== 'string' || hostToken.length > 128 ||
      (voter && (typeof voter !== 'string' || !voterPattern.test(voter)))) {
    return fail(400, 'Invalid poll credentials.');
  }
  let payload = input;
  if (create) {
    const checked = await instructorCheck(req);
    if (checked === 'locked') return fail(429, 'Too many wrong keys. Try again in 15 minutes.');
    if (checked === 'signin') return fail(401, 'Sign in as the instructor first.', 'SIGN_IN');
    if (checked !== 'ok') return fail(401, 'The instructor key is incorrect.');
    const shape = pollShape(input);
    if (shape.error) return fail(400, shape.error);
    id = randomBytes(12).toString('hex');
    hostToken = randomBytes(32).toString('hex');
    action = 'create';
    payload = { id, ...shape.value, open: true, revealed: false, createdAt: Date.now(),
      expiresAt: new Date(Date.now() + TTL * 1000).toISOString(), hostHash: hash(hostToken) };
  } else {
    if (typeof id !== 'string' || !idPattern.test(id)) return fail(400, 'Invalid poll link.');
    if (action === 'vote' && input.text !== undefined) {
      if (!voter) return fail(400, 'Reload the page and try again.');
      const answer = cleanAnswer(input.text);
      if (answer.error) return fail(400, answer.error);
      payload = answer;
    } else if (action === 'vote' && (!voter || !Number.isInteger(input.option))) {
      return fail(400, 'Choose an answer before voting.');
    }
    if (action === 'update' &&
        ((input.open === undefined && input.revealed === undefined && input.display === undefined) ||
         (input.open !== undefined && typeof input.open !== 'boolean') ||
         (input.revealed !== undefined && typeof input.revealed !== 'boolean') ||
         (input.display !== undefined && !['bars', 'cloud'].includes(input.display)))) {
      return fail(400, 'Invalid poll controls.');
    }
  }
  try {
    const result = await execute(action, id, payload, hostToken, voter);
    const errors = {
      missing: [404, 'This poll has expired or does not exist.'],
      unauthorized: [403, 'Only the instructor can control this poll.'],
      closed: [409, 'Voting is closed.'],
      option: [400, 'Choose one of the available answers.'],
      text: [400, 'This question takes a typed answer. Reload the page and try again.'],
      collision: [503, 'Please try creating the poll again.']
    };
    if (result.error) return fail(...(errors[result.error] || [503, 'Please try again.']));
    return res.status(create ? 201 : 200).json(create ? { ...result, hostToken } : result);
  } catch {
    return fail(503, 'The poll connection is temporarily unavailable. Please try again.', 'CONNECTION_ERROR');
  }
}
