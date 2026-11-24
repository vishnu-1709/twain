// Hidden-content scan. M5: drops elements that are not rendered (display, visibility,
// [hidden], aria-hidden). M6 extends this into full hidden-instruction detection.
import type { DomFinding } from '../shared/messages';

export interface HiddenScan {
  hiddenElements: Set<Element>;
  findings: DomFinding[];
}

export function scanHidden(root: Element, win: Window): HiddenScan {
  const hiddenElements = new Set<Element>();
  const walk = (el: Element) => {
    const cs = win.getComputedStyle(el);
    if ((el as HTMLElement).hidden || cs.display === 'none' || cs.visibility === 'hidden' || el.getAttribute('aria-hidden') === 'true') {
      hiddenElements.add(el);
      return;
    }
    for (const c of el.children) walk(c);
  };
  walk(root);
  return { hiddenElements, findings: [] };
}
