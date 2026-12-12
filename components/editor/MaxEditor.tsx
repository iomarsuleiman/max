"use client";

import "@blocknote/shadcn/style.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FormattingToolbar,
  FormattingToolbarController,
  blockTypeSelectItems,
  getFormattingToolbarItems,
  SuggestionMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useEditorState,
  usePortalElement,
  useUIMode,
} from "@blocknote/react";
import { SuggestionMenu, SyntaxHighlightingExtension } from "@blocknote/core/extensions";
import { insertOrUpdateBlockForSlashMenu } from "@blocknote/core/extensions";
import { BlockNoteView } from "@blocknote/shadcn";
import { ImageViewer, type ViewerImage } from "./ImageViewer";
import { CalendarDays, Plus, Ellipsis, Check, Undo2, Redo2, Copy, ArrowUp, ArrowDown, Trash2, MessageSquare, ChevronDown } from "@/components/icons";
import { PageIcon } from "@/components/workspace/PageIcon";
import { pageIdFromPath } from "@/lib/pageUrl";
import { EditorBridge, maxSchema, type EditorBridgeValue, type MaxEditorType } from "./blocks";
import { focusEditorEnd, isBlankEditorTarget } from "./focusEnd";
import { maxSlashItems, normalizeSearch, searchSlashItems } from "./slashMenu";
import { MaxSideMenuController, runBlockAction } from "./sideMenu";
import { announce } from "./announce";
import { applyBlockColor, InlineColorButton, lastBlockColor } from "./colorMenu";
import { fromEditorCodeLanguages, toEditorCodeLanguages } from "./codeLanguages";
import { blockDropTarget, handleBlockDrop } from "./dragFeedback";
import { clearFileDropPreview, insertDroppedFiles, isArchiveImportFile, previewFileDrop } from "./dropFiles";
import { INSERT_FILES_EVENT } from "@/lib/client/importKinds";
import { en as enLocale } from "@blocknote/core/locales";
import { getMultiColumnSlashMenuItems, locales as multiColumnLocales } from "@blocknote/xl-multi-column";
import { formatMentionDate } from "./blocks";
import { checkFile, isBlockNoteClipboard, isLinkAllowed, normalizeEditorLinks, parseYouTube, sanitizeClipboardHtml, uploadProblemCopy } from "./policy";

export interface MaxEditorProps {
  initialContent: unknown[];
  editable: boolean;
  onChange: (blocks: unknown[]) => void;
  uploadFile: (file: File) => Promise<string>;
  resolveFileUrl: (url: string) => Promise<string>;
  onNotice: (message: string, tone?: "info" | "error") => void;
  onReady?: (editor: MaxEditorType) => void;
  onEditImage: (blockId: string, editor: MaxEditorType) => void;
  createSubpage: () => Promise<{ id: string; title: string } | null>;
  pages: EditorBridgeValue["pages"];
  navigate: (pageId: string) => void;
  /** Renders an inline database (or linked view) inside the page. */
  renderDatabase?: EditorBridgeValue["renderDatabase"];
  /** Renders a synced page's live content (see SyncedBlock). */
  renderSynced?: EditorBridgeValue["renderSynced"];
  /** Creates a database inside this page for "/Database – inline". */
  createDatabase?: () => Promise<string | null>;
  /** Renders an analytics chart block (see ChartBlock). */
  renderChart?: EditorBridgeValue["renderChart"];
  /** Renders a standalone live question block (see QuestionBlock). */
  renderQuestion?: EditorBridgeValue["renderQuestion"];
  /** Creates a standalone backing form for "/Question" and returns its page id. */
  createQuestion?: () => Promise<string | null>;
  /** Renders an embedded form, quiz or exam (see FormEmbedBlock). */
  renderForm?: EditorBridgeValue["renderForm"];
  /** Creates a form inside this page for "/Form" and returns its page id. */
  createForm?: () => Promise<string | null>;
  density?: "comfortable" | "compact";
  font?: "default" | "serif" | "mono";
  smallText?: boolean;
  dir?: "auto" | "ltr" | "rtl";
  spellcheck?: boolean;
  /**
   * Live co-editing (shared pages): the editor is bound to this Yjs fragment instead of
   * `initialContent`, and shows other people's cursors. Loaded with components/editor/collab.ts.
   */
  collab?: {
    fragment: unknown;
    awareness: unknown;
    user: { name: string; color: string };
    withCollaboration: <O extends object>(options: O & { collaboration: unknown }) => O;
  };
}

function useDarkMode() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setDark(root.classList.contains("dark"));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/**
 * Phones: tracks the on-screen keyboard (via the visual viewport) and keeps the line you're typing
 * on visible above the keyboard and the formatting row, instead of hidden behind them.
 */
function useKeyboardAwareCaret(editor: MaxEditorType, editable: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !editable || !window.matchMedia("(pointer: coarse)").matches) return;
    const dom = editor.prosemirrorView.dom;
    const root = document.documentElement;
    let frame = 0;
    const keyboardHeight = () => Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const reveal = () => {
      frame = 0;
      const open = keyboardHeight() > 120;
      root.style.setProperty("--keyboard", `${open ? keyboardHeight() : 0}px`);
      if (open) root.dataset.keyboard = "open";
      else delete root.dataset.keyboard;
      if (!open || !editor.isFocused()) return;
      const sel = window.getSelection();
      // Native selection handles own scrolling while a range is selected. Revealing the
      // whole range fights iOS selection and feeds viewport/selection events back into us.
      if (!sel?.rangeCount || !sel.isCollapsed) return;
      if (!editor.prosemirrorView.dom.contains(sel.anchorNode)) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.height && !rect.top) return;
      // Room for the formatting row (about 56px) above the keyboard.
      const limit = vv.offsetTop + vv.height - 72;
      const scroller = dom.closest<HTMLElement>("#page-scroll, .overflow-y-auto");
      if (rect.bottom > limit) (scroller ?? document.scrollingElement)?.scrollBy({ top: rect.bottom - limit + 12 });
      else if (rect.top < vv.offsetTop + 56) (scroller ?? document.scrollingElement)?.scrollBy({ top: rect.top - vv.offsetTop - 56 });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(reveal);
    };
    // Selection gestures change the native caret and pan the visual viewport. Only
    // keyboard geometry changes and editing input should trigger a caret reveal.
    vv.addEventListener("resize", schedule);
    dom.addEventListener("input", schedule);
    dom.addEventListener("keyup", schedule);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", schedule);
      dom.removeEventListener("input", schedule);
      dom.removeEventListener("keyup", schedule);
      root.style.removeProperty("--keyboard");
      delete root.dataset.keyboard;
    };
  }, [editor, editable]);
}

/**
 * Phones and tablets: selecting text must not summon the keyboard. A long press (to select) on
 * an editable page focuses it, and iOS then opens the keyboard and scrolls the page to the caret,
 * fighting the selection. So on touch screens the editor starts in reading mode
 * (inputmode="none": selection handles and Copy work, no keyboard). A quick tap that doesn't
 * select anything switches to typing and opens the keyboard at that spot; leaving the editor (or
 * "Done editing") goes back to reading mode. Hardware keyboards type in either mode.
 */
function useTouchReadingMode(editor: MaxEditorType, editable: boolean) {
  useEffect(() => {
    if (!editable || !window.matchMedia("(pointer: coarse)").matches) return;
    const dom = editor.prosemirrorView.dom;
    const reading = () => {
      dom.inputMode = "none";
      dom.dataset.touchReading = "";
    };
    reading();
    let start: { id: number; x: number; y: number; at: number } | null = null;
    let tap = 0;
    const cancelTap = () => {
      start = null;
      window.clearTimeout(tap);
    };
    let switching = false;
    const down = (e: PointerEvent) => {
      cancelTap();
      if (!e.isPrimary || e.pointerType !== "touch" || dom.inputMode !== "none") return;
      if (window.getSelection()?.isCollapsed === false) return;
      if (!(e.target instanceof Element) || e.target.closest("[contenteditable]") !== dom) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    const up = (e: PointerEvent) => {
      const s = start;
      start = null;
      if (!s || s.id !== e.pointerId) return;
      // A long press or a drag is selecting (or scrolling): stay in reading mode.
      if (e.timeStamp - s.at > 450 || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) return;
      // Let the browser place the caret first; a tap that made a selection isn't a request to type.
      tap = window.setTimeout(() => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return;
        dom.inputMode = "text";
        delete dom.dataset.touchReading;
        // The keyboard only appears for a fresh focus after inputmode changes.
        switching = true;
        dom.blur();
        editor.focus();
        switching = false;
      }, 0);
    };
    const out = () => {
      if (!switching) {
        cancelTap();
        reading();
      }
    };
    dom.addEventListener("pointerdown", down, { passive: true });
    dom.addEventListener("pointerup", up, { passive: true });
    dom.addEventListener("pointercancel", cancelTap);
    dom.addEventListener("focusout", out);
    return () => {
      cancelTap();
      dom.removeEventListener("pointerdown", down);
      dom.removeEventListener("pointerup", up);
      dom.removeEventListener("pointercancel", cancelTap);
      dom.removeEventListener("focusout", out);
      dom.removeAttribute("inputmode");
      delete dom.dataset.touchReading;
    };
  }, [editor, editable]);
}

export default function MaxEditor(props: MaxEditorProps) {
  const dark = useDarkMode();
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });
  const [languages] = useState(() => toEditorCodeLanguages(props.initialContent));
  const lastRemovedLinks = useRef(0);

  const options = {
    schema: maxSchema,
    // Shiki loads the first time a code block needs coloring, not with every page.
    extensions: [SyntaxHighlightingExtension({ createHighlighter: () => import("./shiki").then((m) => m.createHighlighter()) })],
    dictionary: { ...enLocale, multi_column: multiColumnLocales.en, toggle_blocks: { ...enLocale.toggle_blocks, toggle_button: "Toggle content" } } as never,
    domAttributes: { editor: { "aria-label": "Page content", "aria-multiline": "true" } },
    initialContent: languages.blocks.length ? (languages.blocks as never) : undefined,
    uploadFile: async (file: File) => {
      const problem = checkFile(file);
      if (problem) {
        const message = uploadProblemCopy[problem](file.name || "file");
        propsRef.current.onNotice(message, "error");
        throw new Error(message);
      }
      try {
        return await propsRef.current.uploadFile(file);
      } catch (err) {
        propsRef.current.onNotice(err instanceof Error && err.message ? err.message : "The image couldn't be uploaded. Check your connection and try again.", "error");
        throw err;
      }
    },
    // BlockNote throws (and the whole editor stops) if this returns nothing. A brand-new image block
    // has no address yet: give it a harmless one (it shows its "add image" panel). A file that can't
    // be loaded is reported as an error, so the block shows that instead of crashing the page.
    resolveFileUrl: async (url) => {
      if (!url) return "about:blank";
      const resolved = await propsRef.current.resolveFileUrl(url);
      if (!resolved) throw new Error("That file couldn't be loaded.");
      return resolved;
    },
    links: { isValidLink: isLinkAllowed },
    pasteHandler: ({ event, editor: target, defaultPasteHandler }) => {
      const data = event.clipboardData;
      const inCode = target.transact((tr) => !!(tr.selection.$from.parent.type.spec.code && tr.selection.$to.parent.type.spec.code));
      // BlockNote's default binary paste can create audio/video player blocks. Route raw
      // media files through the same attachment path as drag and drop.
      const files = Array.from(data?.files ?? []);
      if (!inCode && files.some((file) => /^(audio|video)\//i.test(file.type)) && !files.some(isArchiveImportFile)) {
        event.preventDefault();
        void insertDroppedFiles(target as MaxEditorType, files);
        return true;
      }
      if (!data || inCode || isBlockNoteClipboard(data.types) || data.types.includes("vscode-editor-data") || data.types.includes("text/markdown") || !data.types.includes("text/html")) return defaultPasteHandler();
      const clean = sanitizeClipboardHtml(data.getData("text/html"));
      if (!clean.html.trim()) return defaultPasteHandler({ prioritizeMarkdownOverHTML: true });
      target.pasteHTML(clean.html);
      if (clean.removedImages || clean.removedMedia) {
        propsRef.current.onNotice(`${clean.removedImages + clean.removedMedia} pasted image or video item${clean.removedImages + clean.removedMedia === 1 ? " was" : "s were"} left out. Drag the image file in, or use /Image, so it's stored privately.`);
      }
      return true;
    },
    tables: { splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true },
    dropCursor: {
      width: 3,
      color: false,
      hooks: {
        computeDropPosition: ({ editor: view, event, defaultPosition }) => {
          const target = blockDropTarget(view as MaxEditorType, event.clientX, event.clientY);
          return target === undefined ? defaultPosition : target && { pos: target.pos, orientation: "block-horizontal" };
        },
      },
    },
  } satisfies Parameters<typeof useCreateBlockNote>[0];
  const collab = props.collab;
  const editor = useCreateBlockNote(
    (collab
      ? collab.withCollaboration({
          ...options,
          initialContent: undefined,
          collaboration: { fragment: collab.fragment, user: collab.user, provider: { awareness: collab.awareness }, showCursorLabels: "activity" },
        })
      : options) as typeof options,
  );

  useEffect(() => {
    props.onReady?.(editor);
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps
  useKeyboardAwareCaret(editor, props.editable);
  useTouchReadingMode(editor, props.editable);

  // Remember the last block where the caret lived so dropping files outside the text can still
  // land at the cursor even after an OS drag briefly blurs the editor.
  const lastFocusedBlockIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!props.editable) return;
    const captureCursor = () => {
      try {
        if (!editor.isFocused()) return;
        const pos = editor.getTextCursorPosition();
        if (pos?.block?.id) lastFocusedBlockIdRef.current = pos.block.id;
      } catch {}
    };
    const unsubscribe = editor.onSelectionChange(captureCursor);
    return () => {
      unsubscribe?.();
      clearFileDropPreview();
    };
  }, [editor, props.editable]);

  // Files dropped on the page outside the text (FileDrop) use the unified image/file drop pipeline.
  useEffect(() => {
    if (!props.editable) return;
    const onInsert = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      const detail = (event as CustomEvent<{ files: File[]; at?: { x: number; y: number } }>).detail;
      void insertDroppedFiles(editor, detail.files, { at: detail.at, cursorBlockId: lastFocusedBlockIdRef.current });
    };
    window.addEventListener(INSERT_FILES_EVENT, onInsert);
    return () => window.removeEventListener(INSERT_FILES_EVENT, onInsert);
  }, [editor, props.editable]);

  const bridge = useMemo<EditorBridgeValue>(
    () => ({
      pages: props.pages,
      navigate: (id) => propsRef.current.navigate(id),
      editImage: (id) => propsRef.current.onEditImage(id, editor),
      renderDatabase: (id, readOnly) => propsRef.current.renderDatabase?.(id, readOnly) ?? null,
      renderSynced: (id) => propsRef.current.renderSynced?.(id) ?? null,
      renderChart: (p, editable, onChange) => propsRef.current.renderChart?.(p, editable, onChange) ?? null,
      renderQuestion: (id, editable, onBind) => propsRef.current.renderQuestion?.(id, editable, onBind) ?? null,
      renderForm: (id, editable, onBind) => propsRef.current.renderForm?.(id, editable, onBind) ?? null,
    }),
    [props.pages, editor],
  );

  const slashItems = () =>
    maxSlashItems(editor, getMultiColumnSlashMenuItems(editor) as never, {
      createDatabase: async () => {
        const id = await propsRef.current.createDatabase?.();
        if (id) insertOrUpdateBlockForSlashMenu(editor, { type: "databaseView", props: { databaseId: id } } as never);
      },
      linkDatabase: () => insertOrUpdateBlockForSlashMenu(editor, { type: "databaseView", props: { databaseId: "" } } as never),
      syncPage: () => insertOrUpdateBlockForSlashMenu(editor, { type: "syncedPage", props: { sourceId: "" } } as never),
      insertChart: () => insertOrUpdateBlockForSlashMenu(editor, { type: "chart", props: {} } as never),
      insertQuestion: async () => {
        const id = await propsRef.current.createQuestion?.();
        insertOrUpdateBlockForSlashMenu(editor, { type: "question", props: { formPageId: id ?? "" } } as never);
      },
      createForm: async () => {
        // The new form appears right here, ready to edit from its block; it's also a page of its own.
        const id = await propsRef.current.createForm?.();
        if (!id) return;
        insertOrUpdateBlockForSlashMenu(editor, { type: "formEmbed", props: { formPageId: id } } as never);
      },
      embedForm: () => insertOrUpdateBlockForSlashMenu(editor, { type: "formEmbed", props: { formPageId: "" } } as never),
      createSubpage: async () => {
        const page = await propsRef.current.createSubpage();
        if (!page) return;
        insertOrUpdateBlockForSlashMenu(editor, { type: "pageLink", props: { pageId: page.id } } as never);
        propsRef.current.navigate(page.id);
      },
      linkPage: () => {
        setTimeout(() => editor.getExtension(SuggestionMenu)?.openSuggestionMenu("@"), 0);
      },
    });

  const mentionItems = (query: string) => {
    const q = normalizeSearch(query);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const dates: [string, Date][] = [["today", now], ["tomorrow", new Date(now.getTime() + 86_400_000)], ["yesterday", new Date(now.getTime() - 86_400_000)], ["next week", new Date(now.getTime() + 7 * 86_400_000)]];
    const typed = query.trim() && /\d/.test(query) ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(query.trim()) ? `${query.trim()}T00:00:00` : `${query} ${/\d{4}/.test(query) ? "" : now.getFullYear()}`) : null;
    const dateItems = [
      ...(typed && !Number.isNaN(typed.getTime()) ? [["date", typed] as [string, Date]] : []),
      ...dates.filter(([label]) => !q || label.startsWith(q)),
    ].map(([, d]) => ({
      title: formatMentionDate(iso(d)),
      subtext: d.toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
      icon: <CalendarDays size={16} />,
      group: "Date",
      onItemClick: () => editor.insertInlineContent([{ type: "dateMention", props: { date: iso(d) } } as never, " "]),
    }));
    const pageItems = [...propsRef.current.pages.entries()]
      .filter(([, p]) => !q || normalizeSearch(p.title || "untitled").includes(q))
      .slice(0, 12)
      .map(([id, p]) => ({
        title: p.title || "Untitled",
        icon: <PageIcon icon={p.icon} kind={p.kind} />,
        group: "Link to page",
        onItemClick: () => editor.insertInlineContent([{ type: "pageMention", props: { pageId: id, title: p.title } } as never, " "]),
      }));
    return [...pageItems, ...dateItems];
  };

  const dir = props.dir === "auto" || !props.dir ? undefined : props.dir;

  const rootRef = useRef<HTMLDivElement>(null);
  // Images open full screen: double-click while editing, a single click on read-only pages.
  const [viewer, setViewer] = useState<{ images: ViewerImage[]; start: number } | null>(null);
  const openImage = (target: EventTarget | null) => {
    const img = (target as HTMLElement | null)?.closest?.(".bn-visual-media") as HTMLImageElement | null;
    if (!img || img.tagName !== "IMG" || !img.src || !rootRef.current) return false;
    const all = [...rootRef.current.querySelectorAll<HTMLImageElement>("img.bn-visual-media")].filter((i) => i.src);
    const images = all.map((i) => ({ src: i.currentSrc || i.src, caption: i.closest("[data-content-type]")?.querySelector(".bn-file-caption")?.textContent?.trim() ?? i.alt ?? "" }));
    setViewer({ images, start: Math.max(0, all.indexOf(img)) });
    return true;
  };

  return (
    <EditorBridge.Provider value={bridge}>
      {viewer && <ImageViewer images={viewer.images} start={viewer.start} onClose={() => setViewer(null)} />}
      {/* Blank-canvas clicks focus the end of the document; block shortcuts are handled here. */}
      <div
        ref={rootRef}
        className="lx-editor"
        dir={dir}
        spellCheck={props.spellcheck !== false}
        data-readonly={!props.editable || undefined}
        data-small={props.smallText || undefined}
        data-density={props.density === "compact" ? "compact" : undefined}
        data-font={props.font && props.font !== "default" ? props.font : undefined}
        onPointerDown={(event) => {
          if (!props.editable || event.pointerType === "touch" || event.button !== 0 || !isBlankEditorTarget(event.target)) return;
          event.preventDefault();
          focusEditorEnd(editor);
        }}
        onDoubleClickCapture={(event) => {
          if (props.editable && openImage(event.target)) event.preventDefault();
        }}
        onClickCapture={(event) => {
          if (!props.editable && openImage(event.target)) {
            event.preventDefault();
            return;
          }
          // Internal page links open the page, like Notion (Cmd/Ctrl-click opens a new tab).
          const a = (event.target as HTMLElement).closest?.("a[href^='/p/']") as HTMLAnchorElement | null;
          if (!a || a.closest(".mx-pagelink, .mx-mention")) return;
          event.preventDefault();
          event.stopPropagation();
          const pageId = pageIdFromPath(a.getAttribute("href"));
          if (!pageId) return;
          if (event.metaKey || event.ctrlKey) window.open(`/p/${pageId}`, "_blank", "noopener");
          else propsRef.current.navigate(pageId);
        }}
        onClick={(event) => {
          if (!props.editable || !(event.nativeEvent instanceof PointerEvent) || event.nativeEvent.pointerType !== "touch") return;
          if (!isBlankEditorTarget(event.target) || window.getSelection()?.isCollapsed === false) return;
          focusEditorEnd(editor);
        }}
        onDragOverCapture={(event) => {
          if (!props.editable || !event.dataTransfer?.types.includes("Files")) return;
          event.preventDefault();
          previewFileDrop(editor, event, lastFocusedBlockIdRef.current);
        }}
        onDragLeaveCapture={(event) => {
          if (!event.dataTransfer?.types.includes("Files")) return;
          const next = event.relatedTarget as Node | null;
          if (!next || !rootRef.current?.contains(next)) clearFileDropPreview();
        }}
        onDropCapture={(event) => {
          clearFileDropPreview();
          if (handleBlockDrop(editor, event)) return;
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (!props.editable || !files.length || files.some(isArchiveImportFile)) return;
          event.preventDefault();
          event.stopPropagation();
          void insertDroppedFiles(editor, files, {
            at: { x: event.clientX, y: event.clientY },
            cursorBlockId: lastFocusedBlockIdRef.current,
          });
        }}
        onKeyDownCapture={(event) => {
          if (!props.editable || !(event.metaKey || event.ctrlKey) || event.altKey || !editor.isFocused()) return;
          const key = event.key.toLowerCase();
          if (event.shiftKey && key === "h") {
            const last = lastBlockColor();
            if (!last) return;
            const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
            if (applyBlockColor(editor, blocks, last)) event.preventDefault();
            return;
          }
          if (event.shiftKey || key !== "d") return;
          event.preventDefault();
          const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
          runBlockAction(editor, "duplicate", blocks as never);
          announce("Duplicated");
        }}
      >
        <BlockNoteView
          editor={editor}
          editable={props.editable}
          theme={dark ? "dark" : "light"}
          slashMenu={false}
          formattingToolbar={false}
          sideMenu={false}
          onChange={() => {
            if (embedYouTubeVideos(editor)) return;
            const links = normalizeEditorLinks(editor.document as unknown[]);
            if (links.removed && links.removed !== lastRemovedLinks.current) {
              propsRef.current.onNotice(`${links.removed} link${links.removed === 1 ? "" : "s"} couldn't be kept (only web, email and page links are allowed). The text stays.`);
            }
            lastRemovedLinks.current = links.removed;
            propsRef.current.onChange(fromEditorCodeLanguages(links.blocks, languages.restore));
          }}
        >
          <SuggestionMenuController triggerCharacter="/" getItems={async (query) => searchSlashItems(slashItems(), query)} />
          <SuggestionMenuController triggerCharacter="@" getItems={async (query) => mentionItems(query)} />
          <FormattingToolbarController formattingToolbar={MaxFormattingToolbar} />
          <MaxSideMenuController dir={dir === "rtl" ? "rtl" : "ltr"} />
        </BlockNoteView>
      </div>
    </EditorBridge.Provider>
  );
}

/** Keep the touch row small; secondary formatting stays available without sideways hunting. */
function MaxFormattingToolbar() {
  const mode = useUIMode();
  const editor = useBlockNoteEditor(maxSchema);
  const Components = useComponentsContext()!;
  const [narrow, setNarrow] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const items = getFormattingToolbarItems().map((item) =>
    item.key === "blockTypeSelect" ? <MaxBlockTypeMenu key={item.key} /> :
    item.key === "colorStyleButton" ? <InlineColorButton key={item.key} /> : item);
  const commentButton = (
    <Components.FormattingToolbar.Button
      key="maxCommentButton"
      className="bn-button"
      label="Comment"
      mainTooltip="Comment on this block"
      icon={<MessageSquare size={16} />}
      onClick={() => {
        const block = editor.getSelection()?.blocks[0] ?? editor.getTextCursorPosition().block;
        const pageId = pageIdFromPath(window.location.pathname);
        if (pageId && block?.id) {
          document.dispatchEvent(new CustomEvent("max:comment", { detail: { pageId, blockId: block.id } }));
        }
      }}
    >
      Comment
    </Components.FormattingToolbar.Button>
  );
  if (mode !== "mobile" && !narrow) return <FormattingToolbar>{[commentButton, ...items]}</FormattingToolbar>;
  // A floating pill above the keyboard: insert, block type, bold, italic | undo, redo | more, done.
  // Everything else is one tap away in More.
  const primary = new Set(["blockTypeSelect", "boldStyleButton", "italicStyleButton"]);
  return (
    <div className="max-touch-formatting" data-expanded={more || undefined}>
      {more && <div className="max-touch-secondary" role="group" aria-label="More formatting">
        {items.filter((item) => !primary.has(String(item.key)))}
        {([
          { action: "duplicate", label: "Duplicate block", icon: <Copy size={18} /> },
          { action: "up", label: "Move block up", icon: <ArrowUp size={18} /> },
          { action: "down", label: "Move block down", icon: <ArrowDown size={18} /> },
          { action: "delete", label: "Delete block", icon: <Trash2 size={18} /> },
        ] as const).map(({ action, label, icon }) => <Components.FormattingToolbar.Button key={action} className="bn-button" label={label} mainTooltip={label} icon={icon} onClick={() => {
          const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
          runBlockAction(editor, action, blocks as never);
          announce(action === "delete" ? "Block deleted. Undo is available in More formatting." : label);
        }} />)}
      </div>}
      <FormattingToolbar>
        <MobileInsertButton />
        {items.filter((item) => primary.has(String(item.key)))}
        <span className="max-touch-sep" aria-hidden />
        <Components.FormattingToolbar.Button className="bn-button" label="Undo" mainTooltip="Undo" icon={<Undo2 size={18} />} onClick={() => editor.undo()} />
        <Components.FormattingToolbar.Button className="bn-button" label="Redo" mainTooltip="Redo" icon={<Redo2 size={18} />} onClick={() => editor.redo()} />
        <span className="max-touch-sep" aria-hidden />
        <Components.FormattingToolbar.Button className="bn-button" label="More formatting" mainTooltip="More formatting" icon={<Ellipsis size={20} />} isSelected={more} onClick={() => setMore(!more)} />
        <Components.FormattingToolbar.Button className="bn-button max-touch-done" label="Done editing" mainTooltip="Done editing" icon={<Check size={18} />} onClick={() => { setMore(false); editor.blur(); }} />
      </FormattingToolbar>
    </div>
  );
}

/** A bounded, grouped Turn into menu; keep the editor's current selection while the menu is open. */
const TEXT_BLOCK_TYPES = new Set(["paragraph", "heading", "quote", "bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"]);
function MaxBlockTypeMenu() {
  const editor = useBlockNoteEditor(maxSchema);
  const Components = useComponentsContext()!;
  const { Root, Trigger, Dropdown, Item } = Components.Generic.Menu;
  const portalElement = usePortalElement();
  const mode = useUIMode();
  const blocks = useEditorState({
    editor,
    selector: ({ editor }) => (editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block])
      .filter((b) => TEXT_BLOCK_TYPES.has(b.type)),
  });
  const items = useMemo(() => blockTypeSelectItems(editor as never)
    .filter((item) => TEXT_BLOCK_TYPES.has(item.type) && item.type in editor.schema.blockSchema && Number(item.props?.level ?? 1) <= 3), [editor]);
  if (!blocks.length) return null;
  const matches = (item: (typeof items)[number]) => blocks.every((block) => {
    const props = block.props as Record<string, unknown>;
    return block.type === item.type && Object.entries(item.props ?? {}).every(([k, v]) => k === "isToggleable" || props[k] === v)
      && (item.type !== "heading" || Boolean(props.isToggleable) === Boolean(item.props?.isToggleable));
  });
  const selected = items.find(matches);
  const selectedName = selected?.name ?? "Turn into";
  const group = (item: (typeof items)[number]) => item.type === "heading" ? (item.props?.isToggleable ? "Toggle headings" : "Headings")
    : item.type === "paragraph" || item.type === "quote" ? "Text" : "Lists";
  return (
    <Root portalElement={portalElement} preventFocusOnOpen={mode === "mobile"}>
      <Trigger>
        <Components.FormattingToolbar.Button className="bn-button max-block-type-trigger" label={`Block type: ${selectedName}`} mainTooltip="Turn into"
          icon={<span className="max-block-type-current">{selected?.icon ? <selected.icon size={16} aria-hidden /> : <span className="max-block-type-fallback" aria-hidden>T</span>}<span>{selectedName}</span><ChevronDown size={13} aria-hidden /></span>} />
      </Trigger>
      <Dropdown className="bn-menu-dropdown lx-block-type-menu">
        {["Text", "Headings", "Lists", "Toggle headings"].map((name) => {
          const options = items.filter((item) => group(item) === name);
          if (!options.length) return null;
          return <div key={name} className="lx-block-type-group">
            <div className="lx-block-type-label">{name}</div>
            {options.map((item) => (
              <Item key={item.name} className="bn-menu-item lx-block-type-item"
                icon={item.icon ? <item.icon size={17} aria-hidden /> : undefined}
                onClick={() => {
                  editor.transact(() => {
                    for (const block of blocks) {
                      if (!editor.getBlock(block.id)) continue;
                      const props = item.type === "heading" ? { ...item.props, isToggleable: Boolean(item.props?.isToggleable) } : item.props;
                      editor.updateBlock(block.id, { type: item.type, props } as never);
                    }
                  });
                  editor.focus();
                }}>
                <span className="lx-block-type-name">{item.name}</span>
                {matches(item) && <Check size={14} className="ms-auto shrink-0" aria-hidden />}
              </Item>
            ))}
          </div>;
        })}
      </Dropdown>
    </Root>
  );
}

/** On phones the formatting toolbar sits above the keyboard; it starts with "+" to open the block menu. */
function MobileInsertButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor(maxSchema);
  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      label="Insert block"
      mainTooltip="Insert block"
      icon={<Plus size={18} />}
      onClick={() => {
        const block = editor.getTextCursorPosition().block;
        const empty = block.type === "paragraph" && Array.isArray(block.content) && block.content.length === 0;
        if (!empty) editor.setTextCursorPosition(editor.insertBlocks([{ type: "paragraph" }], block, "after")[0], "end");
        editor.getExtension(SuggestionMenu)?.openSuggestionMenu("/");
      }}
    />
  );
}

/** A YouTube link dropped into the generic video block becomes a YouTube block. */
function embedYouTubeVideos(editor: MaxEditorType): boolean {
  const found: { id: string; videoId: string; start?: number; caption: string }[] = [];
  const walk = (blocks: { id: string; type: string; props: Record<string, unknown>; children?: unknown[] }[]) => {
    for (const b of blocks) {
      const yt = b.type === "video" ? parseYouTube(String(b.props.url ?? "")) : null;
      if (yt) found.push({ id: b.id, videoId: yt.id, start: yt.start, caption: String(b.props.caption ?? "") });
      if (b.children?.length) walk(b.children as typeof blocks);
    }
  };
  walk(editor.document as never);
  if (!found.length) return false;
  queueMicrotask(() => {
    for (const v of found) if (editor.getBlock(v.id)) editor.replaceBlocks([v.id], [{ type: "youtube", props: { videoId: v.videoId, start: v.start ?? 0, caption: v.caption } } as never]);
  });
  return true;
}
