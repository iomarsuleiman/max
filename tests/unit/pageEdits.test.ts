import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { peekEdit, settleEdit, showEdit, useLivePage } from "@/lib/client/pageEdits";

describe("changes in progress", () => {
  it("stay until the server answers for that value, and no longer", () => {
    showEdit("p", { title: "Dra" });
    showEdit("p", { title: "Draft" });
    showEdit("p", { icon: "📄" });
    // An older save finishing doesn't undo what's been typed since.
    settleEdit("p", { title: "Dra" });
    expect(peekEdit("p")).toEqual({ title: "Draft", icon: "📄" });
    settleEdit("p", { title: "Draft" });
    expect(peekEdit("p")).toEqual({ icon: "📄" });
    settleEdit("p", { icon: "📄" });
    expect(peekEdit("p")).toBeUndefined();
  });

  it("can take an icon away or empty a title", () => {
    showEdit("q", { icon: null, title: "" });
    expect(peekEdit("q")).toEqual({ icon: null, title: "" });
    settleEdit("q", { icon: null });
    settleEdit("q", { title: "" });
    expect(peekEdit("q")).toBeUndefined();
  });

  it("are left out of server-rendered markup", () => {
    showEdit("r", { title: "Only in this browser" });
    const Row = () => createElement("b", null, useLivePage({ _id: "r", title: "Saved", icon: null }).title);
    expect(renderToString(createElement(Row))).toBe("<b>Saved</b>");
    settleEdit("r", { title: "Only in this browser" });
  });
});
