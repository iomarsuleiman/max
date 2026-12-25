"use client";

import { pageHref } from "@/lib/pageUrl";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowLeftToLine, ArrowRightToLine, ArrowUp, Copy, CornerUpRight, ExternalLink, Link2, PanelRight, PenLine, RectangleHorizontal, Star, StarOff, Trash2 } from "@/components/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui";
import { dateTime } from "@/lib/client/format";
import { useOp } from "@/lib/client/data";
import type { NavPage, PageGetResult } from "@/lib/client/types";
import { Avatar } from "./Sidebar";
import { useWorkspace } from "./context";

/** Read only while the menu is open, so the sidebar itself never carries (or resends) timestamps. */
function LastEdited({ pageId }: { pageId: string }) {
  const updatedAt = useOp<PageGetResult>("pages.get", { id: pageId }).data?.page.updatedAt;
  return <span className="min-h-[1lh]">{updatedAt ? dateTime(updatedAt) : ""}</span>;
}

/** The actions available for a page everywhere it appears (sidebar rows, favorites, search). */
export function PageMenu({
  page,
  trigger,
  onRename,
  onMove,
  align = "start",
}: {
  page: NavPage;
  trigger: ReactNode;
  onRename?: () => void;
  onMove?: (dir: "up" | "down" | "indent" | "outdent") => void;
  align?: "start" | "end";
}) {
  const ws = useWorkspace();
  const router = useRouter();
  const fav = !!page.favoriteRank;
  const editorName = ws.settings?.displayName || ws.identity.name || "You";
  return (
    <Menu>
      <MenuTrigger asChild>{trigger}</MenuTrigger>
      <MenuContent align={align} className="w-60">
        <MenuLabel>{page.kind === "database" ? "Database" : "Page"}</MenuLabel>
        <MenuItem icon={fav ? <StarOff /> : <Star />} onSelect={() => ws.toggleFavorite(page._id, !fav)}>
          {fav ? "Remove from Favorites" : "Add to Favorites"}
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Link2 />} onSelect={() => ws.copyLink(page._id)}>
          Copy link
        </MenuItem>
        <MenuItem icon={<Copy />} onSelect={() => ws.duplicatePage(page._id)} shortcut="⌘⇧D">
          Duplicate
        </MenuItem>
        {onRename && (
          <MenuItem icon={<PenLine />} onSelect={onRename} shortcut="F2">
            Rename
          </MenuItem>
        )}
        <MenuItem icon={<CornerUpRight />} onSelect={() => ws.setMoveTarget(page._id)} shortcut="⌘⇧P">
          Move to…
        </MenuItem>
        {onMove && (
          <>
            <MenuSeparator />
            <MenuItem icon={<ArrowUp />} onSelect={() => onMove("up")} shortcut="⌥⇧↑">
              Move up
            </MenuItem>
            <MenuItem icon={<ArrowDown />} onSelect={() => onMove("down")} shortcut="⌥⇧↓">
              Move down
            </MenuItem>
            <MenuItem icon={<ArrowRightToLine className="flip-rtl" />} onSelect={() => onMove("indent")} shortcut="⌥⇧→">
              Nest under page above
            </MenuItem>
            <MenuItem icon={<ArrowLeftToLine className="flip-rtl" />} onSelect={() => onMove("outdent")} shortcut="⌥⇧←">
              Move out one level
            </MenuItem>
          </>
        )}
        <MenuSeparator />
        <MenuItem icon={<PanelRight />} onSelect={() => ws.openPage(page._id, { mode: "side" })}>
          Open in side peek
        </MenuItem>
        <MenuItem icon={<RectangleHorizontal />} onSelect={() => ws.openPage(page._id, { mode: "center" })}>
          Open in center peek
        </MenuItem>
        <MenuItem icon={<ExternalLink />} onSelect={() => window.open(pageHref(page._id, page.title), "_blank", "noopener")}>
          Open in new tab
        </MenuItem>
        <MenuItem icon={<Trash2 />} danger onSelect={() => ws.archivePage(page._id)}>
          Move to trash
        </MenuItem>
        <MenuSeparator />
        <div className="grid gap-1 px-2 pb-1.5 pt-1 text-[11.5px] leading-snug text-fg-3">
          <span>Last edited</span>
          <div className="flex items-center gap-1.5 text-fg-2">
            <Avatar name={editorName} url={ws.identity.imageUrl ?? null} size={15} />
            <span className="truncate font-medium">{editorName}</span>
          </div>
          <LastEdited pageId={page._id} />
          <button type="button" className="sr-only" onClick={() => router.push("/trash")}>
            Open trash
          </button>
        </div>
      </MenuContent>
    </Menu>
  );
}
