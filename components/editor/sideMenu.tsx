"use client";

import { SideMenuExtension, SuggestionMenu } from "@blocknote/core/extensions";
import {
  blockTypeSelectItems, SideMenuController, TableColumnHeaderItem, TableRowHeaderItem,
  useBlockNoteEditor, useComponentsContext, useEditorState, useExtension, useExtensionState, usePortalElement,
} from "@blocknote/react";
import { ArrowDown, ArrowUp, Copy, CopyPlus, GripVertical, MessageSquare, Palette, Plus, Repeat2, Trash2 } from "@/components/icons";
import { useMemo, useRef, type ReactNode } from "react";
import type { MaxEditorType } from "./blocks";
import { startPointerBlockDrag } from "./dragFeedback";
import { announce } from "./announce";
import { keyLabel } from "@/lib/client/keys";
import { applyBlockColor, ColorOptions } from "./colorMenu";

/**
 * Notion-style gutter controls for the editor, built on BlockNote's own SideMenuController
 * (visibility, hover tracking, freezing while open) paired with Max's smooth pointer-driven
 * block drag (matching the sidebar PageTree's 4px threshold and floating overlay).
 */

const t = {
  add: "Click to add below", addAbove: "Alt-click to add above", handle: "Drag to move · click for actions",
  turnInto: "Turn into", duplicate: "Duplicate", copy: "Copy", moveUp: "Move up", moveDown: "Move down", delete: "Delete",
  colors: "Color", headerRow: "Header row", headerCol: "Header column",
  copied: "Copied", moved: "Moved", duplicated: "Duplicated", movedUp: "Moved up", movedDown: "Moved down", deleted: "Deleted · press Ctrl+Z to undo",
};

/** Height of the gutter pair (CSS `.lx-editor .bn-side-menu`). */
const SIDE_MENU_HEIGHT = 24;

/**
 * Vertical offset that centres the gutter pair on the block's first text line, measured from the
 * rendered block rather than hard-coded per type, so heading sizes, list markers, callouts and
 * Arabic line heights all line up. Non-text blocks (images, tables, code, embeds) align cleanly
 * near their top edge just like Notion.
 */
function firstLineOffset(block: Element, menuHeight = SIDE_MENU_HEIGHT): number {
  const content = block.querySelector(":scope > .bn-block-content") ?? block.firstElementChild;
  if (!content) return 0;
  const top = block.getBoundingClientRect().top;
  const type = content.getAttribute("data-content-type");
  const inline = type === "table" || type === "codeBlock" ? null : content.querySelector(".bn-inline-content");
  if (inline) {
    const box = inline.getBoundingClientRect();
    const style = getComputedStyle(inline);
    const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5 || menuHeight;
    const line = Math.min(lineHeight, box.height || lineHeight);
    return Math.max(0, Math.round(box.top - top + line / 2 - menuHeight / 2));
  }
  const padding = Number.parseFloat(getComputedStyle(content).paddingTop) || 0;
  return Math.max(0, Math.round(content.getBoundingClientRect().top - top + padding + (type === "table" ? 6 : 0)));
}

/** Floating UI middleware (a plain object: no extra dependency) aligning the pair with the first line. */
const alignToFirstLine = {
  name: "lxFirstLine",
  fn: ({ x, y, elements }: { x: number; y: number; elements: { reference: Element | { contextElement?: Element } } }) => {
    const reference = elements.reference instanceof Element ? elements.reference : elements.reference.contextElement;
    return { x, y: y + (reference ? firstLineOffset(reference) : 0) };
  },
};

export function MaxSideMenuController({ dir }: { dir: "ltr" | "rtl" }) {
  const floatingUIOptions = useMemo(() => ({
    useFloatingOptions: {
      // The block's start side: left in English, right in Arabic.
      placement: dir === "rtl" ? ("right-start" as const) : ("left-start" as const),
      middleware: [alignToFirstLine],
    },
  }), [dir]);
  return <SideMenuController floatingUIOptions={floatingUIOptions} sideMenu={MaxSideMenu} />;
}

function MaxSideMenu() {
  const Components = useComponentsContext()!;
  return (
    <Components.SideMenu.Root className="bn-side-menu lx-side-menu">
      <AddBlockButton />
      <DragHandle />
    </Components.SideMenu.Root>
  );
}

function AddBlockButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor() as unknown as MaxEditorType;
  const suggestionMenu = useExtension(SuggestionMenu);
  const block = useExtensionState(SideMenuExtension, { editor: editor as never, selector: (state) => state?.block });
  if (!block) return null;
  const insert = (above: boolean) => {
    const empty = Array.isArray(block.content) && block.content.length === 0 && block.type === "paragraph";
    // An empty line becomes the new block; otherwise a fresh line opens below (or above with Alt).
    const target = empty ? block : editor.insertBlocks([{ type: "paragraph" }], block, above ? "before" : "after")[0];
    editor.setTextCursorPosition(target, "end");
    editor.focus();
    suggestionMenu.openSuggestionMenu("/");
  };
  return (
    <Components.SideMenu.Button className="bn-button lx-side-menu__add" label={`${t.add} · ${t.addAbove}`}
      icon={<Plus size={16} strokeWidth={1.75} aria-hidden />}
      onClick={(event?: React.MouseEvent) => insert(!!event?.altKey)} />
  );
}

function DragHandle() {
  const Components = useComponentsContext()!;
  const portalElement = usePortalElement();
  const editor = useBlockNoteEditor() as unknown as MaxEditorType;
  const sideMenu = useExtension(SideMenuExtension, { editor: editor as never });
  const block = useExtensionState(SideMenuExtension, { editor: editor as never, selector: (state) => state?.block });
  const suppressClickRef = useRef(false);

  if (!block) return null;

  return (
    <Components.Generic.Menu.Root
      position="left"
      portalElement={portalElement}
      onOpenChange={(open: boolean) => (open ? sideMenu.freezeMenu() : sideMenu.unfreezeMenu())}
    >
      <Components.Generic.Menu.Trigger>
        <Components.SideMenu.Button
          className="bn-button lx-side-menu__handle"
          label={t.handle}
          icon={<GripVertical size={15} strokeWidth={2} aria-hidden />}
          {...({
            onPointerDownCapture: (event: React.PointerEvent) => {
              if (event.button !== 0) return;
              suppressClickRef.current = false;
              startPointerBlockDrag(editor, targetBlocks(editor, block), event, {
                onClick: () => {},
                onDragStart: () => {
                  suppressClickRef.current = true;
                  sideMenu.freezeMenu();
                },
                onDragEnd: () => {
                  sideMenu.unfreezeMenu();
                  window.setTimeout(() => {
                    suppressClickRef.current = false;
                  }, 0);
                },
                movedLabel: t.moved,
              });
            },
            onClickCapture: (event: React.MouseEvent) => {
              if (!suppressClickRef.current) return;
              suppressClickRef.current = false;
              event.preventDefault();
              event.stopPropagation();
            },
          } as object)}
        />
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown className="bn-menu-dropdown bn-drag-handle-menu lx-block-menu">
        <TurnIntoItem label={t.turnInto} />
        <ActionItem kind="duplicate" icon={<CopyPlus size={16} aria-hidden />} shortcut="⌘D">{t.duplicate}</ActionItem>
        <ActionItem kind="copy" icon={<Copy size={16} aria-hidden />}>{t.copy}</ActionItem>
        <CommentItem />
        <ActionItem kind="up" icon={<ArrowUp size={16} aria-hidden />} shortcut="⌘⇧↑">{t.moveUp}</ActionItem>
        <ActionItem kind="down" icon={<ArrowDown size={16} aria-hidden />} shortcut="⌘⇧↓">{t.moveDown}</ActionItem>
        <BlockColorItem editor={editor} block={block} portalElement={portalElement} />
        <TableRowHeaderItem>{t.headerRow}</TableRowHeaderItem>
        <TableColumnHeaderItem>{t.headerCol}</TableColumnHeaderItem>
        <Components.Generic.Menu.Divider className="bn-menu-divider" />
        <ActionItem kind="delete" icon={<Trash2 size={16} aria-hidden />} shortcut="Del">{t.delete}</ActionItem>
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}

function BlockColorItem({ editor, block, portalElement }: {
  editor: MaxEditorType;
  block: NonNullable<ReturnType<MaxEditorType["getBlock"]>>;
  portalElement: ReturnType<typeof usePortalElement>;
}) {
  const { Root, Trigger, Item, Dropdown } = useComponentsContext()!.Generic.Menu;
  const active = useEditorState({
    editor,
    on: "change",
    selector: ({ editor }) => {
      const props = editor.getBlock(block.id)?.props;
      return {
        text: props && "textColor" in props ? props.textColor : undefined,
        background: props && "backgroundColor" in props ? props.backgroundColor : undefined,
      };
    },
  });
  if (active.text === undefined && active.background === undefined) return null;
  return (
    <Root position="right" sub portalElement={portalElement}>
      <Trigger sub>
        <Item className="bn-menu-item lx-block-menu__item" subTrigger icon={<Palette size={16} aria-hidden />}>
          <span className="lx-block-menu__label">{t.colors}</span>
        </Item>
      </Trigger>
      <Dropdown sub className="bn-menu-dropdown bn-color-picker-dropdown lx-color-menu">
        <ColorOptions blockColors active={active} onPick={(choice) => applyBlockColor(editor, targetBlocks(editor, block), choice)} />
      </Dropdown>
    </Root>
  );
}

/** Starts a comment on this block (the page shows its comments panel). */
function CommentItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor() as unknown as MaxEditorType;
  const block = useExtensionState(SideMenuExtension, { editor: editor as never, selector: (state) => state?.block });
  if (!block) return null;
  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item lx-block-menu__item"
      icon={<MessageSquare size={16} aria-hidden />}
      onClick={() => document.dispatchEvent(new CustomEvent("max:block-comment", { detail: { blockId: block.id } }))}
    >
      <span className="lx-block-menu__label">Comment</span>
      <kbd className="lx-block-menu__kbd" aria-hidden>{keyLabel("⌘⇧M")}</kbd>
    </Components.Generic.Menu.Item>
  );
}

/** The menu hands focus back to its trigger as it closes; take it on to the document after that. */
function refocus(editor: MaxEditorType) {
  window.setTimeout(() => requestAnimationFrame(() => editor.focus()), 0);
}

type Action = "duplicate" | "copy" | "up" | "down" | "delete";

/** The blocks an action applies to: the whole selection when the handle's block is part of it. */
function targetBlocks(editor: MaxEditorType, block: { id: string }) {
  const selected = editor.getSelection()?.blocks;
  return selected && selected.length > 1 && selected.some((b) => b.id === block.id) ? selected : [editor.getBlock(block.id)!];
}

function ActionItem({ kind, icon, shortcut, children }: { kind: Action; icon: ReactNode; shortcut?: string; children: ReactNode }) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor() as unknown as MaxEditorType;
  const block = useExtensionState(SideMenuExtension, { editor: editor as never, selector: (state) => state?.block });
  if (!block) return null;
  const disabled = (kind === "up" && !editor.getPrevBlock(block.id) && !editor.getParentBlock(block.id))
    || (kind === "down" && !editor.getNextBlock(block.id) && !editor.getParentBlock(block.id));
  if (disabled) return null;
  return (
    <Components.Generic.Menu.Item className={`bn-menu-item lx-block-menu__item${kind === "delete" ? " lx-block-menu__item--danger" : ""}`} icon={icon}
      onClick={() => {
        runBlockAction(editor, kind, targetBlocks(editor, block));
        // Back to the document, so the next key (Ctrl+Z, typing) acts on it, not on the closed menu.
        if (kind !== "copy") refocus(editor);
        announce({ duplicate: t.duplicated, copy: t.copied, up: t.movedUp, down: t.movedDown, delete: t.deleted }[kind]);
      }}>
      <span className="lx-block-menu__label">{children}</span>
      {shortcut && <kbd className="lx-block-menu__kbd" aria-hidden>{keyLabel(shortcut)}</kbd>}
    </Components.Generic.Menu.Item>
  );
}

type AnyBlock = ReturnType<MaxEditorType["getBlock"]> & {};

/** One undoable editor transaction per action; nothing here bypasses the editor's history. */
export function runBlockAction(editor: MaxEditorType, kind: Action, blocks: AnyBlock[]) {
  if (!blocks.length) return;
  const first = blocks[0], last = blocks[blocks.length - 1];
  switch (kind) {
    case "duplicate": {
      // Fresh ids (the editor assigns them); props such as page links and image references are kept.
      const strip = (b: AnyBlock): AnyBlock => ({ ...b, id: undefined as never, children: b.children.map((c) => strip(c as AnyBlock)) });
      const inserted = editor.insertBlocks(blocks.map(strip) as never, last, "after");
      if (inserted[0] && Array.isArray(inserted[0].content)) editor.setTextCursorPosition(inserted[0], "end");
      return;
    }
    case "copy": {
      const html = editor.blocksToHTMLLossy(blocks as never);
      const text = blocks.map((b) => editor.blocksToMarkdownLossy([b] as never)).join("").trim();
      void writeClipboard(html, text);
      return;
    }
    case "up": case "down": {
      editor.transact(() => {
        if (blocks.length > 1) editor.setSelection(first, last);
        else editor.setTextCursorPosition(first, Array.isArray(first.content) ? "end" : "start");
        if (kind === "up") editor.moveBlocksUp(); else editor.moveBlocksDown();
      });
      return;
    }
    case "delete":
      editor.removeBlocks(blocks as never);
      return;
  }
}

async function writeClipboard(html: string, text: string) {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
    } else await navigator.clipboard?.writeText(text);
  } catch {
    await navigator.clipboard?.writeText(text).catch(() => {});
  }
}

const withoutToggle = (props: Record<string, unknown> = {}) => Object.fromEntries(Object.entries(props).filter(([key]) => key !== "isToggleable"));

/** Text blocks can change type in place; their children and inline content stay. */
const TURN_INTO = new Set(["paragraph", "heading", "quote", "bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"]);

function TurnIntoItem({ label }: { label: string }) {
  const Components = useComponentsContext()!;
  const portalElement = usePortalElement();
  const editor = useBlockNoteEditor() as unknown as MaxEditorType;
  const block = useExtensionState(SideMenuExtension, { editor: editor as never, selector: (state) => state?.block });
  const items = useMemo(() => blockTypeSelectItems(editor as never).filter((item) => TURN_INTO.has(item.type) && !item.props?.isToggleable && Number(item.props?.level ?? 1) <= 3 && item.type in editor.schema.blockSchema), [editor]);
  if (!block || !TURN_INTO.has(block.type)) return null;
  const current = (item: (typeof items)[number]) => item.type === block.type && Object.entries(item.props ?? {}).every(([k, v]) => k === "isToggleable" || (block.props as Record<string, unknown>)[k] === v);
  return (
    <Components.Generic.Menu.Root position="right" sub portalElement={portalElement}>
      <Components.Generic.Menu.Trigger sub>
        <Components.Generic.Menu.Item className="bn-menu-item lx-block-menu__item" subTrigger icon={<Repeat2 size={16} aria-hidden />}>
          <span className="lx-block-menu__label">{label}</span>
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown lx-block-menu">
        {items.map((item) => (
          <Components.Generic.Menu.Item key={item.name} className="bn-menu-item lx-block-menu__item" checked={current(item)}
            icon={item.icon ? <item.icon size={16} aria-hidden /> : undefined}
            onClick={() => {
              const targets = targetBlocks(editor, block).filter((b) => TURN_INTO.has(b.type));
              editor.transact(() => { for (const b of targets) editor.updateBlock(b, { type: item.type, props: withoutToggle(item.props) } as never); });
              refocus(editor);
            }}>
            {item.name}
          </Components.Generic.Menu.Item>
        ))}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}
