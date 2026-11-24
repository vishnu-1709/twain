// Text helpers: truncation and chunking for on-device calls (edge case: very long content).

export const MAX_CONTENT_CHARS = 20000;
export const NANO_CHUNK_CHARS = 3000;

export function truncate(text: string, max = MAX_CONTENT_CHARS): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const cut = text.lastIndexOf('\n', max);
  return { text: text.slice(0, cut > max * 0.8 ? cut : max), truncated: true };
}

/** Split into chunks of at most `size` chars, on paragraph or sentence boundaries when possible. */
export function chunk(text: string, size = NANO_CHUNK_CHARS): { text: string; offset: number }[] {
  const out: { text: string; offset: number }[] = [];
  let pos = 0;
  while (pos < text.length) {
    let end = Math.min(text.length, pos + size);
    if (end < text.length) {
      const para = text.lastIndexOf('\n', end);
      const sent = text.lastIndexOf('. ', end);
      const cut = Math.max(para, sent + 1);
      if (cut > pos + size / 2) end = cut;
    }
    out.push({ text: text.slice(pos, end), offset: pos });
    pos = end;
  }
  return out;
}

/** Collapse whitespace while keeping paragraph breaks. */
export function normaliseWhitespace(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
