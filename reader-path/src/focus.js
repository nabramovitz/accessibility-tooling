// Measures at each Tab stop, taken inside the Tab walk, with focus put
// there by the Tab key:
// - 2.4.7: a shot of the stop's box with focus and one after focus has
//   moved on. The same bytes mean that no pixel changed.
// - 2.4.11 / 2.4.12: the share of the box under something fixed or sticky,
//   there by Tab, and again there by Shift+Tab.
// - 2.5.5: is the box 44 x 44 px or more.
// - 2.4.13 and 1.4.11: pixel measures on the same two shots (pixel.js).
import { addCheck } from './axe.js';
import { measurePixels, judgeAppearance, judgeBoundary, NEED } from './pixel.js';

export const MAX_STOPS = 150;
const GRID = 200;
const PAD = 8;
const TARGET = 44;

// The person's lines for the report.
export const FOCUS_LINES = {
  'focus-visible': { review: 'Needs a person: the look with and without focus was not compared at every Tab stop (see the run notes)' },
  'focus-obscured': { review: 'Needs a person: not every Tab stop was checked for content on top of it (see the run notes)' },
  'focus-appearance': { review: 'Needs a person: the size and contrast of the focus indicator are measured from a picture and some Tab stops are inside the margin of error, were not compared, or have an indicator beyond 8 px (see the run notes)' },
  'focus-contrast': { review: 'Needs a person: only the edge of a field and the icon of a button or link at a Tab stop are measured from a picture; other graphics and states are not (see the run notes)' },
  'focus-target': { review: 'Needs a person: a Tab stop under 44 px is in a line of text, a browser control or a control with a label, or not every Tab stop was measured (see the run notes)' },
};

// Runs in the page: how much of `e`'s box in the window shows, as
// { n, hid, by }: points of a grid over the box, the points under an
// element that `over(h)` returns (h: the element hit), and that element
// named. null when no part of the box is in the window.
// NOTE: a grid of about 200 points; content smaller than a grid cell can
// fall between them. A finer grid costs more elementFromPoint calls.
export const SHARE = `((e, over) => {
  const hit = (x, y) => { let h = document.elementFromPoint(x, y);
    while (h && h.shadowRoot && h.shadowRoot.elementFromPoint(x, y) && h.shadowRoot.elementFromPoint(x, y) !== h) h = h.shadowRoot.elementFromPoint(x, y);
    return h; };
  const b = e.getBoundingClientRect();
  const l = Math.max(0, b.left); const t = Math.max(0, b.top); const r = Math.min(innerWidth, b.right); const btm = Math.min(innerHeight, b.bottom);
  if (r <= l || btm <= t) return null;
  const step = Math.max(2, Math.sqrt((r - l) * (btm - t) / ${GRID}));
  let n = 0; let hid = 0; let by = '';
  for (let y = t + step / 2; y < btm; y += step) for (let x = l + step / 2; x < r; x += step) {
    n++;
    const h = hit(x, y);
    const top = h && h !== e && !e.contains(h) ? over(h) : null;
    if (top) { hid++; by ||= top.tagName.toLowerCase() + (top.id ? '#' + top.id : '') + (top.classList[0] ? '.' + top.classList[0] : ''); }
  }
  return { n, hid, by };
})`;

// For a focused element, the function that finds the fixed or sticky
// element a point belongs to; null for one that holds the focused element.
const STAYS = `((e) => (h) => { for (let p = h; p && p !== document.documentElement; p = p.parentElement || (p.getRootNode().host ?? null)) {
    if (p === e || p.contains(e)) return null;
    if (/^(fixed|sticky)$/.test(getComputedStyle(p).position)) return p; } return null; })`;

// The share that shows, in whole percent: 0 only when all of it is hidden,
// 100 only when none of it is.
export const shows = ({ n, hid }) => (hid === n ? 0 : !hid ? 100 : Math.min(99, Math.max(1, Math.round(100 * (n - hid) / n))));

// Runs in the page. `now`: the focused element's box, whether it takes
// text (its caret is hidden in a shot), what of it shows past fixed or
// sticky elements (SHARE), and whether
// a small box is for a person (WCAG exceptions to 2.5.5 the tool cannot
// decide: a link in a line of text, the browser's own control, a label
// that is a part of the target), and `scroll`: the scroll positions of
// the window and of every ancestor. `was`: for each earlier stop in
// `items` ({ id: the number this gave it, scroll, x, y, clip }), null when
// it is gone, { same: true } when nothing scrolled, { clip } when a scroll
// moved it and the clip, moved with it, is in view with nothing on top of
// the stop, else {}.
const STATE = `((items) => {
  const KEY = '__readerPathFocus';
  const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  const scroll = (e) => { const s = [scrollX, scrollY];
    for (let p = e.parentElement || (e.getRootNode().host ?? null); p; p = p.parentElement || (p.getRootNode().host ?? null)) s.push(p.scrollLeft, p.scrollTop);
    return s.join(','); };
  const out = { vw: innerWidth, vh: innerHeight };
  const els = (window[KEY] ||= []);
  const hit = (x, y) => { let h = document.elementFromPoint(x, y);
    while (h && h.shadowRoot && h.shadowRoot.elementFromPoint(x, y) && h.shadowRoot.elementFromPoint(x, y) !== h) h = h.shadowRoot.elementFromPoint(x, y);
    return h; };
  const moved = (e, it) => {
    const b = box(e);
    const c = { x: it.clip.x + b.x - it.x, y: it.clip.y + b.y - it.y, width: it.clip.width, height: it.clip.height };
    // In view: inside the window and inside every ancestor that clips.
    let room = { l: 0, t: 0, r: innerWidth, b: innerHeight };
    for (let p = e.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.overflowX === 'visible' && ps.overflowY === 'visible') continue;
      const r = p.getBoundingClientRect(); const l = r.left + p.clientLeft; const t = r.top + p.clientTop;
      room = { l: Math.max(room.l, l), t: Math.max(room.t, t), r: Math.min(room.r, l + p.clientWidth), b: Math.min(room.b, t + p.clientHeight) };
    }
    if (c.x < room.l - 0.5 || c.y < room.t - 0.5 || c.x + c.width > room.r + 0.5 || c.y + c.height > room.b + 0.5) return {};
    // Nothing on top: the centre and corners of the stop's part in the clip hit the stop.
    const l = Math.max(b.x, c.x) + 1; const t = Math.max(b.y, c.y) + 1;
    const r = Math.min(b.x + b.w, c.x + c.width) - 1; const btm = Math.min(b.y + b.h, c.y + c.height) - 1;
    if (r <= l || btm <= t) return {};
    for (const [x, y] of [[(l + r) / 2, (t + btm) / 2], [l, t], [r, t], [l, btm], [r, btm]]) {
      const h = hit(x, y);
      if (!h || (h !== e && !e.contains(h))) return {};
    }
    return { clip: c };
  };
  out.was = items.map((it) => { const e = els[it.id];
    if (!e || !e.isConnected) return null;
    return scroll(e) === it.scroll ? { same: true } : moved(e, it); });
  let e = document.activeElement;
  while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  if (!e || e === document.body || e.tagName === 'IFRAME') return out;
  out.id = els.push(e) - 1;
  const b = box(e);
  const text = e.isContentEditable || e.tagName === 'TEXTAREA'
    || (e.tagName === 'INPUT' && !/^(button|checkbox|radio|submit|reset|image|range|color|file)$/.test(e.type));
  const share = ${SHARE}(e, ${STAYS}(e));
  const cs = getComputedStyle(e);
  let block = e.parentElement;
  while (block && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
  const inline = cs.display === 'inline' && !!block && block.textContent.trim().length > e.textContent.trim().length;
  const native = ((e.tagName === 'INPUT' && /^(checkbox|radio|range|color|file)$/.test(e.type)) || e.tagName === 'SELECT') && cs.appearance !== 'none';
  const person = inline || native || !!(e.labels && e.labels.length);
  const icon = (e.tagName === 'BUTTON' || e.tagName === 'A' || /^(button|link)$/.test(e.getAttribute('role') || '')) && !e.innerText.trim();
  const kind = (e.tagName === 'INPUT' && text && !e.isContentEditable) || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' ? 'input' : icon ? 'icon' : '';
  // A field with no border can be marked by a line of another element under
  // it: at most 3 px high, about as wide as the field, up to 16 px below
  // it, and at most 4 boxes up, in one that holds no other field.
  const lineOf = () => {
    const FIELDS = 'input:not([type=hidden]), select, textarea';
    let home = e.parentElement;
    for (let up = 0; up < 3 && home && home.parentElement && home.parentElement !== document.body && home.parentElement.querySelectorAll(FIELDS).length === 1; up++) home = home.parentElement;
    if (!home || home.querySelectorAll(FIELDS).length !== 1) return null;
    for (const x of home.querySelectorAll('*')) {
      const r = x.getBoundingClientRect();
      if (x.contains(e) || r.height < 0.5 || r.height > 3 || r.width > b.w * 2 || r.left > b.x + b.w * 0.05 || r.right < b.x + b.w * 0.95) continue;
      if (r.top < b.y + b.h - 3 || r.top > b.y + b.h + 16) continue;
      if (/^(rgba\\(.*, 0\\)|transparent)$/.test(getComputedStyle(x).backgroundColor)) continue;
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    }
    return null;
  };
  const under = kind === 'input' ? lineOf() : null;
  // Or by the border of a box round it, that holds this field only and
  // lies at most 16 px outside it at the left, the top and the bottom (a
  // button in the box can lie at the right).
  const boxOf = () => {
    for (let x = e.parentElement, up = 0; x && x !== document.body && up < 3; x = x.parentElement, up++) {
      const r = x.getBoundingClientRect();
      if (x.querySelectorAll('input:not([type=hidden]), select, textarea').length !== 1 || b.x - r.left > 16 || b.y - r.top > 16 || r.bottom - b.y - b.h > 16) return null;
      const c = getComputedStyle(x);
      if (parseFloat(c.borderTopWidth) && parseFloat(c.borderBottomWidth) && parseFloat(c.borderLeftWidth)) return { x: r.left, y: r.top, w: r.width, h: r.height };
    }
    return null;
  };
  const around = kind === 'input' ? boxOf() : null;
  // Where the outline should be drawn, and what cuts it off: an edge of
  // the window, or an ancestor that scrolls or clips its content.
  const ow = parseFloat(cs.outlineWidth) || 0;
  const grow = cs.outlineStyle !== 'none' && ow ? (parseFloat(cs.outlineOffset) || 0) + ow : 0;
  const ring = { l: b.x - grow, t: b.y - grow, r: b.x + b.w + grow, b: b.y + b.h + grow };
  // A window edge cuts the outline off only where the page cannot scroll
  // further: past the bottom of a long page, a scroll brings it into view.
  const doc = document.scrollingElement || document.documentElement;
  const more = { l: scrollX > 0, t: scrollY > 0, r: scrollX + innerWidth < doc.scrollWidth - 1, b: scrollY + innerHeight < doc.scrollHeight - 1 };
  let cut = ring.l < -0.5 && !more.l ? 'the left edge of the window' : ring.t < -0.5 && !more.t ? 'the top edge of the window'
    : ring.r > innerWidth + 0.5 && !more.r ? 'the right edge of the window' : ring.b > innerHeight + 0.5 && !more.b ? 'the bottom edge of the window' : '';
  for (let p = e.parentElement; !cut && p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const ps = getComputedStyle(p);
    const cx = ps.overflowX !== 'visible'; const cy = ps.overflowY !== 'visible';
    if (!cx && !cy) continue;
    const r = p.getBoundingClientRect(); const l = r.left + p.clientLeft; const t = r.top + p.clientTop;
    if ((cx && (ring.l < l - 0.5 || ring.r > l + p.clientWidth + 0.5)) || (cy && (ring.t < t - 0.5 || ring.b > t + p.clientHeight + 0.5))) {
      cut = p.tagName.toLowerCase() + (p.id ? '#' + p.id : '') + (p.classList[0] ? '.' + p.classList[0] : '') + ' (overflow)';
    }
  }
  // Corner radii in px; a percentage is of the shorter side.
  const rad = (v) => (v.split(' ')[0].endsWith('%') ? parseFloat(v) / 100 * Math.min(b.w, b.h) : parseFloat(v) || 0);
  const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(rad);
  out.now = { ...b, text, kind, under, around, share, person, cut, radii, scroll: scroll(e) };
  return out;
})`;

// What covers the focused element, for the walk backwards: SHARE, or null.
const COVER = `(() => { let e = document.activeElement;
  while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  if (!e || e === document.body || e.tagName === 'IFRAME') return null;
  return ${SHARE}(e, ${STAYS}(e)); })()`;

const CLEAR = `(() => { delete window.__readerPathFocus; })()`;

// Runs in the page: focus on (or off) the stop with this number, and two
// frames for the look to change. false when it is gone or takes no focus.
const PUT = `(async (id, on) => {
  const e = window.__readerPathFocus?.[id];
  if (!e || !e.isConnected) return false;
  if (on) e.focus(); else e.blur();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return e.matches(':focus') === on; })`;

const meet = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// focus.after(): call after each Tab press. focus.at(node): call when the
// walk has a new stop, with its kept node. focus.finish(): the checks.
// A Tab stop's name in the notes: its own, else its role and the first
// name inside it (a row: 'row "nodejs-sample"').
export function stopName(node) {
  if (node.name || node.t) return node.name || node.t;
  const role = node.role || node.r || 'a control';
  let inner = '';
  const find = (n) => { for (const x of n.c || []) { if (inner) return; if (x.name) inner = x.name; else find(x); } };
  find(node);
  return inner ? `${role} "${inner.slice(0, 40)}"` : role;
}

export function focusWatch(page, cdp, model, root, notes) {
  let state = null; // the page state after the last Tab press
  let pending = []; // stops with no second shot yet: { id, node, box, clip, shot }
  let stops = 0;
  let capped = false;
  const uncompared = [];
  const missed = []; // stops whose surroundings went out of view before the second shot
  const small = []; // stops under 44 px for a person
  const look = []; // stops whose indicator is inside the margin of error
  const edge = []; // fields, icon buttons and icon links inside the margin of error
  const faint = []; // stops whose focus change has no pixel at VISIBLE or more
  const blank = []; // the nodes of stops whose box is one plain colour
  let edges = 0; // fields, icon buttons and icon links whose edge was measured
  const fails = { '2.4.7': 0, '2.4.11': 0, '2.4.12': 0, '2.5.5': 0, '2.4.13': 0, '1.4.11': 0 };
  const gap = (node, why, sc, goal, level) => {
    (node.gaps ||= []).push([why, sc, goal]);
    (model.levels ||= {})[sc] = level;
    fails[sc]++;
  };
  const covered = (node, share, when) => {
    if (!share?.hid) return;
    const pct = shows(share);
    const said = `under other content (${share.by}): ${pct} % of it shows.`;
    const has = (sc) => (node.gaps || []).some((g) => g[1] === sc);
    if (!pct && !has('2.4.11')) gap(node, `${when}, this control is ${said}`, '2.4.11', 'A control with focus is not fully hidden', 'AA');
    if (!has('2.4.12')) gap(node, `${when}, a part of this control is ${said}`, '2.4.12', 'No part of a control with focus is hidden', 'AAA');
  };
  const nameOf = stopName;
  // 2.4.13 from both shots, and 1.4.11 from the shot without focus.
  const pixels = async (last, focused, unfocused) => {
    const name = nameOf(last.node);
    const geom = { clip: last.clip, box: { x: last.box.x, y: last.box.y, w: last.box.w, h: last.box.h, radii: last.box.radii }, kind: last.box.kind, under: last.box.under, around: last.box.around };
    const cutGap = (px) => gap(last.node, `The focus outline is cut off by ${last.box.cut}: ${Math.round(px.strong / (px.scale * px.scale))} of ${Math.round(px.perimeter / (px.scale * px.scale))} px² show. Draw it inside the control (a negative outline-offset).`, '2.4.13', 'A focus indicator is at least a 2 px perimeter, at 3 : 1 against the unfocused look', 'AAA');
    const px = await measurePixels(page, focused, unfocused, geom);
    if (!px) { look.push(name); if (last.box.kind) edge.push(name); return; }
    if (px.blank) blank.push(last.node);
    if (focused && !px.visible && !focused.equals(unfocused)) faint.push(name);
    if (focused) {
      const verdict = judgeAppearance(px);
      const sq = px.scale * px.scale;
      // A ring that something cuts off is short for a known reason: a gap
      // that names the cause, not a stop for a person.
      if (verdict !== 'pass' && last.box.cut) cutGap(px);
      else if (verdict === 'fail') {
        gap(last.node, `With focus, the visible change is ${Math.round(px.strong / sq)} px² at ${NEED} : 1 or more; a 2 px perimeter of the control is ${Math.round(px.perimeter / sq)} px².`, '2.4.13', 'A focus indicator is at least a 2 px perimeter, at 3 : 1 against the unfocused look', 'AAA');
      } else if (verdict === 'review') look.push(name);
    } else look.push(name);
    if (last.box.kind) {
      const best = Math.max(px.edge ?? 0, px.glyph ?? 0) || null;
      const verdict = judgeBoundary(best);
      if (verdict === 'fail') {
        gap(last.node, `The ${last.box.kind === 'input' ? 'edge of this field' : 'icon of this control'} is ${best.toFixed(1)} : 1 against what is around it; at least ${NEED} : 1 is needed.`, '1.4.11', 'The edge of a field and the icon of a button or link are at least 3 : 1', 'AA');
        edges++;
      } else if (verdict === 'review') edge.push(name);
      else edges++;
    }
  };
  // The two shots of a stop: a gap when they are the same.
  const compare = async (last, shot) => {
    // Equal shots of a text field: its caret is hidden, so a person looks.
    const caret = shot.equals(last.shot) && last.box.text;
    if (caret) uncompared.push(nameOf(last.node));
    else if (shot.equals(last.shot)) gap(last.node, `This control looks the same with and without focus${last.box.cut ? `: its focus outline is cut off by ${last.box.cut}` : ''}.`, '2.4.7', 'A control with focus shows a focus indicator', 'AA');
    await pixels(last, caret ? null : last.shot, shot);
  };
  // The shot holds what marks the field's edge too.
  const clipOf = ({ now, vw, vh }) => {
    const parts = [now, now.under, now.around].filter(Boolean);
    const x = Math.max(0, Math.min(...parts.map((r) => r.x)) - PAD);
    const y = Math.max(0, Math.min(...parts.map((r) => r.y)) - PAD);
    return { x, y, width: Math.min(vw, Math.max(...parts.map((r) => r.x + r.w)) + PAD) - x, height: Math.min(vh, Math.max(...parts.map((r) => r.y + r.h)) + PAD) - y };
  };
  const seen = (now, clip) => now.w > 0 && now.h > 0 && clip.width > 0 && clip.height > 0;
  const run = async (expression) => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  // A missed stop, again: focus on it, a shot, focus off it, a shot. The
  // last input was a key, so the browser shows focus as after Tab.
  const again = async (last) => {
    if (!await run(`${PUT}(${last.id}, true)`)) return false;
    const at = await run(`${STATE}([])`);
    const clip = at?.now && clipOf(at);
    if (!clip || !seen(at.now, clip)) return false;
    const on = await shoot(clip);
    if (!await run(`${PUT}(${last.id}, false)`)) return false;
    const off = await shoot(clip);
    if (!on || !off) return false;
    await compare({ ...last, box: at.now, clip, shot: on }, off);
    return true;
  };
  const shoot = (clip) => page.screenshot({ clip, animations: 'disabled', caret: 'hide' }).catch(() => null);

  return {
    blank: () => blank,
    // The second shot of a stop is taken once focus is off its
    // surroundings (the next stops can be right beside it, or inside it).
    // If a scroll moved the stop, the clip moves with it, when it is still
    // in view and nothing is on top of the stop. A box that changes with
    // focus (a skip link) is compared as it is.
    async after() {
      if (capped && !pending.length) { state = null; return; }
      const items = pending.map((p) => ({ id: p.id, scroll: p.box.scroll, x: p.box.x, y: p.box.y, clip: p.clip }));
      const { result } = await cdp.send('Runtime.evaluate', { expression: `${STATE}(${JSON.stringify(items)})`, returnByValue: true });
      state = result.value || { was: [] };
      const now = state.now && { x: state.now.x, y: state.now.y, width: state.now.w, height: state.now.h };
      const wait = [];
      for (const [i, last] of pending.entries()) {
        const was = state.was[i];
        const clip = was?.same ? last.clip : was?.clip;
        if (!last.shot || !clip) { missed.push(last); continue; }
        // Focus still near the stop (a row with its own controls): wait for it to leave.
        if (now && meet(now, clip)) { wait.push(last); continue; }
        const shot = await shoot(clip);
        if (!shot) { missed.push(last); continue; }
        await compare(last, shot);
      }
      pending = wait;
    },

    async at(node) {
      const now = state?.now;
      if (!now) return;
      if (stops >= MAX_STOPS) {
        if (!capped) notes.push(`Focus measures stopped at ${MAX_STOPS} Tab stops; the rest not measured`);
        capped = true;
        return;
      }
      stops++;
      covered(node, now.share, 'With focus');
      const [w, h] = [Math.round(now.w), Math.round(now.h)];
      if (!w || !h) small.push(nameOf(node));
      else if (w < TARGET || h < TARGET) {
        if (now.person) small.push(nameOf(node));
        else gap(node, `This control is ${w} × ${h} px; a target is at least ${TARGET} × ${TARGET} px.`, '2.5.5', 'A target is at least 44 by 44 px', 'AAA');
      }
      const clip = clipOf(state);
      pending.push({ id: state.id, node, box: now, clip, shot: seen(now, clip) ? await shoot(clip) : null });
    },

    // One stop of the walk backwards: only what covers it. A sticky row at
    // the top covers a control that the browser scrolls to from below.
    async back(node) {
      const { result } = await cdp.send('Runtime.evaluate', { expression: COVER, returnByValue: true });
      covered(node, result.value, 'With focus from Shift+Tab');
    },

    // `backwards`: walks the page with Shift+Tab, once the shots are taken.
    async finish(walk, backwards) {
      // Focus is off the last stops now, unless the walk stopped on one
      // (a trap, the 500 limit): those stay uncompared.
      await this.after();
      missed.push(...pending);
      pending = [];
      if (stops) await backwards?.();
      // After the walk backwards, which starts from where the walk ended.
      for (const last of missed) if (!await again(last)) uncompared.push(nameOf(last.node));
      await cdp.send('Runtime.evaluate', { expression: CLEAR });
      if (uncompared.length) notes.push(`Focus not compared at ${uncompared.length} Tab stop(s): ${uncompared.slice(0, 10).join(', ')}${uncompared.length > 10 ? ', ...' : ''}`);
      if (small.length) notes.push(`Target size for a person at ${small.length} Tab stop(s): ${small.slice(0, 10).join(', ')}${small.length > 10 ? ', ...' : ''}`);
      const shown = (list) => `${list.length} Tab stop(s): ${list.slice(0, 10).join(', ')}${list.length > 10 ? ', ...' : ''}`;
      if (faint.length) notes.push(`Focus change too faint to see for a person at ${shown(faint)}`);
      if (look.length) notes.push(`Focus appearance for a person at ${shown(look)}`);
      if (edge.length) notes.push(`Non-text contrast for a person at ${shown(edge)}`);
      if (!stops) return;
      const partial = capped || walk !== 'pass';
      addCheck(model.checks, '2.4.7', fails['2.4.7'] ? 'fail' : partial || uncompared.length || faint.length ? 'review' : 'pass', 'focus-visible');
      for (const sc of ['2.4.11', '2.4.12']) addCheck(model.checks, sc, fails[sc] ? 'fail' : partial ? 'review' : 'pass', 'focus-obscured');
      addCheck(model.checks, '2.4.13', fails['2.4.13'] ? 'fail' : partial || uncompared.length || look.length ? 'review' : 'pass', 'focus-appearance');
      // NOTE: never a pass: graphics other than the edge of a field and the icon of a button or link are not measured.
      if (fails['1.4.11'] || edges || edge.length) addCheck(model.checks, '1.4.11', fails['1.4.11'] ? 'fail' : 'review', 'focus-contrast');
      addCheck(model.checks, '2.5.5', fails['2.5.5'] ? 'fail' : partial || small.length ? 'review' : 'pass', 'focus-target');
    },
  };
}
