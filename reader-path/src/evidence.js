// What a person's answers rest on (acr --base --evidence). For each row a
// person owns: the result of every rule, the open questions (proposal keys)
// and, for the media rows, whether a page has media. The file is
// { version: 1, rows: { "<num>": { answer, evidence } } }; answer is a hash
// of the level and the note, so a changed answer takes the new evidence.
import { createHash } from 'node:crypto';
import { MEDIA_NOTE_ROWS } from './run-checks.js';
import { mediaWords } from './text-purpose.js';

const RANK = ['pass', 'review', 'fail'];

export function readEvidence(text) {
  const bad = (why) => new Error(`not an evidence file (${why})`);
  let d;
  try { d = JSON.parse(text); } catch { throw bad('not JSON'); }
  if (d?.version !== 1) throw bad('not version 1');
  if (!d.rows || typeof d.rows !== 'object' || Array.isArray(d.rows)) throw bad('no rows');
  return d.rows;
}

// The worst result of each rule over the pages. A rule with nothing to
// check says nothing.
function evidenceOf(models, sc) {
  const rules = {};
  for (const m of models) {
    for (const kind of RANK) {
      for (const r of m.checks?.[sc]?.[kind] ?? []) if (RANK.indexOf(kind) >= RANK.indexOf(rules[r])) rules[r] = kind;
    }
  }
  const proposals = [...new Set(models.flatMap((m) => (m.proposals ?? []).filter((p) => p.sc === sc).map((p) => p.key)))].sort();
  return { rules, proposals, ...(MEDIA_NOTE_ROWS.includes(sc) ? { media: models.some((m) => m.media && mediaWords(m.media) !== '') } : {}) };
}

// Asked again: a rule that is worse than before, or no longer fails; a
// question that was not there; media where there was none. A question that
// is gone, a new rule that passes and more pages change no answer.
function changes(was, now, models, sc) {
  const out = [];
  for (const [r, k] of Object.entries(now.rules)) {
    const before = was.rules?.[r];
    if (RANK.indexOf(k) > Math.max(0, RANK.indexOf(before)) || (before === 'fail' && k !== 'fail')) out.push(`${r} ${before ? `was ${before}, now ${k}` : `is new: ${k}`}`);
  }
  const fresh = now.proposals.filter((k) => !was.proposals?.includes(k));
  if (fresh.length) {
    const first = models.flatMap((m) => m.proposals ?? []).find((p) => p.sc === sc && p.key === fresh[0]);
    out.push(`${fresh.length} new proposal${fresh.length === 1 ? '' : 's'}${fresh.length === 1 ? '' : ', the first'}: ${first.say}`);
  }
  if (now.media && was.media === false) out.push('media elements: none before, some now');
  return out;
}

// rows: the person's rows of the base; stored: the rows of the evidence
// file. Returns the rows to store and one line for each row to answer again.
export function checkEvidence(models, rows, stored) {
  const out = {};
  const changed = [];
  for (const row of rows) {
    const num = String(row.num);
    const { level, notes } = row.components?.find?.((c) => c?.adherence)?.adherence ?? {};
    const answer = createHash('sha256').update(`${level}\n${notes ?? ''}`).digest('hex').slice(0, 16);
    const evidence = evidenceOf(models, num);
    const was = Object.hasOwn(stored, num) ? stored[num] : undefined;
    const same = was?.answer === answer;
    const why = same ? changes(was.evidence ?? {}, evidence, models, num) : [];
    if (why.length) changed.push(`base row ${num}: answer it again, its evidence changed: ${why.join('; ')}`);
    // Kept as it was until the person answers again.
    out[num] = same ? was : { answer, evidence };
  }
  return { rows: out, changed };
}
