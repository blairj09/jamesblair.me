// Shared Upstash Redis REST access for the API routes (admin sign-in, the AI site
// guide). The polls keep their own copies of this, next to their Lua scripts.
export const storageReady = () => Boolean((process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
  (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN));

export async function redis(command) {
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

// Vercel sets x-forwarded-for itself (a client can't spoof the first entry there).
export const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '')
  .split(',')[0].trim() || 'unknown';
