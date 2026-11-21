"use client";

import { Topbar } from "@/components/workspace/Topbar";
import { MyWork } from "@/components/work/MyWork";

export default function WorkPage() {
  return (
    <>
      <Topbar crumbs={[{ href: "/work", title: "My work" }]} />
      <MyWork />
    </>
  );
}
