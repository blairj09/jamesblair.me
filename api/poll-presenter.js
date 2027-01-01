import { isAdmin } from './poll-admin.js';
import { checkKey, instructorKeys } from './_admin-auth.js';
import { LEADERBOARD_LUA } from './_leaderboard.js';
import { TEXT_LUA } from './_text-answers.js';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const origin = 'https://www.jamesblair.me';
const roomPage = origin + '/stat-121/polls/room/';
const cookieName = '__Host-stat121-presenter';
const loginLifetime = 12 * 60 * 60;
const sessionLifetime = 8 * 60 * 60;
const roomIdPattern = /^[a-f0-9]{24}$/;
const codePattern = /^[a-f0-9]{36}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const slugPattern = /^[a-z0-9-]{1,50}$/;
const maxPolls = 40;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const same = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  a.length < 512 && timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

const presenterScript = LEADERBOARD_LUA + TEXT_LUA + `
local action, roomId, input = ARGV[1], ARGV[2], cjson.decode(ARGV[3])
local roomKey = 'stat121:room:' .. roomId
local configKey = KEYS[1]
local roomValue = redis.call('HGET', roomKey, 'room')
if not roomValue then return cjson.encode({error='missing'}) end
local room = cjson.decode(roomValue)
local function pollKey(pollId) return 'stat121:poll:' .. pollId end
local function pollData(pollId)
  local value = redis.call('HGET', pollKey(pollId), 'meta')
  if value then return cjson.decode(value) end
end
local function savePoll(poll)
  redis.call('HSET', pollKey(poll.id), 'meta', cjson.encode(poll))
end
local function publicPoll(poll)
  return {
    open=poll.open, revealed=poll.revealed,
    total=tonumber(redis.call('HGET', pollKey(poll.id), 'total') or '0')
  }
end
if action == 'provision' then
  if room.hostHash ~= input.roomHash then return cjson.encode({error='unauthorized'}) end
  local verified = {}
  for slug, provided in pairs(input.polls) do
    local member = false
    for _, pollId in ipairs(room.polls) do
      if pollId == provided.id then member = true end
    end
    local poll = member and pollData(provided.id)
    if not poll or poll.hostHash ~= provided.hostHash then return cjson.encode({error='unauthorized'}) end
    verified[slug] = provided.id
  end
  local remaining = redis.call('TTL', roomKey)
  if remaining < 1 then return cjson.encode({error='missing'}) end
  for slide, slug in pairs(input.follow or {}) do
    if verified[slug] then verified['~' .. slide] = slug end
  end
  redis.call('SET', configKey, cjson.encode(verified), 'EX', remaining)
  if type(input.deck) == 'string' then redis.call('SET', configKey .. ':deck', input.deck, 'EX', remaining)
  else redis.call('DEL', configKey .. ':deck') end
  redis.call('SET', configKey .. ':login:' .. input.codeHash, '1', 'EX', math.min(input.loginLifetime, remaining))
  return cjson.encode({ready=true})
end
local configRaw = redis.call('GET', configKey)
if not configRaw then return cjson.encode({error='missing'}) end
if action == 'signin' then
  return cjson.encode({accepted=(redis.call('DEL', configKey .. ':login:' .. input.codeHash) == 1)})
end
local config = cjson.decode(configRaw)
local current = redis.call('HGET', roomKey, 'current')
if action == 'slide' then
  local pollSlug = config['~' .. input.slug] or input.slug
  local target = config[pollSlug] or ''
  local poll = target ~= '' and pollData(target)
  if target ~= '' and not poll then return cjson.encode({error='missing'}) end
  if target ~= current then
    local previous = current ~= '' and pollData(current)
    if previous then
      previous.open = false
      savePoll(previous)
    end
    if poll then
      showPoll(poll, tonumber(input.now))
      if not poll.revealed then poll.open = true end
      savePoll(poll)
    end
    redis.call('HSET', roomKey, 'current', target)
  end
  return cjson.encode({current=target, pollSlug=(target ~= '' and pollSlug or '')})
end
if action == 'results' then
  local target = config[input.slug]
  local poll = target and pollData(target)
  if not poll then return cjson.encode({error='missing'}) end
  local result = publicPoll(poll)
  result.question, result.type, result.display = poll.question, poll.type or 'choice', poll.display or 'bars'
  if poll.type == 'text' then
    result.words = textWords(pollKey(poll.id), false)
    return cjson.encode(result)
  end
  local counts = {}
  for i = 0, #poll.options - 1 do
    counts[i + 1] = tonumber(redis.call('HGET', pollKey(poll.id), 'c:' .. i) or '0')
  end
  result.counts, result.options = counts, poll.options
  if type(poll.correct) == 'number' then result.correct = poll.correct end
  return cjson.encode(result)
end
if action == 'control' then
  local target = config[input.slug]
  if target == nil or target ~= current then return cjson.encode({error='stale'}) end
  local poll = pollData(target)
  if not poll then return cjson.encode({error='missing'}) end
  if input.operation == 'open' then
    poll.open, poll.revealed = true, false
  elseif input.operation == 'display' then
    if poll.type == 'text' then poll.display = input.display end
  else
    poll.open, poll.revealed = false, true
    settle(pollKey(poll.id), poll)
  end
  savePoll(poll)
  return cjson.encode(publicPoll(poll))
end
return cjson.encode({error='invalid'})
`;

// A review deck's polls: slide id -> { id, hostToken } for each slide that has
// a poll. `follow` maps extra slides (such as an answer slide) to a poll slide,
// so the class stays on that question.
function validPolls(polls) {
  if (!polls || typeof polls !== 'object' || Array.isArray(polls)) return false;
  const slugs = Object.keys(polls);
  return slugs.length > 0 && slugs.length <= maxPolls &&
    slugs.every((slug) => slugPattern.test(slug) && matches(roomIdPattern, polls[slug]?.id) &&
      matches(tokenPattern, polls[slug]?.hostToken)) &&
    new Set(slugs.map((slug) => polls[slug].id)).size === slugs.length;
}

function validFollow(follow, polls) {
  if (follow === undefined) return true;
  if (!follow || typeof follow !== 'object' || Array.isArray(follow)) return false;
  const pairs = Object.entries(follow);
  return pairs.length <= 60 && pairs.every(([slide, slug]) =>
    slugPattern.test(slide) && !Object.hasOwn(polls, slide) && Object.hasOwn(polls, slug));
}

function readBody(req, limit = 6500) {
  const input = req.body;
  if (!input || (typeof input !== 'string' && typeof input !== 'object')) return {};
  try {
    const raw = typeof input === 'string' ? input : JSON.stringify(input);
    if (raw.length > limit) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sign(value, secret) {
  return createHmac('sha256', secret).update('stat121-presenter\0' + value).digest('base64url');
}

function deckKey(secret) {
  return createHmac('sha256', secret).update('stat121-private-presenter-deck').digest();
}

function sealDeck(deck, room, secret) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deckKey(secret), nonce);
  cipher.setAAD(Buffer.from(room));
  const encrypted = Buffer.concat([cipher.update(deck, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function openDeck(deck, room, secret) {
  const packed = Buffer.from(deck, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', deckKey(secret), packed.subarray(0, 12));
  decipher.setAAD(Buffer.from(room));
  decipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
}

async function redisCommand(url, token, command) {
  const response = await fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(command), signal: AbortSignal.timeout(7500),
  });
  if (!response.ok) throw new Error('Storage unavailable');
  const data = await response.json();
  if (data.error) throw new Error('Storage command failed');
  return data.result;
}

function newCookie(room, secret) {
  const value = room + '.' + String(Math.floor(Date.now() / 1000) + sessionLifetime);
  return `${cookieName}=${value}.${sign(value, secret)}; Path=/; Max-Age=${sessionLifetime}; Secure; HttpOnly; SameSite=Strict`;
}

function canPresent(req, room, secret) {
  if (isAdmin(req, secret)) return true;
  const pair = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + '='));
  if (!pair) return false;
  const [claimed, expires, signature, extra] = pair.slice(cookieName.length + 1).split('.');
  return extra === undefined && claimed === room && /^\d{10}$/.test(expires || '') &&
    Number(expires) > Math.floor(Date.now() / 1000) &&
    same(signature, sign(claimed + '.' + expires, secret));
}

function page(res, html) {
  const nonce = randomBytes(18).toString('base64url');
  res.setHeader('Content-Security-Policy',
    `default-src 'self'; base-uri 'none'; object-src 'none'; frame-src 'self' https://rconnect.byu.edu; frame-ancestors 'none'; form-action 'self'; script-src 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'nonce-${nonce}'; font-src 'self' https://fonts.gstatic.com; connect-src 'self'`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Every inline or linked script and style in the deck gets this response's nonce.
  return res.status(200).send(html.replace(/<(script|style)(?=[\s>])/g, '<$1 nonce="' + nonce + '"'));
}

const signinPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>STAT 121 Instructor Sign-In</title>
<style>
:root{color-scheme:dark;font-family:Archivo,Arial,sans-serif;color:#f3f3e9;background:#24251f}
body{margin:0;display:grid;min-height:100svh;place-items:center;padding:1rem;box-sizing:border-box}
main{width:min(100%,30rem);border-top:4px solid #e8ed62;padding-top:1rem}
h1{font-size:clamp(2.3rem,7vw,4rem);line-height:1;letter-spacing:-.04em;margin:.5rem 0 1rem}
p,label{line-height:1.45} label{display:block;margin:1.2rem 0 .4rem} p{color:#d3d6bb}
input,button{font:inherit;box-sizing:border-box;width:100%;padding:.7rem;background:#353a22;color:inherit;border:1px solid #9eab55}
button{margin-top:.75rem;background:#e8ed62;color:#24251f;cursor:pointer;font-weight:750}
button:disabled{opacity:.5} a{color:#e8ed62} input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #e8ed62;outline-offset:4px}
</style>
</head>
<body>
<main>
<p>STAT 121 · Final review</p>
<h1>Instructor sign-in</h1>
<p>Use your private one-time link or enter the sign-in code. Open it on the computer you’ll use to present.</p>
<form id="signin">
<label for="code">Sign-in code</label>
<input type="password" id="code" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" required maxlength="36">
<button type="submit" id="submit">Start presenting</button>
</form>
<p id="message" role="status"></p>
<a id="student" href="/stat-121/polls/">Student voting</a>
</main>
<script>
const room = new URLSearchParams(location.search).get('room');
const form = document.querySelector('#signin');
const field = document.querySelector('#code');
const message = document.querySelector('#message');
const button = document.querySelector('#submit');
if (/^[a-f0-9]{24}$/.test(room || '')) {
  document.querySelector('#student').href = '/stat-121/polls/room/?room=' + room;
  const match = new URLSearchParams(location.hash.slice(1)).get('code');
  if (match && /^[a-f0-9]{36}$/.test(match)) field.value = match;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    message.textContent = 'Signing in…';
    try {
      const response = await fetch('/api/poll-presenter/?action=signin&room=' + room, {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({code:field.value.trim()}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to sign in.');
      location.replace(location.pathname + '?room=' + room);
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
    }
  });
} else {
  form.hidden = true;
  message.textContent = 'Open the private instructor link for your review room.';
}
</script>
</body>
</html>`;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const fail = (status, error) => res.status(status).json({ error });
  const room = req.query?.room;
  const action = req.query?.action;
  const secret = process.env.POLL_ADMIN_KEY;
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (req.method === 'GET' && !action) {
    const authorized = secret && typeof room === 'string' && roomIdPattern.test(room) && canPresent(req, room, secret);
    if (!authorized) return page(res, signinPage);
    try {
      const deck = await redisCommand(redisUrl, redisToken, ['GET', 'stat121:presenter:' + room + ':deck']);
      if (!deck) return fail(404, 'This presenter deck has expired or is unavailable.');
      return page(res, openDeck(deck, room, secret));
    } catch {
      return fail(503, 'The presenter could not load the private deck.');
    }
  }
  if (req.method !== 'POST') return fail(405, 'Method not allowed.');
  if (!secret || !redisUrl || !redisToken) return fail(503, 'Instructor controls are temporarily unavailable.');
  if (typeof room !== 'string' || !roomIdPattern.test(room)) return fail(400, 'Invalid room.');
  if (action !== 'provision' && req.headers.origin !== origin) return fail(403, 'Open the instructor page on jamesblair.me.');
  const input = readBody(req, action === 'provision' ? 180000 : 6500);
  let data;
  if (action === 'provision') {
    const checked = await checkKey(req, req.headers['x-poll-admin'], instructorKeys());
    if (checked === 'locked') return fail(429, 'Too many wrong keys. Try again in 15 minutes.');
    if (checked !== 'ok') return fail(403, 'Instructor access is required.');
    if (!matches(tokenPattern, input.roomToken) || !matches(codePattern, input.code) ||
        // A public deck (already on the site) sends no copy; a private one is stored sealed.
        (input.deck !== undefined && (typeof input.deck !== 'string' || !/^<!doctype html>/i.test(input.deck) ||
          !(input.deck.includes('id="live-panel"') || input.deck.includes('/stat-121/polls/live-deck.js')))) ||
        !validPolls(input.polls) || !validFollow(input.follow, input.polls)) {
      return fail(400, 'Invalid presenter room configuration.');
    }
    data = {
      codeHash: hash(input.code), roomHash: hash(input.roomToken), loginLifetime,
      deck: input.deck === undefined ? undefined : sealDeck(input.deck, room, secret),
      follow: input.follow || {},
      polls: Object.fromEntries(Object.keys(input.polls).map((slug) => [slug, {
        id: input.polls[slug].id, hostHash: hash(input.polls[slug].hostToken),
      }])),
    };
  } else if (action === 'signin') {
    if (typeof input.code !== 'string' || !codePattern.test(input.code)) return fail(403, 'This code is invalid, expired, or already used.');
    data = { codeHash: hash(input.code) };
  } else {
    if (!canPresent(req, room, secret)) return fail(403, 'Sign in to control this room.');
    if (action === 'signout') {
      res.setHeader('Set-Cookie', cookieName + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict');
      return res.status(200).json({ ready: true });
    }
    if (action === 'slide') {
      if (typeof input.slide !== 'string' || !slugPattern.test(input.slide)) return fail(400, 'Invalid slide.');
      data = { slug: input.slide, now: Date.now() };
    } else if (action === 'results') {
      if (typeof input.poll !== 'string' || !slugPattern.test(input.poll)) return fail(400, 'Invalid poll.');
      data = { slug: input.poll };
    } else if (action === 'control') {
      if (typeof input.poll !== 'string' || !slugPattern.test(input.poll) || !['open', 'reveal', 'display'].includes(input.operation) ||
          (input.operation === 'display' && !['bars', 'cloud'].includes(input.display))) return fail(400, 'Invalid poll control.');
      data = { slug: input.poll, operation: input.operation, display: input.display };
    } else {
      return fail(400, 'Unknown instructor action.');
    }
  }
  try {
    const result = await redisCommand(redisUrl, redisToken, ['EVAL', presenterScript, 1,
      'stat121:presenter:' + room, action, room, JSON.stringify(data)]);
    const response = JSON.parse(result);
    if (action === 'signin') {
      if (!response.accepted) return fail(403, 'This code is invalid, expired, or already used.');
      res.setHeader('Set-Cookie', newCookie(room, secret));
      return res.status(200).json({ ready: true });
    }
    if (response.error === 'missing') return fail(404, 'This presenter room has expired or is unavailable.');
    if (response.error === 'unauthorized') return fail(403, 'Unable to authorize this presenter room.');
    if (response.error === 'stale') return fail(409, 'The class has moved to a different poll.');
    if (response.error) return fail(400, 'Invalid presenter request.');
    if (action === 'slide') {
      response.student = roomPage + '?room=' + room;
      response.projector = response.student + '&view=projector';
    }
    return res.status(200).json(response);
  } catch {
    return fail(503, 'The presenter could not reach live polling.');
  }
}
