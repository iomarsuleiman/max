import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftPrefix, latestDraft } from "@/components/page/useDocumentSync";
import { RequestScope, useCall } from "@/lib/client/data";
import { writeLocal } from "@/lib/client/storage";
import { activeWorkspace, switchWorkspace } from "@/lib/client/workspace";

beforeEach(() => {
  const values = new Map<string, string>();
  const storage = {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { localStorage: storage, location: { pathname: "/home" } });
});

afterEach(() => {
  switchWorkspace(null, "/home");
  vi.unstubAllGlobals();
});

describe("client draft recovery", () => {
  it("finds the latest draft in the account, workspace and page and only clears the acknowledged version", () => {
    const scope = draftPrefix("alice", "space123", "page");
    const previous = { baseRevision: 1, at: 1, blocks: ["original"] };
    const newer = { baseRevision: 1, at: 2, blocks: ["newer"] };
    writeLocal(scope + "tab-a:1", previous);
    const recovered = latestDraft(scope);
    expect(recovered).toEqual({ ...previous, key: scope + "tab-a:1" });

    writeLocal(scope + "tab-a:2", newer);
    writeLocal(scope + "tab-b:1", { ...newer, at: 3 });
    for (const other of [
      draftPrefix("bob", "space123", "page"),
      draftPrefix("alice", null, "page"),
      draftPrefix("alice", "space123", "other"),
    ]) writeLocal(other + "tab-c:1", { ...newer, at: 99 });
    if (recovered) expect(writeLocal(recovered.key, null)).toBe(true);
    expect(latestDraft(scope)?.key).toBe(scope + "tab-b:1");
    writeLocal(scope + "tab-b:1", null);
    expect(latestDraft(scope)?.key).toBe(scope + "tab-a:2");
  });

  it("reports quota and blocked storage failures", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("Quota", "QuotaExceededError"); });
    expect(writeLocal("draft", { blocks: [] })).toBe(false);
    expect(writeLocal("draft", null)).toBe(true);
    vi.stubGlobal("window", { get localStorage() { throw new DOMException("Blocked", "SecurityError"); } });
    expect(writeLocal("draft", { blocks: [] })).toBe(false);
    expect(latestDraft("draft")).toBeNull();
  });

  it.each([null, "space123"])("sends a departing editor save to workspace %s after switching", async (workspaceId) => {
    const fetchOp = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ result: { revision: 2 } }));
    vi.stubGlobal("fetch", fetchOp);
    function mountCall() {
      let call: ReturnType<typeof useCall> | undefined;
      function Editor() {
        call = useCall();
        return null;
      }
      renderToString(createElement(RequestScope, { value: { accountId: "alice", workspaceId } }, createElement(Editor)));
      if (!call) throw new Error("Editor did not mount");
      return call;
    }
    const save = mountCall();
    switchWorkspace("space456", "/home");
    expect(activeWorkspace()).toBe("space456");
    const args = { pageId: "page", baseRevision: 1, blocks: [] };
    await save("documents.save", args);
    expect(fetchOp).toHaveBeenCalledWith("/api/local/ops", expect.objectContaining({
      body: JSON.stringify({ op: "documents.save", args, kind: "mutation", ...(workspaceId ? { ws: workspaceId } : {}) }),
    }));
  });
});
