"use client";

import { Topbar } from "@/components/workspace/Topbar";
import { WhatsNew } from "@/components/updates/Updates";

export default function WhatsNewPage() {
  return (
    <>
      <Topbar crumbs={[{ href: "/whats-new", title: "What's new" }]} />
      <WhatsNew />
    </>
  );
}
