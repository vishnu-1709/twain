// PDF reading in the panel: fetch the tab's PDF (or a dropped file) and parse it locally.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { extractPdfText, type PdfLibLike, type PdfText } from './pdfText';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const lib = pdfjs as unknown as PdfLibLike;

export const MAX_PDF_BYTES = 15 * 1024 * 1024;

export async function readPdfBytes(data: Uint8Array): Promise<PdfText> {
  if (data.byteLength > MAX_PDF_BYTES) throw new Error('PDF too large');
  return extractPdfText(lib, data);
}

export async function readPdfFromUrl(url: string): Promise<{ text: string; origin: string; name: string; hidden: string[] }> {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`PDF fetch failed (${res.status})`);
  const r = await readPdfBytes(new Uint8Array(await res.arrayBuffer()));
  const u = new URL(url);
  return { text: r.text, origin: u.origin, name: decodeURIComponent(u.pathname.split('/').pop() ?? 'document.pdf'), hidden: r.hidden };
}

export async function readPdfFile(file: File): Promise<{ text: string; origin: string; name: string; hidden: string[] }> {
  const r = await readPdfBytes(new Uint8Array(await file.arrayBuffer()));
  return { text: r.text, origin: 'file', name: file.name, hidden: r.hidden };
}
