// High contrast mode (forced colors): the browser replaces the page's
// colours and drops its shadows. The Tab walk and the focus measures run
// again in that mode, on a copy of each stop's node, and what they find
// there and not in the page's own colours is a proposal under 302.2 (With
// Limited Vision). It is not a WCAG failure by itself: WCAG has no
// criterion for this mode.
// NOTE: a state that only a press shows (a switch that is on) is not
// compared; focus and controls that are gone are.
import { addCheck } from './axe.js';
import { addProposal } from './proposals.js';
import { focusWatch, stopName } from './focus.js';
import { tabWalk } from './generate.js';

const ROW = '302.2';
// The focus notes that say a stop was not judged.
const LEFT = /^(Focus (not compared|change too faint|measures stopped)|Tab walk stopped|Tab stops inside)/;

export const FORCED_LINES = {
  'view-forced-focus': { review: 'Needs a person: in high contrast mode the focus of some Tab stops does not show, or not every Tab stop was compared (see the proposals and the run notes)' },
  'view-forced-lost': { review: 'Needs a person: in high contrast mode some controls show nothing, or not every Tab stop was compared (see the proposals and the run notes)' },
};

// blank: the kept nodes that show one plain colour in the page's own colours.
export async function forced(page, cdp, nearestKept, root, model, notes, laid, blank) {
  const copies = new Map();
  const copy = (node) => {
    if (!node) return undefined;
    if (!copies.has(node)) copies.set(node, { of: node, name: node.name, t: node.t, role: node.role, r: node.r, c: node.c });
    return copies.get(node);
  };
  const seen = { checks: {} };
  const said = [];
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    await laid();
    const focus = focusWatch(page, cdp, seen, copy(root), said);
    const walked = await tabWalk(page, cdp, (id) => copy(nearestKept(id)), copy(root), said, seen, focus);
    await focus.finish(walked, null);
    // The page itself is not a control: a stop that could not be placed.
    const lost = focus.blank().filter((n) => !blank.includes(n.of) && n.of !== root);
    const unseen = [...copies.values()].filter((n) => (n.gaps || []).some((g) => g[1] === '2.4.7'));
    for (const n of unseen) {
      addProposal(model, n.of, { sc: ROW, rule: 'view-forced-focus', text: '', say: `In high contrast mode "${stopName(n)}" looks the same with and without focus`, propose: 'Draw the focus indicator with an outline (a transparent one is enough): a shadow or a background is not drawn in this mode' });
    }
    for (const n of lost) {
      addProposal(model, n.of, { sc: ROW, rule: 'view-forced-lost', text: '', say: `In high contrast mode "${stopName(n)}" shows nothing: its box is one plain colour`, propose: 'Draw the icon as an SVG or a font with currentColor, or give the control a border: a background colour is replaced in this mode' });
    }
    const left = said.filter((n) => LEFT.test(n));
    notes.push(...left.map((n) => `In high contrast mode: ${n}`));
    if (!seen.checks['2.4.7']) return; // no Tab stop
    addCheck(model.checks, ROW, unseen.length || left.length ? 'review' : 'pass', 'view-forced-focus');
    addCheck(model.checks, ROW, lost.length || left.length ? 'review' : 'pass', 'view-forced-lost');
  } finally {
    await page.emulateMedia({ forcedColors: null });
  }
}
