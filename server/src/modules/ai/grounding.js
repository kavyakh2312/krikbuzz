/** Checks that generated text adds no number or name that the source facts lack. */
const WORDS = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, century: 100,
  double: 2, triple: 3, pair: 2, brace: 2, dozen: 12, 'hat-trick': 3, 'half-century': 50,
};
const WORD_RE = new RegExp(`\\b(${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})\\b`, 'gi');

export function numbersIn(text) {
  const digits = [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const words = [...text.matchAll(WORD_RE)].map((m) => WORDS[m[1].toLowerCase()]);
  return new Set([...digits, ...words]);
}

const properNouns = (text) => {
  const out = [];
  for (const sentence of text.split(/(?<=[.!?:])\s+/)) {
    const words = sentence.match(/[\p{L}\p{N}'’-]+/gu) ?? [];
    words.slice(1).forEach((w) => /^\p{Lu}\p{Ll}/u.test(w) && out.push(w.replace(/['’]s$/, '').toLowerCase()));
  }
  return out;
};

/**
 * True when every number and proper noun in `text` is in `source`.
 * `roster` words are also rejected anywhere (even opening a sentence) unless
 * the source names that player. `mustKeep` lists values that may not be dropped.
 */
export function isGrounded(text, source, { roster = [], mustKeep = [] } = {}) {
  const allowed = numbersIn(source);
  for (const n of numbersIn(text)) if (!allowed.has(n)) return false;
  const sourceWords = new Set((source.toLowerCase().match(/[\p{L}\p{N}'’-]+/gu) ?? []).map((w) => w.replace(/['’]s$/, '')));
  if (properNouns(text).some((w) => !sourceWords.has(w))) return false;
  const lower = text.toLowerCase();
  for (const w of roster) {
    const word = w.toLowerCase();
    if (!sourceWords.has(word) && new RegExp(`\\b${word}\\b`).test(lower)) return false;
  }
  return mustKeep.every((v) => lower.includes(String(v).toLowerCase()));
}

export const rosterWords = (teams) => teams.flatMap((t) => t.players.flatMap((p) => p.name.split(' ')));

/** The words of a text in small letters, without a plural or possessive s. "19th" is a number. */
export const wordsIn = (text) => (text.toLowerCase().replace(/’/g, "'").replace(/(\d)(st|nd|rd|th)\b/g, '$1').match(/\p{L}[\p{L}'-]*/gu) ?? []).map((w) => w.replace(/'s?$/, '').replace(/s$/, ''));
export const list = (words) => new Set(wordsIn(words));

// Words that claim nothing by themselves. Any other word has to be in the fact.
const PLAIN = list(`a an the and as at by for from in of off on to with after before out it its is are was were be been being has have had that this there their they them
who here now right currently so far just only-just moment sitting going gone given away got get taken well hey hi hello folks fan fans cricket you your would
run runs innings total figures score scored scoring coming came claiming completing after proved proves emerged yielding put taking took made making
brilliant superb fine impressive explosive charge attack way`);
// Words that carry a meaning. A rewording may use another of the same group, but never bring one in.
// Without the first ones the sentence would say something else, so those may not be left out either.
const KEPT = [
  "not no nobody none never nothing yet cannot can't without unbeaten", 'need needed required', 'won win triumphed', 'chasing chase',
  'finished concluded ended closed posted', 'conceded leaked', 'level tied', 'each',
].map(list);
const MEANING = [
  ...KEPT, 'top top-scored top-scorer leading led lead highest', 'most', 'pick standout best spearheaded', 'biggest largest', 'last latest', 'first',
  'expensive costliest', 'batting', 'bowling', 'extras', 'partnership stand', 'progress',
].map((x) => (x instanceof Set ? x : list(x)));
export const NUMBER_WORDS = list(Object.keys(WORDS).join(' '));
const UNIT = /^\s*(runs?|balls?|wickets?|overs?|fours?|six(?:es)?|wides?|no-balls?|leg byes?|byes?|extras|an over)\b/i;

/** The names and numbers of a text in the order they come, each number with what it counts. */
function claims(text, names) {
  const found = [];
  const re = new RegExp(`${names.map((n) => `(?<![\\p{L}])${n}(?![\\p{L}])`).concat('\\d+/\\d+', '\\d+(?:\\.\\d+)?', `(?<![\\p{L}-])(?:${Object.keys(WORDS).join('|')})(?![\\p{L}-])`).join('|')}`, 'giu');
  for (const m of text.matchAll(re)) {
    const name = names.find((n) => n.toLowerCase() === m[0].toLowerCase());
    if (name) { found.push({ name }); continue; }
    const unit = UNIT.exec(text.slice(m.index + m[0].length))?.[1].toLowerCase().replace(/^an over$/, 'run').replace(/^six(es)?$/, 'six').replace(/s$/, '') ?? null;
    // "Over 9" is a name for an over, not a count of anything.
    found.push({ value: String(WORDS[m[0].toLowerCase()] ?? m[0]), unit, label: /\bover\s*$/i.test(text.slice(0, m.index)) });
  }
  return found;
}

/**
 * True when `text` says what `fact` says and nothing else: the same names and the same
 * numbers in the same order, each counting the same thing, no meaning lost or turned
 * round, and no other word except ones that claim nothing.
 */
export function rewords(text, fact, { people, teams }) {
  if (/[<>{}\n]|https?:|www\./i.test(text)) return false;
  const [said, known] = [text.replace(/\b(batting charge|bowling attack)\b/gi, ''), fact].map(wordsIn);
  const count = (words, f) => words.filter(f).length;
  for (const group of MEANING) {
    const [mine, theirs] = [said, known].map((words) => count(words, (w) => group.has(w)));
    if (mine > theirs || (KEPT.includes(group) && (theirs > 0) !== (mine > 0))) return false;
    if (group === KEPT[0] && mine !== theirs) return false;
  }
  // Each word of the fact only as often as the fact has it, or a second sentence could be built from them.
  const spare = [...known];
  const fromFact = (w) => { const i = spare.indexOf(w); if (i >= 0) spare.splice(i, 1); return i >= 0; };
  if (!said.every((w) => PLAIN.has(w) || NUMBER_WORDS.has(w) || fromFact(w) || (!known.includes(w) && MEANING.some((g) => g.has(w))))) return false;
  const names = [...people, ...teams].filter((n) => fact.includes(n)).sort((a, b) => b.length - a.length);
  const [mine, theirs] = [claims(text, names), claims(fact, names)];
  const same = (f) => { const [a, b] = [mine, theirs].map((c) => c.filter(f)); return a.length === b.length && a.every((x, i) => x.name === b[i].name && x.value === b[i].value); };
  if (!same((x) => x.name) || !same((x) => x.value)) return false;
  // With two people, or two teams, it matters which number stands beside which name.
  const several = [people, teams].some((kind) => new Set(theirs.filter((x) => kind.includes(x.name)).map((x) => x.name)).size > 1);
  if (several && !same(() => true)) return false;
  const counts = theirs.filter((x) => x.value);
  return mine.filter((x) => x.value).every(({ unit }, i) => unit === null || unit === counts[i].unit || (counts[i].unit === null && unit === 'run' && /^\d+$/.test(counts[i].value) && !counts[i].label));
}
