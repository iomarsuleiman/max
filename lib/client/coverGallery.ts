import manifest from "./cover-manifest.json";

/** The artwork to choose from: public-domain works fetched by scripts/fetch-covers.mjs (The Met, NASA, Webb). */
export const COVER_COLLECTIONS = manifest.collections.map((c) => ({
  name: c.name,
  items: c.items.map((i) => ({ value: i.value, label: [i.label, "creator" in i ? i.creator : null].filter(Boolean).join(" · ") })),
}));

export const ALL_COVERS = COVER_COLLECTIONS.flatMap((c) => c.items.map((i) => i.value));
