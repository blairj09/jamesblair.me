// Free-text polls. Each student sends one short answer. Answers that match
// (ignoring case, spacing, and punctuation) are grouped into one entry in the
// class's bar chart or word cloud, and the instructor can hide any entry.
import { isOffensive } from './_poll-names.js';

export const MAX_ANSWER = 40;
const CLOUD_SIZE = 60;

export function cleanAnswer(value) {
  if (typeof value !== 'string') return { error: 'Type an answer before submitting.' };
  const text = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!text) return { error: 'Type an answer before submitting.' };
  if (text.length > MAX_ANSWER) return { error: `Keep your answer to ${MAX_ANSWER} characters.` };
  if (/[\p{C}<>]/u.test(text)) return { error: 'Use letters, numbers, and ordinary punctuation only.' };
  if (isOffensive(text)) return { error: 'Please keep answers classroom-friendly.' };
  const key = text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
  if (!key) return { error: 'Use at least one letter or number.' };
  return { text, key };
}

// Poll hash fields for a text poll: v:<voter> the answer's key, a:<voter> the
// answer as that student typed it, w:<key> count,
// d:<key> the first spelling seen (shown to the class), h:<key> hidden by the instructor.
export const TEXT_LUA = `
local function textWords(pollKey, withHidden)
  local fields = redis.call('HGETALL', pollKey)
  local counts, labels, hidden = {}, {}, {}
  for i = 1, #fields, 2 do
    local prefix, word = string.sub(fields[i], 1, 2), string.sub(fields[i], 3)
    if prefix == 'w:' then counts[word] = tonumber(fields[i + 1]) or 0
    elseif prefix == 'd:' then labels[word] = fields[i + 1]
    elseif prefix == 'h:' then hidden[word] = true end
  end
  local list = {}
  for word, count in pairs(counts) do
    if count > 0 and (withHidden or not hidden[word]) then
      table.insert(list, {key=word, text=labels[word] or word, count=count, hidden=hidden[word] == true})
    end
  end
  table.sort(list, function(a, b)
    if a.count ~= b.count then return a.count > b.count end
    return a.key < b.key
  end)
  local limit = withHidden and #list or math.min(#list, ${CLOUD_SIZE})
  local out = {}
  for i = 1, limit do out[i] = list[i] end
  return out
end
local function textAnswer(pollKey, voter)
  return redis.call('HGET', pollKey, 'a:' .. voter) or nil
end
`;

// Poll hash fields that hold responses (votes, counts, points, answer times,
// and text answers). Clearing a poll's votes removes all of them.
export const RESPONSE_LUA = `
local responsePrefixes = {['v:']=true, ['c:']=true, ['p:']=true, ['w:']=true, ['d:']=true, ['h:']=true, ['a:']=true}
local function responseField(field)
  return responsePrefixes[string.sub(field, 1, 2)] or string.sub(field, 1, 3) == 'ms:'
end
`;
