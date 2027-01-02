// Every AI call on the site goes through OpenRouter's chat completions API, so the
// model is a setting rather than a rewrite: any OpenRouter model ID works.
//
// Providers that store or train on prompts are ruled out, and so are ones that would
// quietly ignore a parameter we depend on, like the JSON schema.
const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export class OpenRouterError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Returns { text, finish }, where finish is stop, length or content_filter.
export async function complete({ apiKey, timeout = 30_000, retries = 2, ...request }) {
  const signal = AbortSignal.timeout(timeout);
  const body = JSON.stringify({ ...request, provider: { data_collection: 'deny', require_parameters: true } });
  for (let attempt = 0; ; attempt++) {
    let error;
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', signal, body, headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' } });
      const data = await r.json().catch(() => ({}));
      // A provider can fail after OpenRouter has already answered 200.
      const choice = data.choices?.[0];
      const failure = data.error || choice?.error;
      if (r.ok && choice && !failure && choice.finish_reason !== 'error') {
        return { text: String(choice.message?.content || '').trim(), finish: choice.finish_reason };
      }
      error = new OpenRouterError(r.ok ? Number(failure?.code) || 502 : r.status, failure?.message || 'No answer came back.');
    } catch (e) {
      error = new OpenRouterError(signal.aborted ? 504 : 502, e.message);
    }
    const retryable = error.status === 429 || error.status >= 500;
    if (!retryable || signal.aborted || attempt >= retries) throw error;
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
  }
}
