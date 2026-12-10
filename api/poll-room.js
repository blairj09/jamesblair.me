import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ttl = 7 * 24 * 60 * 60;
const idPattern = /^[a-f0-9]{24}$/;
const hostPattern = /^[a-f0-9]{64}$/;
const hash = (value) => createHash('sha256').update(value).digest('hex');

const roomScript = `
local action, input, host = ARGV[1], cjson.decode(ARGV[2]), ARGV[3]
if action == 'create' then
  if redis.call('EXISTS', KEYS[1]) == 1 then return cjson.encode({error='collision'}) end
  redis.call('HSET', KEYS[1], 'room', ARGV[2], 'current', '')
  redis.call('EXPIRE', KEYS[1], ARGV[4])
end
local value = redis.call('HGET', KEYS[1], 'room')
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
  end
  redis.call('HSET', KEYS[1], 'current', input.current)
end
local result = redis.call('HGET', KEYS[1], 'current')
return cjson.encode({id=room.id,title=room.title,current=result,expiresAt=room.expiresAt})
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
  const admin = process.env.POLL_ADMIN_KEY;
  if (!url || !token || !admin) return fail(503, 'Live poll rooms are not configured.');
  let id = req.query?.id;
  let action = 'read';
  let host = '';
  let payload = {};
  if (req.method === 'POST') {
    const key = req.headers['x-poll-admin'];
    if (typeof key !== 'string' || key.length > 128 ||
        !timingSafeEqual(Buffer.from(hash(key)), Buffer.from(hash(admin)))) {
      return fail(401, 'Instructor access is required.');
    }
    const { title, polls } = bodyOf(req) || {};
    if (typeof title !== 'string' || !title.trim() || title.length > 100 ||
        !Array.isArray(polls) || polls.length === 0 || polls.length > 25 ||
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
        action, JSON.stringify(payload), host ? hash(host) : '', ttl]),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return fail(503, 'The room connection is unavailable.');
    const data = await response.json();
    const result = JSON.parse(data.result);
    if (result.error === 'missing') return fail(404, 'This room has expired or does not exist.');
    if (result.error === 'unauthorized') return fail(403, 'Instructor access is required.');
    if (result.error === 'invalid_poll') return fail(400, 'This poll does not belong to the room.');
    if (result.error) return fail(503, 'Please try again.');
    return res.status(action === 'create' ? 201 : 200).json(action === 'create' ? { ...result, hostToken: host } : result);
  } catch {
    return fail(503, 'The room connection is unavailable.');
  }
}
