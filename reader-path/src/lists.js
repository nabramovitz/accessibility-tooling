// Checks on the page as loaded, measured in the default layout (before the
// views change it): text blocks that may fail 1.4.8 (line length over 80
// characters, line height under 1.5, justified text), pictures that may
// hold text (1.4.5, 1.4.9), flashes (2.3.2), long text with no heading
// (2.4.10) and fields with no help (3.3.5). Never a fail: what is found is a
// question for a person (a proposal), and a page where nothing is found
// passes. The text and picture measures are run notes too: the count, then
// the elements grouped by name, the largest group first, each with its
// measured value. Elements inside shadow roots are not measured.
import { addCheck } from './axe.js';
import { addProposal } from './proposals.js';
import { walk } from './generate.js';
import { RUNNING } from './views.js';

const MAX_GROUPS = 10;
const WIDE = 3;
// A picture smaller than this, in px, holds no text to read.
const TINY = 24;
// About 250 words.
const LONG_TEXT = 1500;
// Three flashes are three pairs of opposite changes.
const MAX_CHANGES = 6;
const FLASH_WATCH = 1200;
const MAX_FIELDS = 10;

// The person's lines for the report.
export const LIST_LINES = {
  'list-text': { review: 'Needs a person: look at the text blocks named in the run notes (line over 80 characters, line height under 1.5, justified); the tool does not decide' },
  'list-images': { review: 'Needs a person: look at the images named in the run notes and the proposals; is there text in them?' },
  'list-images-enhanced': { review: 'Needs a person: look at the images named in the run notes and the proposals; is there text in them (AAA: only a logo may hold text)?' },
  'list-flash': { review: 'Needs a person: the picture changes often with no action (see the proposals); does it flash more than three times in a second?' },
  'list-headings': { review: 'Needs a person: a long text has no heading between its parts (see the proposals)' },
  'list-help': { review: 'Needs a person: some fields have a label and no other help (see the proposals)' },
};

// Runs in the page. Returns, for each measure, the elements found as
// [name, value].
// A text block is a visible element that is not inline and has a text node
// of its own. Characters per line are estimated: the width of the content
// box over the average width of a letter in the element's font, taken from
// a canvas; a block counts for line length only if its own text is longer
// than 80 characters, as a shorter text has no longer line. The line
// height 'normal' is taken as 1.2 times the font size. Line height and
// justify count only for text that wraps (a box of two lines or more).
const MEASURE = `(() => {
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.classList[0] ? '.' + e.classList[0] : '');
  const shown = (e, cs) => cs.display !== 'none' && cs.visibility !== 'hidden' && e.getClientRects().length > 0;
  const own = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\\s+/g, ' ').trim();
  const px = (b) => Math.round(b.width) + ' × ' + Math.round(b.height) + ' px';
  const big = (b) => b.width >= ${TINY} && b.height >= ${TINY};
  const ctx = document.createElement('canvas').getContext('2d');
  const out = { long: [], tight: [], justified: [], images: [], backgrounds: [], pictures: [], texts: [], fields: [] };
  for (const e of document.body.querySelectorAll('*')) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TEXTAREA)$/.test(e.tagName)) continue;
    const cs = getComputedStyle(e);
    if (!shown(e, cs)) continue;
    const text = own(e);
    const box = e.getBoundingClientRect();
    if (e.tagName === 'IMG') {
      const src = e.currentSrc || e.src || '';
      const raster = src && !/^data:image\\/svg|\\.svg([?#]|$)/i.test(src);
      if (raster && box.height > 0 && box.width > ${WIDE} * box.height) out.images.push([name(e), px(box)]);
      if (raster && big(box)) out.pictures.push([name(e), px(box)]);
    } else if (e.tagName === 'CANVAS') {
      if (big(box)) out.pictures.push([name(e), px(box)]);
    } else if (!text && /url\\(/.test(cs.backgroundImage) && box.width > 0 && box.height > 0) {
      out.backgrounds.push([name(e)]);
      if (big(box) && !/url\\("?(data:image\\/svg|[^")]*\\.svg)/i.test(cs.backgroundImage)) out.pictures.push([name(e), px(box)]);
    }
    if (!text || cs.display.startsWith('inline')) continue;
    const size = parseFloat(cs.fontSize);
    const lh = cs.lineHeight === 'normal' ? 1.2 * size : parseFloat(cs.lineHeight);
    const wraps = box.height >= 1.9 * lh;
    ctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + size + 'px ' + cs.fontFamily;
    const letters = 'abcdefghijklmnopqrstuvwxyz ';
    const avg = ctx.measureText(letters).width / letters.length;
    const content = box.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (text.length > 80 && avg > 0 && content / avg > 80) out.long.push([name(e), Math.round(content / avg)]);
    if (wraps && lh < 1.5 * size) out.tight.push([name(e), Math.round((lh / size) * 100) / 100]);
    if (wraps && cs.textAlign === 'justify') out.justified.push([name(e)]);
  }
  // Text to read (paragraphs, list items), added up between headings.
  let run = 0, from = '';
  const close = () => { if (run > ${LONG_TEXT}) out.texts.push([from.slice(0, 60), run]); run = 0; from = ''; };
  for (const e of (document.querySelector('main,[role=main]') || document.body).querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading],p,li,dd,blockquote')) {
    if (!shown(e, getComputedStyle(e))) continue;
    if (e.matches('h1,h2,h3,h4,h5,h6,[role=heading]')) { close(); continue; }
    if (e.closest('nav,[role=navigation],table,form,button,[aria-hidden=true]')) continue;
    const t = e.matches('p') || !e.querySelector('p') ? [...e.childNodes].filter((n) => n.nodeType === 3 || /^(A|B|I|EM|STRONG|CODE|SPAN)$/.test(n.nodeName)).map((n) => n.textContent).join('').replace(/\\s+/g, ' ').trim() : '';
    if (t && !from) from = t;
    run += t.length;
  }
  close();
  // Fields to type in, with no help but their label.
  const said = (ids) => (ids || '').split(/\\s+/).some((id) => id && document.getElementById(id)?.textContent.trim());
  for (const e of document.querySelectorAll('input:not([type]),input[type=text],input[type=email],input[type=url],input[type=tel],input[type=number],input[type=password],input[type=date],input[type=time],input[type=datetime-local],textarea')) {
    if (!shown(e, getComputedStyle(e)) || e.disabled || e.readOnly || e.closest('[role=search]')) continue;
    if (said(e.getAttribute('aria-describedby')) || e.getAttribute('aria-description') || e.title || e.placeholder) continue;
    const label = e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(/\\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim() || [...e.labels || []].map((l) => l.textContent).join(' ');
    out.fields.push([label.replace(/\\s+/g, ' ').trim().slice(0, 80)]);
  }
  return out;
})()`;

const range = (v) => (Math.min(...v) === Math.max(...v) ? `${v[0]}` : `${Math.min(...v)} to ${Math.max(...v)}`);
// [kind, the start of the note, the unit, the words for a group's values]
const MEASURES = [
  ['long', '1.4.8 lines over 80 characters', 'text block', (v) => `about ${Math.max(...v)} characters a line`],
  ['tight', '1.4.8 line height under 1.5', 'text block', (v) => `line height ${range(v)}`],
  ['justified', '1.4.8 justified text', 'text block'],
  ['images', '1.4.5, 1.4.9 raster images more than 3 times as wide as high', 'image', (v) => v[0]],
  ['backgrounds', '1.4.5, 1.4.9 background images on elements with no text', 'element'],
];

const grouped = (found) => {
  const groups = new Map();
  for (const [name, value] of found) (groups.get(name) ?? groups.set(name, []).get(name)).push(value);
  return [...groups].sort((a, b) => b[1].length - a[1].length);
};

// One note: "<measure>: none", or "<measure>: <n> <units>: <name> ×<count>
// (<value>), ..." with the largest groups first, then the page order.
function line([, start, unit, words], found) {
  if (!found.length) return `${start}: none`;
  const sorted = grouped(found);
  const parts = sorted.slice(0, MAX_GROUPS).map(([name, v]) => `${name}${v.length > 1 ? ` ×${v.length}` : ''}${words ? ` (${words(v)})` : ''}`);
  if (sorted.length > MAX_GROUPS) parts.push(`and ${sorted.length - MAX_GROUPS} more`);
  return `${start}: ${found.length} ${unit}${found.length > 1 ? 's' : ''}: ${parts.join(', ')}`;
}

// How many times the picture changed, with no action. Chromium sends a
// frame for each change, and one for the start.
async function changes(cdp) {
  let n = 0;
  const frame = (f) => { n++; cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); };
  cdp.on('Page.screencastFrame', frame);
  try {
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 64, maxHeight: 64 });
    await new Promise((r) => setTimeout(r, FLASH_WATCH));
    await cdp.send('Page.stopScreencast');
  } finally { cdp.off('Page.screencastFrame', frame); }
  return Math.round((Math.max(0, n - 1) * 1000) / FLASH_WATCH);
}

export async function lists(cdp, root, model, notes) {
  const measured = async () => (await cdp.send('Runtime.evaluate', { expression: MEASURE, returnByValue: true })).result.value;
  const f = await measured() || { long: [], tight: [], justified: [], images: [], backgrounds: [], pictures: [], texts: [], fields: [] };
  for (const m of MEASURES) notes.push(line(m, f[m[0]]));
  // The page itself: with no title in the key, one answer holds for each page.
  const page = { id: root.id, role: 'page', name: '' };
  const ask = (sc, rule, list) => {
    addCheck(model.checks, sc, list.length ? 'review' : 'pass', rule);
    for (const [text, say, propose, node = page] of list) addProposal(model, node, { sc, rule, text, say, propose });
  };
  ask('1.4.8', 'list-text', MEASURES.slice(0, 3).filter(([kind]) => f[kind].length).map((m) => {
    const said = line(m, f[m[0]]).replace('1.4.8 ', '');
    return [m[0], `${said[0].toUpperCase()}${said.slice(1)} (AAA)`, 'Lines of at most 80 characters, line height 1.5 or more, no justified text, or a way to get them'];
  }));
  const pictures = grouped(f.pictures).slice(0, MAX_GROUPS).map(([name, v]) => [name, `Is there text in the picture ${name} (${v[0]})? A logo may hold text`, 'Write the text as text']);
  ask('1.4.5', 'list-images', pictures);
  ask('1.4.9', 'list-images-enhanced', pictures);
  const n = await changes(cdp);
  const moving = n > MAX_CHANGES ? [...new Set((await cdp.send('Runtime.evaluate', { expression: RUNNING, returnByValue: true })).result.value ?? [])].slice(0, MAX_GROUPS) : [];
  ask('2.3.2', 'list-flash', n > MAX_CHANGES ? [['', `With no action the picture changed ${n} times in a second${moving.length ? ` (${moving.join(', ')})` : ''}: does it flash more than three times? (AAA)`, 'Nothing flashes more than three times in a second']] : []);
  ask('2.4.10', 'list-headings', f.texts.map(([from, chars]) => [from, `About ${chars} characters of text with no heading between, from "${from}" (AAA)`, 'A heading for each part of a long text']));
  const place = (label) => { let at; walk(root, (x) => { if (!at && x.name === label && /box|spinbutton|Date|Time/i.test(x.role)) at = x; }); return at; };
  ask('3.3.5', 'list-help', [...new Set(f.fields.map(([label]) => label))].slice(0, MAX_FIELDS).map((label) => ['', `The field "${label}" has a label and no other help: is the label enough? (AAA)`, 'Say beside the field what it takes, or link to help', place(label) ?? { ...page, name: label }]));
}
