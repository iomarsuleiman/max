/**
 * Shortcuts are written once, the Mac way ("⌘⇧D"), and shown with the names on the keyboard in front of you.
 * ⌃ becomes Alt: off the Mac, browsers keep Ctrl+1–9 for their own tabs (see useWorkspaceShortcuts).
 */
const NAMES: Record<string, string> = { "⌘": "Ctrl", "⌃": "Alt", "⌥": "Alt", "⇧": "Shift", "⌫": "Backspace", "↵": "Enter" };

export const APPLE = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/** "⌘⇧D" as is on Apple devices, "Ctrl+Shift+D" elsewhere. Works inside longer text ("⌘ K (with text selected)"). */
export function keyLabel(keys: string, apple = APPLE): string {
  if (apple) return keys;
  return keys
    .replace(/([⌘⌃⌥⇧])\s*(?=\S)/g, (_, key: string) => `${NAMES[key]}+`)
    .replace(/\+-(?=\w)/g, "+")
    .replace(/[⌫↵]/g, (key) => NAMES[key]);
}
