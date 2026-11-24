// Language check (F26). The on-device model reads a limited set of languages. For anything
// else Twain explains and offers rules-only redaction (reduced privacy) or stops.
// Script heuristic first; Chrome's Language Detector API can refine it when available
// (TODO(setup): verify that API on the target Chrome version before relying on it).

export interface LanguageGuess {
  code: string;
  name: string;
  confidence: number;
  by: 'script' | 'detector';
}

/** Languages the on-device model handles (English only until M0 confirms more). */
export const ON_DEVICE_LANGUAGES = ['en'];

const SCRIPTS: { code: string; name: string; re: RegExp }[] = [
  { code: 'hi', name: 'Hindi', re: /[ऀ-ॿ]/g },
  { code: 'bn', name: 'Bengali', re: /[ঀ-৿]/g },
  { code: 'pa', name: 'Punjabi', re: /[਀-੿]/g },
  { code: 'gu', name: 'Gujarati', re: /[઀-૿]/g },
  { code: 'ta', name: 'Tamil', re: /[஀-௿]/g },
  { code: 'te', name: 'Telugu', re: /[ఀ-౿]/g },
  { code: 'kn', name: 'Kannada', re: /[ಀ-೿]/g },
  { code: 'ml', name: 'Malayalam', re: /[ഀ-ൿ]/g },
  { code: 'ar', name: 'Arabic', re: /[؀-ۿ]/g },
  { code: 'zh', name: 'Chinese', re: /[一-鿿]/g },
  { code: 'ja', name: 'Japanese', re: /[぀-ヿ]/g },
  { code: 'ko', name: 'Korean', re: /[가-힯]/g },
  { code: 'ru', name: 'Russian', re: /[Ѐ-ӿ]/g },
];

/** Guess the main language from letters only (numbers and punctuation ignored). */
export function guessLanguage(text: string): LanguageGuess {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters === 0) return { code: 'und', name: 'unknown', confidence: 0, by: 'script' };
  let best = { code: 'en', name: 'English', count: 0 };
  for (const s of SCRIPTS) {
    const n = text.match(s.re)?.length ?? 0;
    if (n > best.count) best = { code: s.code, name: s.name, count: n };
  }
  if (best.count / letters >= 0.3) return { code: best.code, name: best.name, confidence: best.count / letters, by: 'script' };
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  return { code: 'en', name: 'English', confidence: latin / letters, by: 'script' };
}

export function isOnDeviceLanguage(g: LanguageGuess, supported = ON_DEVICE_LANGUAGES): boolean {
  return g.code === 'und' || supported.includes(g.code);
}
