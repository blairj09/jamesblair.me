// Display-name rules for the STAT 121 review leaderboard. Names are shown on
// the classroom screen, so they are short, plain, and checked against a word list.

const blocked = [
  'anal', 'anus', 'arse', 'ass', 'bastard', 'bitch', 'blowjob', 'bollock', 'boner', 'boob',
  'butthole', 'chink', 'clit', 'cock', 'coon', 'crap', 'cum', 'cunt', 'damn', 'dick', 'dildo',
  'douche', 'dyke', 'fag', 'fuck', 'fuk', 'goddam', 'hell', 'hitler', 'homo', 'horny', 'jizz',
  'kike', 'milf', 'molest', 'nazi', 'negro', 'nigga', 'nigger', 'nude', 'orgasm', 'penis',
  'piss', 'porn', 'prick', 'pube', 'pussy', 'rape', 'retard', 'scrotum', 'sex', 'shit', 'slut',
  'spic', 'testicle', 'tit', 'twat', 'vagina', 'wank', 'whore', 'wtf', 'stfu', 'kys',
];
// Short entries only match a whole word, so names like "Cassidy" or "Hitchcock" are not blocked.
const wholeWordOnly = new Set(['anal', 'anus', 'arse', 'ass', 'coon', 'crap', 'cum', 'damn', 'fag', 'hell',
  'homo', 'nude', 'sex', 'spic', 'tit', 'wtf', 'stfu', 'kys', 'boob', 'pube', 'cock', 'dick', 'prick']);
const leet = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', '$': 's', '!': 'i' };

const squash = (text) => text.toLowerCase().replace(/[0-9@$!]/g, (c) => leet[c] || c);

// True when text contains a blocked word, including leetspeak, spaced-out
// letters, and repeated letters.
export function isOffensive(text) {
  const plain = squash(text);
  const joined = plain.replace(/[^a-z]/g, '');
  const collapsed = joined.replace(/(.)\1+/g, '$1');
  const words = plain.split(/[^a-z]+/).filter(Boolean);
  return blocked.some((word) => wholeWordOnly.has(word)
    ? words.includes(word) || words.includes(word + 's')
    : joined.includes(word) || collapsed.includes(word));
}

export function cleanName(value) {
  if (typeof value !== 'string') return { error: 'Enter a display name.' };
  const name = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 20) return { error: 'Use 2 to 20 characters.' };
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .'_-]*$/u.test(name)) {
    return { error: 'Use letters, numbers, spaces, and . \' _ - only.' };
  }
  if (isOffensive(name)) return { error: 'Please choose a different name.' };
  return { name, key: name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || squash(name).replace(/[^a-z]/g, '') };
}
