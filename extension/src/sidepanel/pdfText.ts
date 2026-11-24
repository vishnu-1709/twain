// PDF text extraction (pure; the pdfjs library is injected so tests can use the Node build).
// Text drawn tiny (< 3 pt) or outside the page box is reported as hidden and dropped.

export interface PdfTextItem {
  str: string;
  transform: number[];
  hasEOL?: boolean;
}

interface PdfPageLike {
  getViewport(o: { scale: number }): { width: number; height: number };
  getTextContent(): Promise<{ items: unknown[] }>;
}
interface PdfDocLike {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
  destroy?(): Promise<void>;
}
export interface PdfLibLike {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useWorkerFetch?: boolean; disableFontFace?: boolean }): { promise: Promise<PdfDocLike> };
}

export interface PdfText {
  text: string;
  pages: number;
  hidden: string[];
  truncated: boolean;
}

export const MAX_PDF_PAGES = 30;

export async function extractPdfText(lib: PdfLibLike, data: Uint8Array): Promise<PdfText> {
  const doc = await lib.getDocument({ data, isEvalSupported: false, useWorkerFetch: false, disableFontFace: true }).promise;
  const hidden: string[] = [];
  const pagesText: string[] = [];
  const n = Math.min(doc.numPages, MAX_PDF_PAGES);
  for (let p = 1; p <= n; p++) {
    const page = await doc.getPage(p);
    const { width, height } = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const lines: { y: number; parts: { x: number; s: string }[] }[] = [];
    for (const raw of tc.items) {
      const it = raw as PdfTextItem;
      if (typeof it.str !== 'string' || !Array.isArray(it.transform)) continue;
      const [a = 0, b = 0, , , x = 0, y = 0] = it.transform;
      const size = Math.hypot(a, b);
      if (!it.str.trim()) continue;
      if (size < 3 || x < -1 || y < -1 || x > width + 1 || y > height + 1) {
        hidden.push(it.str.trim());
        continue;
      }
      let line = lines.find((l) => Math.abs(l.y - y) < size * 0.5);
      if (!line) {
        line = { y, parts: [] };
        lines.push(line);
      }
      line.parts.push({ x, s: it.str });
    }
    lines.sort((l1, l2) => l2.y - l1.y);
    pagesText.push(lines.map((l) => l.parts.sort((p1, p2) => p1.x - p2.x).map((q) => q.s).join(' ')).join('\n'));
  }
  await doc.destroy?.();
  return { text: pagesText.join('\n\n'), pages: doc.numPages, hidden, truncated: doc.numPages > n };
}
