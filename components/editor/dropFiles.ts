import { importSourceOf } from "@/lib/client/importKinds";
import type { MaxEditorType } from "./blocks";
import { clearImageDropHighlight, hideDropIndicator, highlightImageDropBlock, showDropIndicator } from "./dragFeedback";

/** Markdown and web pages: dropped into a page, their content opens there as blocks. */
export const isTextFile = (file: File) => {
  const source = importSourceOf(file.name);
  return source === "markdown" || source === "html";
};

/** Notion exports and Max backups always open as their own pages, never inline blocks. */
export const isArchiveImportFile = (file: File) => {
  const source = importSourceOf(file.name);
  return source === "notion" || source === "max";
};

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico|heic|heif)$/i;

export const isImageFile = (file: Pick<File, "type" | "name">) =>
  file.type.startsWith("image/") || (!file.type && IMAGE_EXT.test(file.name));

export const blockTypeFor = (file: Pick<File, "type" | "name">) =>
  isImageFile(file) ? "image" : "file";

export interface DropBlockLike {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: DropBlockLike[];
}

export function isEmptyImageBlock(block: Pick<DropBlockLike, "type" | "props"> | null | undefined): boolean {
  return !!block && block.type === "image" && !String(block.props?.url ?? "").trim();
}

export function isEmptyParagraphBlock(block: Pick<DropBlockLike, "type" | "content" | "children"> | null | undefined): boolean {
  if (!block || block.type !== "paragraph") return false;
  if (block.children?.length) return false;
  return Array.isArray(block.content) ? block.content.length === 0 : !block.content;
}

/** Depth-first walk of document blocks returning every empty image block in reading order. */
export function findEmptyImageBlocks(blocks: readonly DropBlockLike[]): DropBlockLike[] {
  const found: DropBlockLike[] = [];
  const walk = (list: readonly DropBlockLike[]) => {
    for (const block of list) {
      if (isEmptyImageBlock(block)) found.push(block);
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return found;
}

/**
 * Chooses which existing empty image block an incoming dropped image should populate:
 * 1. When the pointer is over a block (`hoveredBlockId`), only populates it if that block is
 *    itself an empty image block; dropping on any other line/block returns `null` so the image
 *    inserts at that line instead of hijacking an empty image block.
 * 2. When a drop coordinate `at` is provided without a hovered block, only populates an empty
 *    image block whose bounding rect actually contains `at`.
 * 3. When no pointer coordinate is provided (e.g. programmatic insert), uses the cursor block
 *    if it is an empty image block (returning `null` for non-empty-image cursor blocks), or
 *    otherwise the first empty image block in the document.
 */
export function pickEmptyImageBlock(
  emptyBlocks: readonly DropBlockLike[],
  options: {
    hoveredBlockId?: string | null;
    cursorBlockId?: string | null;
    at?: { x: number; y: number };
    getRect?: (id: string) => { top: number; bottom: number; left?: number; right?: number } | null;
  } = {},
): DropBlockLike | null {
  if (!emptyBlocks.length) return null;
  if (options.hoveredBlockId) {
    return emptyBlocks.find((b) => b.id === options.hoveredBlockId) ?? null;
  }
  if (options.at) {
    if (!options.getRect) return null;
    for (const block of emptyBlocks) {
      const rect = options.getRect(block.id);
      if (!rect) continue;
      const insideY = options.at.y >= rect.top && options.at.y <= rect.bottom;
      const insideX =
        rect.left === undefined || rect.right === undefined
          ? true
          : options.at.x >= rect.left && options.at.x <= rect.right;
      if (insideX && insideY) return block;
    }
    return null;
  }
  if (options.cursorBlockId) {
    return emptyBlocks.find((b) => b.id === options.cursorBlockId) ?? null;
  }
  return emptyBlocks[0];
}

export interface DropPlacementResult {
  block: DropBlockLike;
  placement: "before" | "after";
  replaceEmpty?: boolean;
  indicator?: { top: number; left: number; width: number };
}

/** Resolves the block under a viewport coordinate (including gutter/margin on the same line). */
export function blockAtPoint(editor: MaxEditorType, at: { x: number; y: number }): DropPlacementResult | null {
  if (typeof document === "undefined") return null;
  const root = editor.prosemirrorView?.dom as HTMLElement | undefined;
  if (!root) return null;
  const editorRect = root.getBoundingClientRect();
  if (at.x < editorRect.left - 80 || at.x > editorRect.right + 80 || at.y < editorRect.top - 48 || at.y > editorRect.bottom + 80) {
    return null;
  }
  const hit = (px: number) =>
    document.elementFromPoint(px, at.y)?.closest<HTMLElement>("[data-node-type='blockOuter'][data-id]") ?? null;
  const group = root.querySelector(".bn-block-group")?.getBoundingClientRect();
  let el = hit(at.x);
  if (!el && group) {
    el = hit(Math.min(Math.max(at.x, group.left + 48), group.right - 48));
  }
  if (el && !root.contains(el)) el = null;
  if (!el) return null;
  const block = editor.getBlock(el.dataset.id!) as DropBlockLike | undefined;
  if (!block) return null;
  const content = el.querySelector<HTMLElement>(":scope > .bn-block > .bn-block-content") ?? el;
  const box = content.getBoundingClientRect();
  const placement = (box.top + box.bottom) / 2 > at.y ? ("before" as const) : ("after" as const);
  return {
    block,
    placement,
    indicator: {
      top: (placement === "before" ? box.top : box.bottom) - 1.5,
      left: box.left,
      width: box.width,
    },
  };
}

/**
 * Determines where a non-empty-slot file insert should land:
 * 1. Explicit drop position `at`, if over a valid block in the editor.
 * 2. Active cursor block (`cursorBlockId` or live cursor when focused).
 * 3. Fallback: end of the document (current behavior).
 */
export function resolveDropPosition(
  editor: Pick<MaxEditorType, "document" | "getBlock" | "isFocused" | "getTextCursorPosition">,
  options: { at?: { x: number; y: number }; cursorBlockId?: string | null; pointTarget?: DropPlacementResult | null } = {},
): DropPlacementResult | null {
  if (options.pointTarget) return options.pointTarget;

  const cursorId = options.cursorBlockId ?? (editor.isFocused?.() ? editor.getTextCursorPosition?.().block?.id : null);
  if (cursorId) {
    const cursorBlock = editor.getBlock(cursorId) as DropBlockLike | undefined;
    if (cursorBlock) {
      return {
        block: cursorBlock,
        placement: "after",
        replaceEmpty: isEmptyParagraphBlock(cursorBlock),
      };
    }
  }

  const doc = editor.document as unknown as DropBlockLike[];
  const last = doc[doc.length - 1];
  if (!last) return null;
  return { block: last, placement: "after" };
}

function getBlockRect(root: HTMLElement | undefined, id: string) {
  if (!root) return null;
  const el = root.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(id)}"]`);
  return el ? el.getBoundingClientRect() : null;
}

/** Shows live drop feedback while dragging OS files over the editor. */
export function previewFileDrop(
  editor: MaxEditorType,
  event: React.DragEvent,
  cursorBlockId?: string | null,
) {
  const root = editor.prosemirrorView?.dom as HTMLElement | undefined;
  if (!root) return;
  const at = { x: event.clientX, y: event.clientY };
  const pointTarget = blockAtPoint(editor, at);

  // Detect whether an image is likely being dragged (DataTransferItem.type is populated during dragover).
  const items = Array.from(event.dataTransfer?.items ?? []);
  const draggingImage = !items.length || items.some((i) => i.kind === "file" && (!i.type || i.type.startsWith("image/")));

  if (draggingImage) {
    const emptyImages = findEmptyImageBlocks(editor.document as unknown as DropBlockLike[]);
    if (emptyImages.length) {
      const chosen = pickEmptyImageBlock(emptyImages, {
        hoveredBlockId: pointTarget?.block.id,
        cursorBlockId,
        at,
        getRect: (id) => getBlockRect(root, id),
      });
      if (chosen) {
        hideDropIndicator();
        highlightImageDropBlock(root, chosen.id);
        return;
      }
    }
  }

  clearImageDropHighlight();
  if (pointTarget?.indicator) {
    const rtl = getComputedStyle(root).direction === "rtl";
    showDropIndicator({ ...pointTarget.indicator, rtl });
  } else {
    hideDropIndicator();
  }
}

export function clearFileDropPreview() {
  clearImageDropHighlight();
  hideDropIndicator();
}

export type DropOptions = { x: number; y: number } | { at?: { x: number; y: number }; cursorBlockId?: string | null };

function normalizeDropOptions(input?: DropOptions): { at?: { x: number; y: number }; cursorBlockId?: string | null } {
  if (!input) return {};
  if ("x" in input && "y" in input) return { at: input };
  return input;
}

/**
 * Puts dropped files into the page:
 * - Image files:
 *   1. If dropped directly on an empty image block (or inserted without a drop target when one is selected), populates it.
 *   2. Otherwise inserts at the indicated drop position or cursor position.
 *   3. Falls back to appending at the end of the document when no valid position is available.
 * - Markdown/HTML files: parsed into blocks at the drop/cursor/end position.
 * - Other files: inserted as generic attachments, never unsupported audio/video players.
 */
export async function insertDroppedFiles(editor: MaxEditorType, files: File[], rawOptions?: DropOptions) {
  const { at, cursorBlockId } = normalizeDropOptions(rawOptions);
  const root = editor.prosemirrorView?.dom as HTMLElement | undefined;
  const pointTarget = at ? blockAtPoint(editor, at) : null;
  const resolved = resolveDropPosition(editor, { at, cursorBlockId, pointTarget });
  if (!resolved) return;

  let ref = resolved.block;
  let placement: "before" | "after" = resolved.placement;
  let replaceEmpty = !!resolved.replaceEmpty;
  const claimedEmptyImageIds = new Set<string>();

  for (const file of files) {
    if (isArchiveImportFile(file)) continue;

    // 1. Image drop: populate an existing empty image block if one exists.
    if (isImageFile(file)) {
      const emptyImages = findEmptyImageBlocks(editor.document as unknown as DropBlockLike[]).filter(
        (b) => !claimedEmptyImageIds.has(b.id),
      );
      const emptyTarget = pickEmptyImageBlock(emptyImages, {
        hoveredBlockId: pointTarget?.block.id,
        cursorBlockId,
        at,
        getRect: (id) => getBlockRect(root, id),
      });

      if (emptyTarget) {
        claimedEmptyImageIds.add(emptyTarget.id);
        ref = emptyTarget;
        placement = "after";
        replaceEmpty = false;
        editor.updateBlock(emptyTarget.id, { props: { name: file.name } } as never);
        if (editor.uploadFile) {
          const targetId = emptyTarget.id;
          void Promise.resolve(editor.uploadFile(file, targetId))
            .then((url) => {
              if (editor.getBlock(targetId)) {
                editor.updateBlock(targetId, { props: { url: typeof url === "string" ? url : "", name: file.name } } as never);
              }
            })
            .catch(() => {
              // Keep the pre-existing empty image block intact on upload failure.
              if (editor.getBlock(targetId)) {
                editor.updateBlock(targetId, { props: { name: "", url: "" } } as never);
              }
            });
        }
        continue;
      }
    }

    // 2. Otherwise insert at indicated drop position, cursor, or end of document.
    let blocks: unknown[];
    if (isTextFile(file)) {
      const text = await file.text();
      blocks =
        importSourceOf(file.name) === "html"
          ? await editor.tryParseHTMLToBlocks(text.slice(0, 2_000_000))
          : await editor.tryParseMarkdownToBlocks(text.slice(0, 400_000));
      if (!blocks.length) continue;
    } else {
      blocks = [{ type: blockTypeFor(file), props: { name: file.name } }];
    }

    let inserted: DropBlockLike[];
    if (replaceEmpty && editor.getBlock(ref.id)) {
      const result = editor.replaceBlocks([ref.id], blocks as never) as unknown as { insertedBlocks?: DropBlockLike[] } | DropBlockLike[];
      inserted = Array.isArray(result) ? result : (result?.insertedBlocks ?? []);
      replaceEmpty = false;
    } else {
      inserted = editor.insertBlocks(blocks as never, ref.id, placement) as unknown as DropBlockLike[];
    }
    if (!inserted.length) continue;
    ref = inserted[inserted.length - 1];
    placement = "after";

    if (isTextFile(file) || !editor.uploadFile) continue;
    const id = inserted[0].id;
    void Promise.resolve(editor.uploadFile(file, id))
      .then((url) => {
        if (editor.getBlock(id)) editor.updateBlock(id, { props: { url: typeof url === "string" ? url : "" } } as never);
      })
      .catch(() => {
        if (editor.getBlock(id)) editor.removeBlocks([id]);
      });
  }
}
