import { pageTitle } from "./format";

interface Dot {
  id: string;
  title: string;
  degree: number;
  x?: number;
  y?: number;
  r: number;
}

/** A page's name as drawn under its dot. */
export function labelText(title: string): string {
  const name = pageTitle(title);
  return name.length > 40 ? `${name.slice(0, 38)}…` : name;
}

/** The pages worth naming from afar: at least three connections, most connected first. */
export function hubsOf<T extends Dot>(nodes: readonly T[], most = 40): T[] {
  return nodes.filter((n) => n.degree >= 3).sort((a, b) => b.degree - a.degree || (a.id < b.id ? -1 : 1)).slice(0, most);
}

const LINE = 15;
const GAP = 6;

/**
 * Which hubs get a name at this zoom: the most connected first, skipping any that would touch a name
 * already placed or fall outside the view. `measure` gives a text's width in screen pixels.
 */
export function namedHubs(hubs: readonly Dot[], view: { x: number; y: number; k: number }, size: { w: number; h: number }, measure: (text: string) => number): Set<string> {
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  const named = new Set<string>();
  for (const n of hubs) {
    if (n.x == null || n.y == null) continue;
    const middle = size.w / 2 + view.x + n.x * view.k;
    const top = size.h / 2 + view.y + (n.y + n.r) * view.k + 4;
    const half = measure(labelText(n.title)) / 2 + GAP;
    const box = { left: middle - half, right: middle + half, top, bottom: top + LINE };
    if (box.right < 0 || box.left > size.w || box.bottom < 0 || box.top > size.h) continue;
    if (placed.some((p) => box.left < p.right && box.right > p.left && box.top < p.bottom && box.bottom > p.top)) continue;
    placed.push(box);
    named.add(n.id);
  }
  return named;
}
