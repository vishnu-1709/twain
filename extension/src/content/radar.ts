// Radar scan inside the page: the same DOM rules Twain uses before a task (hidden text,
// comments, attributes, zero-width tricks, disguised field labels). Rules only: no model call,
// no network. The result goes to the background as a local count.
import type { DomFinding } from '../shared/messages';
import { scanHidden } from './domScan';
import { discoverFields } from './forms';

export function radarScan(doc: Document, win: Window): DomFinding[] {
  const root = doc.body ?? doc.documentElement;
  const hidden = scanHidden(root, win).findings;
  const labels = discoverFields(doc, win, { layout: false }).findings;
  const seen = new Set<string>();
  return [...hidden, ...labels]
    .filter((f) => {
      const k = `${f.kind}|${f.snippet}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 20);
}


export { RADAR_DATA_KEY, RADAR_ENABLED_KEY } from '../core/radar';
