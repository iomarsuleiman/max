"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "@/components/icons";
import { Button, Dialog } from "@/components/ui";
import { TrashPanel } from "./TrashPanel";

/** Mounted at the workspace shell so closing mobile navigation cannot unmount the popup. */
export function TrashDialog() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("max:open-trash", show);
    return () => window.removeEventListener("max:open-trash", show);
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Trash" bodyClassName="min-w-0 overflow-x-hidden overflow-y-auto px-2 py-2" footer={
      <Button variant="ghost" className="w-full justify-start gap-2" onClick={() => { setOpen(false); router.push("/trash"); }}>
        <Trash2 className="size-4 shrink-0" aria-hidden /> Go to trash
      </Button>
    }>
      {open && <TrashPanel compact onNavigate={() => setOpen(false)} />}
    </Dialog>
  );
}
