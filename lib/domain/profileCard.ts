export const profileCardThemes = ["ocean", "sage", "clay", "lilac", "sunset", "rose", "mint", "amber", "midnight", "lagoon", "plum", "citrus"] as const;
export const profileCardPatterns = ["plain", "gradient", "dots"] as const;
export const profileCardShapes = ["arch", "leaf", "orbit", "band"] as const;

/** Workspace identity; the name is shared with the workspace display name. Validated by profileCardSchema. */
export interface ProfileCard {
  name: string;
  subtitle: string;
  bio: string;
  theme: (typeof profileCardThemes)[number];
  pattern: (typeof profileCardPatterns)[number];
  shape: (typeof profileCardShapes)[number];
  /** Max join date, assigned by the server from the workspace creation timestamp. */
  createdAt?: number;
  /** Your place in line among everyone who joined Max, assigned by the server. */
  memberNumber?: number;
}

export function defaultProfileCard(name: string): ProfileCard {
  return { name: name.trim().slice(0, 80) || "You", subtitle: "Curious explorer", bio: "", theme: "sunset", pattern: "gradient", shape: "arch" };
}

export function cardInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/u)
      .slice(0, 2)
      .map((part) => Array.from(part)[0] ?? "")
      .join("")
      .toLocaleUpperCase() || "M"
  );
}

export { cardPalettes, cardPalette } from "./cardPalettes";
