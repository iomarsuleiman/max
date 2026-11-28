import coverManifest from "../client/cover-manifest.json";
import { MAX_CONTENT_BYTES, countWords, documentText, markdownToBlocks, normalizeBlocks, type Block } from "./blocks";

export const NATIVE_TEXT_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export const NATIVE_CALLOUT_TONES = ["info", "tip", "warning", "danger", "key", "note"] as const;

export const NATIVE_SOLID_COVERS = [
  "color:red",
  "color:orange",
  "color:yellow",
  "color:green",
  "color:teal",
  "color:blue",
  "color:purple",
  "color:pink",
  "color:sand",
  "color:graphite",
] as const;

export const NATIVE_LUCIDE_ICONS = [
  "file-text",
  "book-open",
  "folder",
  "rocket",
  "sparkles",
  "target",
  "compass",
  "layers",
  "database",
  "table",
  "calendar",
  "check-square",
  "list-checks",
  "lightbulb",
  "flame",
  "shield",
  "lock",
  "globe",
  "code",
  "terminal",
  "cpu",
  "wrench",
  "palette",
  "pen-tool",
  "message-square",
  "users",
  "building-2",
  "briefcase",
  "graduation-cap",
  "flask-conical",
  "bar-chart-3",
  "map",
  "bookmark",
  "star",
  "heart",
  "zap",
  "clock",
  "archive",
] as const;

export const NATIVE_BLOCK_TYPES = [
  { type: "paragraph", content: "inline", props: ["textColor", "backgroundColor", "textAlignment"], notes: "Default body text block." },
  { type: "heading", content: "inline", props: ["level (1|2|3)", "isToggleable (boolean)", "textColor", "backgroundColor", "textAlignment"], notes: "Semantic document headings; toggleable headings act as collapsible sections." },
  { type: "quote", content: "inline", props: ["textColor", "backgroundColor"], notes: "Quotations, excerpts, and cited passages." },
  { type: "bulletListItem", content: "inline", props: ["textColor", "backgroundColor", "textAlignment"], notes: "Unordered list item; supports nested children." },
  { type: "numberedListItem", content: "inline", props: ["textColor", "backgroundColor", "textAlignment"], notes: "Ordered list item; supports nested children." },
  { type: "checkListItem", content: "inline", props: ["checked (boolean)", "textColor", "backgroundColor", "textAlignment"], notes: "Interactive task checklist item." },
  { type: "toggleListItem", content: "inline", props: ["textColor", "backgroundColor", "textAlignment"], notes: "Collapsible disclosure item with nested children." },
  { type: "codeBlock", content: "plain", props: ["language"], notes: "Syntax-highlighted code block (Shiki)." },
  { type: "callout", content: "inline", props: ["tone (info|tip|warning|danger|key|note)"], notes: "Reserve for decisions, warnings, blockers, and key facts." },
  { type: "equation", content: "plain", props: [], notes: "Block LaTeX equation rendered via KaTeX." },
  { type: "divider", content: "none", props: [], notes: "Horizontal section rule." },
  { type: "table", content: "tableContent", props: ["textColor"], notes: "Structured comparison table; use native databases for persistent records." },
  { type: "image", content: "none", props: ["url (max-asset:// or https://)", "caption", "alt", "previewWidth", "textAlignment"], notes: "Upload images via assets_upload for permanent max-asset:// storage." },
  { type: "diagram", content: "none", props: ["text (Mermaid source)"], notes: "Native Mermaid diagram renderer." },
  { type: "youtube", content: "none", props: ["videoId", "url", "start", "end", "caption", "title"], notes: "Embedded YouTube player." },
  { type: "pageLink", content: "none", props: ["pageId"], notes: "Inline link card to another Max page." },
  { type: "bookmark", content: "none", props: ["url (https://)", "title"], notes: "Rich web link card." },
  { type: "toc", content: "none", props: [], notes: "Live table of contents generated from page headings." },
  { type: "embed", content: "none", props: ["url (https://)"], notes: "Approved provider embed (Figma, Loom, GitHub Gist, etc.)." },
  { type: "databaseView", content: "none", props: ["databaseId"], notes: "Embedded interactive view of a native Max database." },
  { type: "chart", content: "none", props: ["title", "databaseId", "viewId", "chart", "groupBy", "seriesBy", "dateBucket", "aggregate", "valueProperty", "sort", "hideEmpty"], notes: "Live analytics chart over a database (bar, horizontal_bar, stacked_bar, grouped_bar, line, area, donut, number). groupBy/seriesBy/valueProperty are property ids; aggregate is count, count_distinct, sum, average, min, max or percent. Preview data with analytics_query." },
  { type: "formEmbed", content: "none", props: ["formPageId"], notes: "A form, quiz or exam shown inside the page: people answer it in place, editors see responses. formPageId is the form's page id (forms_create)." },
  { type: "question", content: "none", props: ["formPageId"], notes: "One live question with recorded responses, backed by a single-question form." },
  { type: "syncedPage", content: "none", props: ["sourceId"], notes: "Read-only live mirror of another Max page." },
  { type: "columnList", content: "none", props: [], notes: "Multi-column container whose children are column blocks." },
  { type: "column", content: "none", props: ["width (number)"], notes: "Single column inside columnList." },
  { type: "file", content: "none", props: ["url", "name", "caption"], notes: "Attached downloadable file." },
  { type: "video", content: "none", props: ["url", "name", "caption"], notes: "Uploaded or external video." },
  { type: "audio", content: "none", props: ["url", "name", "caption"], notes: "Uploaded or external audio." },
] as const;

export const SUPPORTED_BLOCK_TYPE_SET = new Set<string>(NATIVE_BLOCK_TYPES.map((b) => b.type));

export const NATIVE_INLINE_SPECS = [
  { type: "text", styles: ["bold", "italic", "underline", "strike", "code", "textColor", "backgroundColor"] },
  { type: "link", props: ["href (https://, mailto:, /p/<id>)"] },
  { type: "pageMention", props: ["pageId", "title"] },
  { type: "dateMention", props: ["date (YYYY-MM-DD)"] },
] as const;

export const NATIVE_DATABASE_PROPERTIES = [
  "title",
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "checkbox",
  "date",
  "url",
  "email",
  "phone",
  "relation",
  "person",
  "formula",
  "rollup",
  "created_time",
  "updated_time",
] as const;

export const NATIVE_DATABASE_VIEWS = ["table", "board", "gallery", "list", "calendar", "timeline"] as const;

interface ManifestCollection {
  name: string;
  items: { value: string; label: string; creator?: string; color?: string }[];
}

const COVER_COLLECTIONS: ManifestCollection[] = (coverManifest as { collections: ManifestCollection[] }).collections;

export function buildDesignCatalog(query?: string) {
  const q = query?.trim().toLowerCase() ?? "";
  const covers = COVER_COLLECTIONS.map((col) => ({
    collection: col.name,
    items: col.items
      .filter((i) => !q || `${col.name} ${i.label} ${i.creator ?? ""} ${i.value}`.toLowerCase().includes(q))
      .slice(0, q ? 30 : 12)
      .map((i) => ({ value: i.value, label: i.label, ...(i.creator ? { creator: i.creator } : {}), ...(i.color ? { color: i.color } : {}) })),
  })).filter((c) => c.items.length > 0);

  const icons = q
    ? NATIVE_LUCIDE_ICONS.filter((name) => name.includes(q)).map((name) => `lucide:${name}`)
    : NATIVE_LUCIDE_ICONS.map((name) => `lucide:${name}`);

  return {
    schemaVersion: 1,
    blocks: NATIVE_BLOCK_TYPES,
    inlineSpecs: NATIVE_INLINE_SPECS,
    palette: {
      textColors: NATIVE_TEXT_COLORS,
      backgroundColors: NATIVE_TEXT_COLORS,
      calloutTones: NATIVE_CALLOUT_TONES,
      solidCovers: NATIVE_SOLID_COVERS,
      rule: "Use native semantic color tokens only; never emit raw hex colors in block text or backgrounds.",
    },
    icons: {
      formats: ["<single emoji>", "lucide:<name>", "lucide:<name>:<color>", "max-asset://<id>"],
      lucide: icons,
      defaultRule: "Choose one meaningful page icon; do not place decorative emojis on every heading.",
    },
    covers: {
      formats: ["cover:<id>", "color:<name>", "max-asset://<id>", "https://..."],
      collections: covers,
      defaultRule: "Optional for short notes; useful for major hubs, docs, and project pages.",
    },
    databases: {
      propertyTypes: NATIVE_DATABASE_PROPERTIES,
      viewTypes: NATIVE_DATABASE_VIEWS,
    },
    language: {
      rtlSupported: true,
      ltrSupported: true,
      mixedTextRule: "Preserve Arabic RTL, English LTR, and mixed scripts naturally without forced translation or decorative headings.",
    },
    limits: {
      maxContentBytes: MAX_CONTENT_BYTES,
      maxBlocks: 20_000,
    },
  };
}

export interface DraftValidationWarning {
  code: "UNSUPPORTED_BLOCK_TYPE" | "UNSAFE_URL_STRIPPED" | "INVALID_COLOR_TOKEN" | "OVERSIZED_CONTENT" | "INVALID_ICON_OR_COVER";
  blockIndex?: number;
  blockId?: string;
  message: string;
}

export interface RichDraftPreview {
  valid: boolean;
  title: string;
  icon: string | null;
  cover: string | null;
  blockCount: number;
  wordCount: number;
  estimatedBytes: number;
  blocks: Block[];
  warnings: DraftValidationWarning[];
}

const VALID_COLOR_SET = new Set<string>(NATIVE_TEXT_COLORS);

/**
 * Validates and previews a rich page draft against Max's actual editor schema before saving,
 * surfacing explicit warnings for unsupported block types, stripped URLs, or invalid color tokens.
 */
export function previewRichDraft(input: {
  title?: string;
  icon?: string | null;
  cover?: string | null;
  blocks?: unknown[];
  markdown?: string;
}): RichDraftPreview {
  const warnings: DraftValidationWarning[] = [];
  const rawBlocks: unknown[] = input.blocks?.length
    ? input.blocks
    : input.markdown
      ? markdownToBlocks(input.markdown)
      : [];

  const inspectRaw = (list: unknown[], prefix = "") => {
    list.forEach((raw, idx) => {
      if (!raw || typeof raw !== "object") return;
      const obj = raw as { type?: unknown; id?: unknown; props?: Record<string, unknown>; children?: unknown[] };
      const type = typeof obj.type === "string" && obj.type ? obj.type : "paragraph";
      if (!SUPPORTED_BLOCK_TYPE_SET.has(type)) {
        warnings.push({
          code: "UNSUPPORTED_BLOCK_TYPE",
          blockIndex: idx,
          blockId: typeof obj.id === "string" ? obj.id : undefined,
          message: `Block ${prefix}${idx} uses unsupported type "${type}"; renderer may degrade or ignore it.`,
        });
      }
      const props = obj.props ?? {};
      for (const field of ["textColor", "backgroundColor"] as const) {
        const val = props[field];
        if (typeof val === "string" && val && !VALID_COLOR_SET.has(val)) {
          warnings.push({
            code: "INVALID_COLOR_TOKEN",
            blockIndex: idx,
            message: `Block ${prefix}${idx} ${field} "${val}" is not a native Max palette token (${NATIVE_TEXT_COLORS.join(", ")}).`,
          });
        }
      }
      if (Array.isArray(obj.children)) inspectRaw(obj.children, `${prefix}${idx}.`);
    });
  };
  inspectRaw(rawBlocks);

  const normalized = normalizeBlocks(rawBlocks);

  // Detect any URL stripped by sanitizeProps so callers get explicit feedback instead of silent loss.
  const checkStripped = (rawList: unknown[], normList: Block[]) => {
    for (let i = 0; i < Math.min(rawList.length, normList.length); i++) {
      const r = (rawList[i] ?? {}) as { props?: Record<string, unknown>; children?: unknown[] };
      const n = normList[i]!;
      if (typeof r.props?.url === "string" && r.props.url.trim() && n.props?.url === "") {
        warnings.push({
          code: "UNSAFE_URL_STRIPPED",
          blockIndex: i,
          blockId: n.id,
          message: `Unsafe or unsupported URL on ${n.type} block was stripped during sanitization.`,
        });
      }
      if (Array.isArray(r.children) && n.children.length) checkStripped(r.children, n.children);
    }
  };
  checkStripped(rawBlocks, normalized);

  const serialized = JSON.stringify(normalized);
  if (serialized.length > MAX_CONTENT_BYTES) {
    warnings.push({
      code: "OVERSIZED_CONTENT",
      message: `Serialized content (${serialized.length} bytes) exceeds Max's ${MAX_CONTENT_BYTES}-byte page limit.`,
    });
  }

  const cover = input.cover ?? null;
  if (cover && !/^(cover:[a-z0-9-]+|color:[a-z]+|max-asset:\/\/[a-z0-9_-]+|https:\/\/)/i.test(cover)) {
    warnings.push({
      code: "INVALID_ICON_OR_COVER",
      message: `Cover "${cover}" does not match a native Max cover format (cover:<id>, color:<name>, max-asset://<id>, or https://).`,
    });
  }

  const text = documentText(normalized);
  return {
    valid: serialized.length <= MAX_CONTENT_BYTES,
    title: (input.title ?? "").trim().slice(0, 500),
    icon: input.icon ?? null,
    cover,
    blockCount: normalized.length,
    wordCount: countWords(text),
    estimatedBytes: serialized.length,
    blocks: normalized,
    warnings,
  };
}
