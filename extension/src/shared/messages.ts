// Typed, zod-validated messages between side panel, background and content scripts.
import { z } from 'zod';

export const DomFindingKindSchema = z.enum([
  'display_none',
  'visibility_hidden',
  'opacity_zero',
  'font_size_zero',
  'same_color',
  'offscreen',
  'clipped',
  'aria_hidden',
  'html_comment',
  'attribute',
  'disguised_label',
  'zero_width',
  'text_pattern',
]);
export type DomFindingKind = z.infer<typeof DomFindingKindSchema>;

export const DomFindingSchema = z.object({
  kind: DomFindingKindSchema,
  snippet: z.string().max(400),
  where: z.string().max(120),
});
export type DomFinding = z.infer<typeof DomFindingSchema>;

export const FieldDescriptorSchema = z.object({
  id: z.string().regex(/^f\d{1,3}$/),
  label: z.string().max(300),
  tag: z.enum(['input', 'select', 'textarea']),
  inputType: z.string().max(30),
  name: z.string().max(120),
  autocomplete: z.string().max(60),
  placeholder: z.string().max(200),
  required: z.boolean(),
  options: z.array(z.string().max(120)).max(300).optional(),
  maxLength: z.number().int().optional(),
  hasValue: z.boolean(),
  /** Label reads like an instruction to an AI agent: never filled. */
  suspicious: z.boolean().optional(),
});
export type FieldDescriptor = z.infer<typeof FieldDescriptorSchema>;

export const FillItemSchema = z.object({ fieldId: z.string().regex(/^f\d{1,3}$/), value: z.string().max(5000) });
export type FillItem = z.infer<typeof FillItemSchema>;

export const FillResultSchema = z.object({
  fieldId: z.string(),
  ok: z.boolean(),
  reason: z.enum(['filled', 'not_found', 'never_fill', 'no_option', 'disabled', 'changed']).optional(),
});
export type FillResult = z.infer<typeof FillResultSchema>;

// ---- Panel → content script

export const ContentRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('twain/ping') }),
  z.object({ type: z.literal('twain/discoverFields') }),
  z.object({ type: z.literal('twain/fillFields'), fills: z.array(FillItemSchema).max(200), pageKey: z.string().max(500) }),
  z.object({ type: z.literal('twain/readPage') }),
  z.object({ type: z.literal('twain/readEmail') }),
  z.object({ type: z.literal('twain/insertDraft'), text: z.string().max(8000) }),
  z.object({ type: z.literal('twain/scanDom') }),
  z.object({ type: z.literal('twain/readRaw') }),
]);
export type ContentRequest = z.infer<typeof ContentRequestSchema>;

export const PingResponseSchema = z.object({ ok: z.literal(true), surface: z.enum(['gmail', 'demo-inbox', 'form', 'page', 'pdf']), url: z.string() });
export const DiscoverResponseSchema = z.object({
  ok: z.literal(true),
  fields: z.array(FieldDescriptorSchema),
  pageKey: z.string(),
  origin: z.string(),
  skippedFrames: z.number().int(),
  findings: z.array(DomFindingSchema),
});
export const FillResponseSchema = z.object({ ok: z.boolean(), results: z.array(FillResultSchema), error: z.string().optional() });
export const ReadPageResponseSchema = z.object({
  ok: z.literal(true),
  url: z.string(),
  origin: z.string(),
  title: z.string(),
  text: z.string(),
  truncated: z.boolean(),
  findings: z.array(DomFindingSchema),
  links: z.array(z.object({ text: z.string(), href: z.string() })).max(100),
});
export const ReadEmailResponseSchema = z.union([
  z.object({
    ok: z.literal(true),
    origin: z.string(),
    subject: z.string(),
    sender: z.string(),
    body: z.string(),
    links: z.array(z.object({ text: z.string(), href: z.string() })).max(100),
    findings: z.array(DomFindingSchema),
    strategy: z.string(),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export const InsertDraftResponseSchema = z.object({ ok: z.boolean(), error: z.string().optional() });
export const ReadRawResponseSchema = z.object({ ok: z.literal(true), title: z.string(), text: z.string() });
export const ScanDomResponseSchema = z.object({ ok: z.literal(true), findings: z.array(DomFindingSchema) });

export type DiscoverResponse = z.infer<typeof DiscoverResponseSchema>;
export type ReadPageResponse = z.infer<typeof ReadPageResponseSchema>;
export type ReadEmailResponse = z.infer<typeof ReadEmailResponseSchema>;

export const CONTENT_RESPONSES = {
  'twain/ping': PingResponseSchema,
  'twain/discoverFields': DiscoverResponseSchema,
  'twain/fillFields': FillResponseSchema,
  'twain/readPage': ReadPageResponseSchema,
  'twain/readEmail': ReadEmailResponseSchema,
  'twain/insertDraft': InsertDraftResponseSchema,
  'twain/scanDom': ScanDomResponseSchema,
  'twain/readRaw': ReadRawResponseSchema,
} as const;

export type ContentResponse<T extends ContentRequest['type']> = z.infer<(typeof CONTENT_RESPONSES)[T]>;

// ---- Panel → background

export const BackgroundRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('bg/ping') }),
  z.object({ type: z.literal('bg/activity') }),
  z.object({ type: z.literal('bg/setAutoLock'), minutes: z.number().int().min(1).max(240) }),
  z.object({ type: z.literal('bg/lockNow') }),
  // From content scripts only: local radar count for the page they run in.
  z.object({ type: z.literal('bg/radarReport'), origin: z.string().max(200), findings: z.array(DomFindingSchema).max(20) }),
]);
export type BackgroundRequest = z.infer<typeof BackgroundRequestSchema>;

export const BackgroundResponseSchema = z.object({ ok: z.boolean(), mock: z.boolean().optional(), error: z.string().optional() });

// ---- Background → panel broadcast
export const PanelEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('panel/lock') }),
  z.object({ type: z.literal('panel/tabChanged'), tabId: z.number().int() }),
]);
export type PanelEvent = z.infer<typeof PanelEventSchema>;

/** Sender check: only this extension may talk to us. */
export function isOwnExtension(senderId: string | undefined, ownId: string): boolean {
  return typeof senderId === 'string' && senderId === ownId;
}

/** Sender check for panel-only requests: must come from an extension page, not a content script. */
export function isExtensionPage(senderUrl: string | undefined, ownId: string): boolean {
  return typeof senderUrl === 'string' && senderUrl.startsWith(`chrome-extension://${ownId}/`);
}
