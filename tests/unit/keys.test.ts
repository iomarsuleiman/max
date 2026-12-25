import { describe, expect, it } from "vitest";
import { keyLabel } from "@/lib/client/keys";
import { SHORTCUTS } from "@/lib/client/shortcuts";

describe("shortcut labels", () => {
  it("use the names on the keyboard in front of you", () => {
    const other = (keys: string) => keyLabel(keys, false);
    expect(other("⌘K")).toBe("Ctrl+K");
    expect(other("⌘⇧D")).toBe("Ctrl+Shift+D");
    expect(other("⌘ ⌥ N")).toBe("Ctrl+Alt+N");
    expect(other("⌘\\")).toBe("Ctrl+\\");
    expect(other("⌘ ⇧ ⌫")).toBe("Ctrl+Shift+Backspace");
    expect(other("⌥ ↑ / ⌥ ↓")).toBe("Alt+↑ / Alt+↓");
    expect(other("⌘-click")).toBe("Ctrl+click");
    expect(other("⌘ K (with text selected)")).toBe("Ctrl+K (with text selected)");
    expect(other("↵ in the title")).toBe("Enter in the title");
    // Workspaces switch with Alt+1–9 off the Mac (components/workspace/Workspaces.tsx).
    expect(other("⌃ 1 … 9")).toBe("Alt+1 … 9");
    expect(other("F2")).toBe("F2");
    expect(keyLabel("⌘⇧D", true)).toBe("⌘⇧D");
  });

  it("leave no Mac symbols in the list of shortcuts on other keyboards", () => {
    for (const s of SHORTCUTS) expect(keyLabel(s.keys, false)).not.toMatch(/[⌘⌃⌥⇧⌫↵]/);
  });
});
