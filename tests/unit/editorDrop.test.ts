import { blockTypeFor } from "@/components/editor/dropFiles";
import { describe, expect, it, vi } from "vitest";
import {
  findEmptyImageBlocks,
  insertDroppedFiles,
  isEmptyImageBlock,
  isImageFile,
  pickEmptyImageBlock,
  resolveDropPosition,
  type DropBlockLike,
} from "@/components/editor/dropFiles";
import { autoScrollVelocity } from "@/components/editor/dragFeedback";

function fakeEditor(initial: DropBlockLike[], options: { focused?: boolean; cursorId?: string; uploadUrl?: string; failUpload?: boolean } = {}) {
  let nextId = 1;
  const blocks: DropBlockLike[] = structuredClone(initial);
  const find = (list: DropBlockLike[], id: string): { list: DropBlockLike[]; index: number; block: DropBlockLike } | null => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return { list, index: i, block: list[i] };
      if (list[i].children?.length) {
        const nested = find(list[i].children!, id);
        if (nested) return nested;
      }
    }
    return null;
  };
  const editor = {
    get document() {
      return blocks;
    },
    getBlock: (id: string) => find(blocks, id)?.block,
    isFocused: () => !!options.focused,
    getTextCursorPosition: () => ({ block: find(blocks, options.cursorId ?? blocks[0]?.id ?? "")?.block ?? blocks[0] }),
    updateBlock: vi.fn((id: string, patch: { props?: Record<string, unknown> }) => {
      const hit = find(blocks, id);
      if (hit && patch.props) hit.block.props = { ...(hit.block.props ?? {}), ...patch.props };
    }),
    insertBlocks: vi.fn((toInsert: Omit<DropBlockLike, "id">[], refId: string, placement: "before" | "after") => {
      const hit = find(blocks, refId);
      const created = toInsert.map((b) => ({ ...b, id: `new_${nextId++}` }));
      if (!hit) {
        blocks.push(...created);
        return created;
      }
      const at = placement === "before" ? hit.index : hit.index + 1;
      hit.list.splice(at, 0, ...created);
      return created;
    }),
    replaceBlocks: vi.fn((ids: string[], toInsert: Omit<DropBlockLike, "id">[]) => {
      const hit = find(blocks, ids[0]);
      const created = toInsert.map((b) => ({ ...b, id: `new_${nextId++}` }));
      if (hit) hit.list.splice(hit.index, 1, ...created);
      return { insertedBlocks: created };
    }),
    removeBlocks: vi.fn((ids: string[]) => {
      for (const id of ids) {
        const hit = find(blocks, id);
        if (hit) hit.list.splice(hit.index, 1);
      }
    }),
    uploadFile: vi.fn(async (file: File) => {
      if (options.failUpload) throw new Error("Upload failed");
      return options.uploadUrl ?? `max-asset://uploaded-${file.name}`;
    }),
    tryParseMarkdownToBlocks: vi.fn(async (text: string) => [{ type: "paragraph", content: text }]),
    tryParseHTMLToBlocks: vi.fn(async (text: string) => [{ type: "paragraph", content: text }]),
  };
  return editor;
}

describe("image drag-and-drop", () => {
  it("detects image files and empty image blocks recursively", () => {
    expect(isImageFile({ type: "image/png", name: "photo.png" })).toBe(true);
    expect(isImageFile({ type: "", name: "hero.webp" })).toBe(true);
    expect(isImageFile({ type: "text/markdown", name: "notes.md" })).toBe(false);

    const tree: DropBlockLike[] = [
      { id: "p1", type: "paragraph", content: "Hello" },
      { id: "img_full", type: "image", props: { url: "max-asset://1" } },
      {
        id: "toggle1",
        type: "toggleListItem",
        children: [{ id: "img_empty_nested", type: "image", props: { url: "" } }],
      },
      { id: "img_empty", type: "image", props: {} },
    ];
    expect(isEmptyImageBlock(tree[1])).toBe(false);
    expect(isEmptyImageBlock(tree[3])).toBe(true);
    expect(findEmptyImageBlocks(tree).map((b) => b.id)).toEqual(["img_empty_nested", "img_empty"]);
  });

  it("only populates an empty image block when the drop hits it, not when hovering or dropping outside it", () => {
    const empty: DropBlockLike[] = [
      { id: "e1", type: "image", props: { url: "" } },
      { id: "e2", type: "image", props: { url: "" } },
    ];
    // Directly hovering an empty image block selects it.
    expect(pickEmptyImageBlock(empty, { hoveredBlockId: "e2", cursorBlockId: "e1" })?.id).toBe("e2");
    // Hovering a non-empty-image block (e.g. a text line) returns null even if cursor or rects exist.
    expect(
      pickEmptyImageBlock(empty, {
        hoveredBlockId: "p1",
        cursorBlockId: "e1",
        at: { x: 100, y: 120 },
        getRect: (id) => (id === "e1" ? { top: 100, bottom: 160, left: 0, right: 500 } : { top: 380, bottom: 440, left: 0, right: 500 }),
      }),
    ).toBeNull();
    // Coordinate inside an empty image block's rect hits that block.
    expect(
      pickEmptyImageBlock(empty, {
        at: { x: 100, y: 420 },
        getRect: (id) => (id === "e1" ? { top: 100, bottom: 160, left: 0, right: 500 } : { top: 380, bottom: 440, left: 0, right: 500 }),
      })?.id,
    ).toBe("e2");
    // Coordinate outside every empty image block's rect returns null.
    expect(
      pickEmptyImageBlock(empty, {
        at: { x: 100, y: 260 },
        cursorBlockId: "e1",
        getRect: (id) => (id === "e1" ? { top: 100, bottom: 160, left: 0, right: 500 } : { top: 380, bottom: 440, left: 0, right: 500 }),
      }),
    ).toBeNull();
    expect(
      pickEmptyImageBlock(empty, {
        at: { x: 600, y: 420 },
        getRect: (id) => (id === "e1" ? { top: 100, bottom: 160, left: 0, right: 500 } : { top: 380, bottom: 440, left: 0, right: 500 }),
      }),
    ).toBeNull();
    // Without pointer coordinates, cursor block is respected (null for non-empty-image cursor).
    expect(pickEmptyImageBlock(empty, { cursorBlockId: "e2" })?.id).toBe("e2");
    expect(pickEmptyImageBlock(empty, { cursorBlockId: "p1" })).toBeNull();
    // With no drop position or cursor, falls back to the first empty image block.
    expect(pickEmptyImageBlock(empty)?.id).toBe("e1");
  });

  it("inserts at the cursor line instead of hijacking an unrelated empty image block", async () => {
    const editor = fakeEditor([
      { id: "img_slot", type: "image", props: { url: "" } },
      { id: "p1", type: "paragraph", content: [{ type: "text", text: "Line one" }] },
      { id: "p2", type: "paragraph", content: [{ type: "text", text: "Line two" }] },
    ]);

    await insertDroppedFiles(editor as never, [new File(["a"], "line.png", { type: "image/png" })], { cursorBlockId: "p1" });
    await new Promise((r) => setTimeout(r, 0));

    expect(editor.document.map((b) => b.type)).toEqual(["image", "paragraph", "image", "paragraph"]);
    expect(editor.document[0].id).toBe("img_slot");
    expect(editor.document[0].props?.url).toBe("");
    expect(editor.document[2].props?.url).toBe("max-asset://uploaded-line.png");
  });

  it("inserts at the end when dropped at coordinates outside an empty image block", async () => {
    const editor = fakeEditor([
      { id: "img_slot", type: "image", props: { url: "" } },
      { id: "p1", type: "paragraph", content: [{ type: "text", text: "Line one" }] },
    ]);

    await insertDroppedFiles(editor as never, [new File(["a"], "outside.png", { type: "image/png" })], { at: { x: 120, y: 500 } });
    await new Promise((r) => setTimeout(r, 0));

    expect(editor.document.map((b) => b.type)).toEqual(["image", "paragraph", "image"]);
    expect(editor.document[0].id).toBe("img_slot");
    expect(editor.document[0].props?.url).toBe("");
    expect(editor.document[2].props?.url).toBe("max-asset://uploaded-outside.png");
  });

  it("populates an existing empty image block first, then inserts additional dropped images after it", async () => {
    const editor = fakeEditor([
      { id: "p1", type: "paragraph", content: "Intro" },
      { id: "img_slot", type: "image", props: { url: "" } },
      { id: "p2", type: "paragraph", content: "Outro" },
    ]);
    const files = [
      new File(["a"], "one.png", { type: "image/png" }),
      new File(["b"], "two.png", { type: "image/png" }),
    ];

    await insertDroppedFiles(editor as never, files);
    await new Promise((r) => setTimeout(r, 0));

    expect(editor.document.map((b) => b.type)).toEqual(["paragraph", "image", "image", "paragraph"]);
    expect(editor.document[1].id).toBe("img_slot");
    expect(editor.document[1].props?.url).toBe("max-asset://uploaded-one.png");
    expect(editor.document[2].props?.url).toBe("max-asset://uploaded-two.png");
  });

  it("keeps a pre-existing empty image block intact if upload fails", async () => {
    const editor = fakeEditor([{ id: "img_slot", type: "image", props: { url: "" } }], { failUpload: true });
    await insertDroppedFiles(editor as never, [new File(["a"], "broken.png", { type: "image/png" })]);
    await new Promise((r) => setTimeout(r, 0));

    expect(editor.document).toHaveLength(1);
    expect(editor.document[0].id).toBe("img_slot");
    expect(editor.document[0].props?.url).toBe("");
    expect(editor.removeBlocks).not.toHaveBeenCalled();
  });

  it("inserts at cursor when no empty image block exists, replacing an empty cursor paragraph or inserting after text", async () => {
    const editorWithText = fakeEditor([
      { id: "p1", type: "paragraph", content: [{ type: "text", text: "First" }] },
      { id: "p2", type: "paragraph", content: [{ type: "text", text: "Second" }] },
    ]);
    await insertDroppedFiles(editorWithText as never, [new File(["a"], "pic.png", { type: "image/png" })], { cursorBlockId: "p1" });
    await new Promise((r) => setTimeout(r, 0));
    expect(editorWithText.document.map((b) => b.type)).toEqual(["paragraph", "image", "paragraph"]);
    expect(editorWithText.document[1].props?.url).toBe("max-asset://uploaded-pic.png");

    const editorEmptyCursor = fakeEditor([
      { id: "p1", type: "paragraph", content: [{ type: "text", text: "First" }] },
      { id: "p_empty", type: "paragraph", content: [] },
      { id: "p3", type: "paragraph", content: [{ type: "text", text: "Third" }] },
    ]);
    await insertDroppedFiles(editorEmptyCursor as never, [new File(["a"], "slot.png", { type: "image/png" })], { cursorBlockId: "p_empty" });
    await new Promise((r) => setTimeout(r, 0));
    expect(editorEmptyCursor.document.map((b) => b.type)).toEqual(["paragraph", "image", "paragraph"]);
    expect(editorEmptyCursor.document[1].props?.url).toBe("max-asset://uploaded-slot.png");
  });

  it("falls back to appending at the end when neither drop position nor cursor is available", async () => {
    const editor = fakeEditor([
      { id: "p1", type: "paragraph", content: [{ type: "text", text: "First" }] },
      { id: "p2", type: "paragraph", content: [{ type: "text", text: "Last" }] },
    ]);
    const target = resolveDropPosition(editor as never);
    expect(target).toMatchObject({ block: { id: "p2" }, placement: "after" });

    await insertDroppedFiles(editor as never, [new File(["a"], "end.png", { type: "image/png" })]);
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.document.map((b) => b.type)).toEqual(["paragraph", "paragraph", "image"]);
  });

  it("computes smooth quadratic edge auto-scroll velocity for block dragging", () => {
    expect(autoScrollVelocity(300, 0, 600)).toBe(0);
    expect(autoScrollVelocity(10, 0, 600)).toBeLessThan(0);
    expect(autoScrollVelocity(590, 0, 600)).toBeGreaterThan(0);
  });
});

describe("standalone media insertion policy", () => {
  it("uses attachments rather than unsupported audio and video players", () => {
    expect(blockTypeFor({ type: "video/mp4", name: "clip.mp4" })).toBe("file");
    expect(blockTypeFor({ type: "audio/mpeg", name: "recording.mp3" })).toBe("file");
    expect(blockTypeFor({ type: "image/png", name: "photo.png" })).toBe("image");
  });
});
