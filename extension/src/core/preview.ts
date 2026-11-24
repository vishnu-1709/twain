// Strict mode preview: the exact text a cloud call would carry, split into tokens the user
// can hide one by one. Hidden tokens are replaced before anything is sent.

export interface PreviewToken {
  t: string;
  /** Whitespace tokens are kept for layout but cannot be hidden. */
  word: boolean;
  hidden: boolean;
}

export const HIDDEN_MARK = '[hidden]';

export function tokenize(text: string): PreviewToken[] {
  return text
    .split(/(\s+)/)
    .filter((t) => t.length > 0)
    .map((t) => ({ t, word: !/^\s+$/.test(t), hidden: false }));
}

export function toggleToken(tokens: PreviewToken[], index: number): PreviewToken[] {
  return tokens.map((tok, i) => (i === index && tok.word ? { ...tok, hidden: !tok.hidden } : tok));
}

/** Rebuild the text with hidden words replaced; trailing punctuation is kept for readability. */
export function applyHidden(tokens: PreviewToken[]): string {
  return tokens
    .map((tok) => {
      if (!tok.hidden) return tok.t;
      const punct = /[.,;:!?)]+$/.exec(tok.t)?.[0] ?? '';
      return `${HIDDEN_MARK}${punct}`;
    })
    .join('')
    .replace(/(\[hidden\])(\s+\[hidden\])+/g, '$1');
}
