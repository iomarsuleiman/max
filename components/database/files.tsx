"use client";

import { useRef, useState } from "react";
import { Download, ExternalLink, FileText, Trash2, Upload } from "@/components/icons";
import { ButterflyLoader } from "@/components/brand/Logo";
import { Button, Dialog, cn } from "@/components/ui";
import { notifyError } from "@/components/workspace/context";
import { useOp } from "@/lib/client/data";
import { useUploader } from "@/lib/client/upload";
import type { PropertyValue } from "@/lib/domain/types";

/**
 * Files & media values: references ("a:<asset>", "f:<form upload>") resolved on view through
 * files.resolve, which checks access and makes short-lived links. Nothing here stores a URL.
 */

export type ResolvedFile = { ref: string; missing?: true; name?: string; type?: string; size?: number; url?: string };

const refsOf = (value: PropertyValue | undefined) => (Array.isArray(value) ? value.filter((v) => /^[af]:/.test(v)) : []);
const isImage = (f: ResolvedFile) => !!f.url && /^image\/(jpeg|png|gif|webp|avif|svg\+xml)$/.test(f.type ?? "");
/** A small version for cells and cards (the full file stays for the preview). */
const thumb = (f: ResolvedFile, width: 96 | 160 | 320) => (!f.url ? "" : f.type === "image/svg+xml" ? f.url : `/api/thumb?w=${width}&u=${encodeURIComponent(f.url)}`);
const sizeLabel = (n?: number) => (n === undefined ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** With the row's id, people the database is shared with can see its files too (only that row's). */
function useFiles(refs: string[], recordId?: string) {
  const q = useOp<{ files: ResolvedFile[] }>("files.resolve", refs.length ? { refs, ...(recordId ? { recordId } : {}) } : "skip");
  return { files: q.data?.files ?? [], loading: !!refs.length && !q.data && !q.error };
}

/**
 * Thumbnails for images and named chips for other files. Purely visual: the cell (or card) around
 * it is the control, and its editor offers previews and downloads.
 */
export function FilesView({ value, compact, recordId }: { value: PropertyValue | undefined; compact?: boolean; recordId?: string }) {
  const refs = refsOf(value);
  const { files, loading } = useFiles(refs, recordId);
  if (!refs.length) return null;
  if (loading) return <span className="inline-flex items-center gap-1.5 text-[12.5px] text-fg-3"><ButterflyLoader className="size-3.5" decorative /> {refs.length} file{refs.length === 1 ? "" : "s"}</span>;
  const shown = files.filter((f) => !f.missing);
  const box = compact ? "size-6" : "size-10";
  return (
    <span className={cn("flex items-center gap-1.5", compact ? "overflow-hidden" : "flex-wrap")} aria-label={`${shown.length} file${shown.length === 1 ? "" : "s"}: ${shown.map((f) => f.name).join(", ")}`}>
      {shown.map((f) =>
        isImage(f) ? (
          <span key={f.ref} className={cn("shrink-0 overflow-hidden rounded-[5px] bg-surface-2 shadow-[0_0_0_1px_var(--line)]", box)}>
            <img src={thumb(f, 96)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
          </span>
        ) : (
          <span key={f.ref} className="inline-flex max-w-44 shrink-0 items-center gap-1 rounded-[5px] bg-surface-2 px-1.5 py-0.5 text-[12.5px] shadow-[0_0_0_1px_var(--line)]">
            <FileText className="size-3.5 shrink-0 text-fg-3" aria-hidden />
            <span className="truncate">{f.name}</span>
          </span>
        ),
      )}
      {files.length > shown.length && <span className="shrink-0 text-[12px] text-fg-3">{files.length - shown.length} unavailable</span>}
    </span>
  );
}

/**
 * A gallery card's picture: the record's cover when it has one, otherwise the first image in its
 * Files & media properties (same request as the thumbnails, so nothing extra loads).
 */
export function FilesCover({ value, fallback, recordId }: { value: PropertyValue | undefined; fallback: React.ReactNode; recordId?: string }) {
  const refs = refsOf(value);
  const { files } = useFiles(refs, recordId);
  const image = files.find(isImage);
  if (!image) return <>{fallback}</>;
  return (
    <span className="block h-28 w-full overflow-hidden bg-surface-2">
      <img src={thumb(image, 320)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
    </span>
  );
}

/** Full-size view of one file, with the others a click away and a download. */
function FilePreview({ files, index, onIndex, onClose }: { files: ResolvedFile[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const f = files[index];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={f.name ?? "File"} description={[f.type, sizeLabel(f.size)].filter(Boolean).join(" · ")} size="xl">
      <div className="grid gap-4" onClick={(e) => e.stopPropagation()}>
        {isImage(f) ? (
          <img src={f.url} alt={f.name ?? ""} className="mx-auto max-h-[70vh] w-auto max-w-full rounded-lg object-contain" />
        ) : f.type === "application/pdf" ? (
          <iframe src={f.url} title={f.name ?? "PDF"} className="h-[70vh] w-full rounded-lg bg-surface-2" sandbox="allow-same-origin allow-downloads" />
        ) : (
          <div className="grid place-items-center gap-2 rounded-lg bg-surface-2 py-12 text-fg-2">
            <FileText className="size-8 text-fg-3" aria-hidden />
            <p className="text-[14px]">No preview for this kind of file.</p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {files.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto" role="list" aria-label="Files in this cell">
              {files.map((x, i) => (
                <button key={x.ref} type="button" role="listitem" aria-current={i === index || undefined} onClick={() => onIndex(i)} className={cn("size-10 shrink-0 overflow-hidden rounded-md bg-surface-2 shadow-[0_0_0_1px_var(--line)]", i === index && "shadow-[0_0_0_2px_var(--accent)]")} aria-label={x.name}>
                  {isImage(x) ? (
                    <img src={thumb(x, 96)} alt="" className="size-full object-cover" />
                  ) : (
                    <FileText className="m-auto size-4 text-fg-3" aria-hidden />
                  )}
                </button>
              ))}
            </div>
          )}
          <span className="ms-auto flex gap-2">
            <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium text-fg-2 hover:bg-hover hover:text-fg">
              <ExternalLink className="size-3.5" aria-hidden /> Open
            </a>
            <a href={f.url} download={f.name} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[13px] font-medium text-accent-fg hover:bg-accent-hover">
              <Download className="size-3.5" aria-hidden /> Download
            </a>
          </span>
        </div>
      </div>
    </Dialog>
  );
}

/** The cell's editor: what's there (with remove), and uploads straight into the cell. */
export function FilesEditor({ value, onSave, databaseId, recordId, readOnly = false }: { value: PropertyValue | undefined; onSave: (v: unknown) => void; databaseId: string; recordId?: string; readOnly?: boolean }) {
  const refs = refsOf(value);
  const { files, loading } = useFiles(refs, recordId);
  const upload = useUploader();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);
  const available = files.filter((f) => !f.missing);
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    const chosen = [...list].slice(0, 20 - refs.length);
    setBusy(chosen.length);
    const added: string[] = [];
    for (const file of chosen) {
      try {
        const url = await upload(file, databaseId);
        added.push(`a:${url.replace(/^max-asset:\/\//, "")}`);
      } catch (err) {
        notifyError(err, `“${file.name}” didn't upload.`);
      }
      setBusy((n) => n - 1);
    }
    if (added.length) onSave([...refs, ...added]);
  };
  return (
    <div className="files-editor w-72 p-1.5" data-previewing={preview !== null || undefined} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!readOnly) void add(e.dataTransfer.files); }}>
      {loading ? (
        <p className="flex items-center gap-2 px-2 py-2 text-[13px] text-fg-3"><ButterflyLoader className="size-3.5" decorative /> Loading files…</p>
      ) : files.length ? (
        <ul className="mb-1 grid max-h-64 gap-0.5 overflow-y-auto" aria-label="Files">
          {files.map((f) => (
            <li key={f.ref} className="group flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-hover">
              <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded bg-surface-2">
                {isImage(f) ? (
                  <img src={thumb(f, 96)} alt="" className="size-full object-cover" />
                ) : (
                  <FileText className="size-4 text-fg-3" aria-hidden />
                )}
              </span>
              {f.missing ? (
                <span className="min-w-0 flex-1 truncate text-[13px] text-fg-3">Unavailable file</span>
              ) : (
                <button type="button" aria-label={`Preview ${f.name}`} onClick={() => setPreview(available.indexOf(f))} className="min-w-0 flex-1 text-start">
                  <span className="block truncate text-[13px] hover:underline">{f.name}</span>
                  <span className="block text-[11.5px] text-fg-3">{sizeLabel(f.size)}</span>
                </button>
              )}
              {!readOnly && <button type="button" aria-label={`Remove ${f.name ?? "file"}`} onClick={() => onSave(refs.filter((r) => r !== f.ref).length ? refs.filter((r) => r !== f.ref) : null)} className="grid size-7 place-items-center rounded-md text-fg-3 opacity-0 hover:bg-surface-2 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100">
                <Trash2 className="size-3.5" />
              </button>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 py-2 text-[13px] text-fg-3">{readOnly ? "No files." : "No files yet. Drop files here or upload."}</p>
      )}
      {preview !== null && available[preview] && <FilePreview files={available} index={preview} onIndex={setPreview} onClose={() => setPreview(null)} />}
      {!readOnly && <input ref={input} type="file" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />}
      {!readOnly && <Button size="sm" variant="ghost" className="w-full justify-start" icon={busy ? <ButterflyLoader className="size-3.5" decorative /> : <Upload className="size-3.5" />} disabled={!!busy || refs.length >= 20} onClick={() => input.current?.click()}>
        {busy ? `Uploading ${busy}…` : refs.length >= 20 ? "20 files is the most a cell holds" : "Upload files"}
      </Button>}
    </div>
  );
}
