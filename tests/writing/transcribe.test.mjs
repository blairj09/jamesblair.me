import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { complete } from '../../api/_openrouter.js';
import writing from '../../api/writing.js';
import { sessionCookie } from '../../api/_admin-auth.js';

const realFetch = globalThis.fetch;
const saved = { ...process.env };
let sent, replies;
const answer = (content, finish_reason = 'stop') => ({ choices: [{ finish_reason, message: { content } }] });

beforeEach(() => {
  sent = [];
  Object.assign(process.env, { OPENROUTER_API_KEY: 'desk-key', ADMIN_KEY: 'test-admin-key-that-is-long-enough-1234567890' });
  delete process.env.WRITING_MODEL;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    sent.push({ key: init.headers.Authorization, body: JSON.parse(init.body) });
    const { status = 200, body } = replies.shift();
    return new Response(JSON.stringify(body), { status });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
  Object.assign(process.env, saved);
});

// A PNG header is all imageSize reads: 1000 x 2000 pixels.
const png = Buffer.alloc(24);
png.set([0x89, 0x50]); png.writeUInt32BE(1000, 16); png.writeUInt32BE(2000, 20);
const page = 'data:image/png;base64,' + png.toString('base64');
const transcript = (box) => JSON.stringify({ title: 'By hand', pages: [{ lines: [{ text: 'Hello', new_paragraph: false, box }] }] });

async function transcribe() {
  const out = {};
  const res = { setHeader() {}, status(s) { out.status = s; return res; }, json(b) { out.body = b; return res; } };
  await writing({ method: 'POST', query: { action: 'transcribe' }, body: { pages: [page] },
    headers: { host: 'www.jamesblair.me', origin: 'https://www.jamesblair.me', cookie: sessionCookie('key').split(';')[0] } }, res);
  return out;
}

test('pages go out as images with a strict schema, and pixel boxes become fractions', async () => {
  replies = [{ body: answer(transcript([100, 200, 500, 400])) }];
  const { status, body } = await transcribe();
  assert.equal(status, 200);
  assert.deepEqual(body, { title: 'By hand', pages: ['Hello'], layout: [[[0.1, 0.1, 0.5, 0.2]]] });
  assert.equal(sent[0].key, 'Bearer desk-key');
  assert.equal(sent[0].body.model, 'anthropic/claude-haiku-5.5');
  assert.equal(sent[0].body.messages[0].content[1].image_url.url, page);
  assert.equal(sent[0].body.response_format.json_schema.strict, true);
  assert.deepEqual(sent[0].body.provider, { data_collection: 'deny', require_parameters: true });
});

test('an open-weight model is asked for, and read on, a 0 to 1000 scale', async () => {
  process.env.WRITING_MODEL = 'qwen/qwen4-35b-a3b';
  replies = [{ body: answer(transcript([100, 200, 500, 400])) }];
  const { body } = await transcribe();
  assert.match(sent[0].body.messages[0].content.at(-1).text, /0 to 1000 across/);
  assert.deepEqual(body.layout, [[[0.1, 0.2, 0.5, 0.4]]]);
});

test('cut-off and garbled answers are reported plainly', async () => {
  replies = [{ body: answer('{"title":', 'length') }, { body: answer('not json') }];
  assert.equal((await transcribe()).status, 413);
  assert.equal((await transcribe()).status, 502);
});

test('a busy provider is retried, a spent key is not', async () => {
  replies = [{ status: 503, body: { error: { code: 503, message: 'busy' } } }, { body: { error: { code: 502, message: 'provider died' } } }, { body: answer('ok') }];
  assert.equal((await complete({ apiKey: 'k', model: 'm', messages: [] })).text, 'ok');
  assert.equal(sent.length, 3);
  replies = [{ status: 402, body: { error: { code: 402, message: 'key limit' } } }];
  await assert.rejects(complete({ apiKey: 'k', model: 'm', messages: [] }), { status: 402 });
  assert.equal(sent.length, 4);
});
