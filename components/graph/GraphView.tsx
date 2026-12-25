"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { ChevronDown, Database, FileText, List, ListTree, Maximize2, Pause, Play, RotateCcw, Search, Settings2, CircleDot, X } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { ButterflyLoader } from "@/components/brand/Logo";
import { IconButton, Switch, cn } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { hubsOf, labelText, namedHubs } from "@/lib/client/graphLabels";
import { pageTitle } from "@/lib/client/format";
import { readLocal, writeLocal } from "@/lib/client/storage";
import { useWorkspace } from "@/components/workspace/context";
import { PageIcon } from "@/components/workspace/PageIcon";

interface ApiNode {
  id: string;
  title: string;
  icon: string | null;
  kind: "page" | "database" | "row";
  degree: number;
  createdAt: number;
  depth?: number;
}
interface ApiEdge {
  source: string;
  target: string;
  type: "link" | "parent";
}
interface Node extends SimulationNodeDatum, ApiNode {
  r: number;
  /** 0 → hidden, 1 → fully grown; drives the pop-in animation. */
  grow: number;
  appearAt: number;
}
interface Edge extends SimulationLinkDatum<Node> {
  type: ApiEdge["type"];
}

export interface GraphSettings {
  search: string;
  orphans: boolean;
  rows: boolean;
  hierarchy: boolean;
  arrows: boolean;
  labels: number; // zoom level where labels fade in
  nodeSize: number;
  linkWidth: number;
  center: number;
  repel: number;
  linkStrength: number;
  linkDistance: number;
  depth: number;
}

const DEFAULTS: GraphSettings = {
  search: "",
  orphans: true,
  rows: true,
  hierarchy: true,
  arrows: false,
  labels: 0.9,
  nodeSize: 1,
  linkWidth: 1,
  center: 0.5,
  repel: 10,
  linkStrength: 1,
  linkDistance: 60,
  depth: 1,
};

const LABEL_FONT = (px: number) => `${px}px Inter, system-ui, sans-serif`;

const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
const POP_MS = 420;

function cssVar(el: Element, name: string, fallback: string) {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

/**
 * Obsidian-style graph of pages. Global when `pageId` is unset; a local graph around that page otherwise.
 * Canvas rendering keeps thousands of nodes smooth; a hidden list mirrors the nodes for keyboard and screen-reader use.
 */
export function GraphView({ pageId, compact, className }: { pageId?: string; compact?: boolean; className?: string }) {
  const ws = useWorkspace();
  const storeKey = pageId ? "graph-local" : "graph-global";
  const [settings, setSettings] = useState<GraphSettings>(() => ({ ...DEFAULTS, ...(readLocal<Partial<GraphSettings>>(storeKey, {})), search: "" }));
  const set = useCallback(
    (patch: Partial<GraphSettings>) =>
      setSettings((s) => {
        const next = { ...s, ...patch };
        const { search: _s, ...persist } = next;
        void _s;
        writeLocal(storeKey, persist);
        return next;
      }),
    [storeKey],
  );
  const [panelOpen, setPanelOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const q = useOp<{ nodes: ApiNode[]; edges: ApiEdge[]; truncated: boolean }>("graph.get", pageId ? { pageId, depth: settings.depth } : {});

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<Simulation<Node, Edge> | null>(null);
  const nodesRef = useRef<Node[]>([]);
  const hubsRef = useRef<{ of: Node[] | null; hubs: Node[] }>({ of: null, hubs: [] });
  const edgesRef = useRef<Edge[]>([]);
  const viewRef = useRef({ x: 0, y: 0, k: 1 });
  /** Where the view is easing to (fit to screen); null when idle. */
  const viewTargetRef = useRef<{ x: number; y: number; k: number } | null>(null);
  const fitPendingRef = useRef(true);
  const hoverRef = useRef<Node | null>(null);
  const dragRef = useRef<{ node: Node | null; startX: number; startY: number; moved: boolean; panX: number; panY: number } | null>(null);
  const frameRef = useRef(0);
  const dirtyRef = useRef(true);
  const playRef = useRef<{ start: number; duration: number } | null>(null);
  const playTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const colorsRef = useRef({ bg: "transparent", node: "#888", text: "#222", line: "#ccc", accent: "#7c5cff", db: "#2f80ed", row: "#999", surface: "#fff", paper: "#fff" });
  const refreshColors = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    colorsRef.current = {
      bg: cssVar(canvas, "--bg-graph", "transparent"),
      node: cssVar(canvas, "--fg-3", "#888"),
      text: cssVar(canvas, "--fg", "#222"),
      line: cssVar(canvas, "--line-strong", "#ccc"),
      accent: cssVar(canvas, "--accent", "#7c5cff"),
      db: cssVar(canvas, "--icon-blue", "#2f80ed"),
      row: cssVar(canvas, "--icon-gray", "#999"),
      surface: cssVar(canvas, "--surface", "#fff"),
      paper: cssVar(canvas, "--canvas", "#fff"),
    };
  }, []);
  const [hover, setHover] = useState<{ node: ApiNode; x: number; y: number; links: number; maxX: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const reduceMotion = useMemo(
    () => typeof window !== "undefined" && (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.reduceMotion === "on"),
    [],
  );

  // Filtered data → simulation nodes (positions are kept across refetches so the graph doesn't jump).
  const filtered = useMemo(() => {
    const data = q.data;
    if (!data) return null;
    const term = settings.search.trim().toLowerCase();
    let nodes = data.nodes.filter((n) => settings.rows || n.kind !== "row" || n.id === pageId);
    let ids = new Set(nodes.map((n) => n.id));
    let edges = data.edges.filter((e) => (settings.hierarchy || e.type === "link") && ids.has(e.source) && ids.has(e.target));
    if (!settings.orphans) {
      const linked = new Set(edges.flatMap((e) => [e.source, e.target]));
      nodes = nodes.filter((n) => linked.has(n.id) || n.id === pageId);
    }
    if (term) nodes = nodes.filter((n) => pageTitle(n.title).toLowerCase().includes(term) || n.id === pageId);
    ids = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { nodes, edges, truncated: data.truncated };
  }, [q.data, settings.search, settings.rows, settings.hierarchy, settings.orphans, pageId]);

  const neighbors = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const e of filtered?.edges ?? []) {
      (m.get(e.source) ?? m.set(e.source, new Set()).get(e.source)!).add(e.target);
      (m.get(e.target) ?? m.set(e.target, new Set()).get(e.target)!).add(e.source);
    }
    return m;
  }, [filtered]);

  const radius = useCallback((n: ApiNode) => Math.min(9, 2 + Math.sqrt(n.degree) * 0.9) * settings.nodeSize * (n.kind === "row" ? 0.8 : 1), [settings.nodeSize]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const colors = colorsRef.current;
    let easing = false;
    const target = viewTargetRef.current;
    if (target) {
      const v = viewRef.current;
      const f = reduceMotion ? 1 : 0.18;
      v.x += (target.x - v.x) * f;
      v.y += (target.y - v.y) * f;
      v.k += (target.k - v.k) * f;
      if (Math.abs(target.k - v.k) < 0.002 && Math.abs(target.x - v.x) < 0.5 && Math.abs(target.y - v.y) < 0.5) {
        Object.assign(v, target);
        viewTargetRef.current = null;
      } else easing = true;
    }
    const { x, y, k } = viewRef.current;
    const now = performance.now();
    const play = playRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.translate(w / 2 + x, h / 2 + y);
    ctx.scale(k, k);

    let animating = false;
    for (const n of nodesRef.current) {
      const target = play ? (now >= play.start + n.appearAt ? 1 : 0) : 1;
      if (target === 1 && n.grow < 1) {
        const started = play ? play.start + n.appearAt : now - POP_MS;
        const t = Math.min(1, (now - started) / POP_MS);
        n.grow = reduceMotion ? 1 : t >= 1 ? 1 : Math.max(0.001, t);
        animating = animating || n.grow < 1;
      } else if (target === 0) {
        n.grow = 0;
        animating = true;
      }
    }

    const hovered = hoverRef.current;
    const near = hovered ? neighbors.get(hovered.id) : null;
    const isLit = (id: string) => !hovered || id === hovered.id || !!near?.has(id);
    const visible = (n: Node) => n.grow > 0;

    // Links.
    ctx.lineCap = "round";
    for (const e of edgesRef.current) {
      const s = e.source as Node;
      const t = e.target as Node;
      if (!visible(s) || !visible(t) || s.x == null || t.x == null) continue;
      const lit = hovered && (s.id === hovered.id || t.id === hovered.id);
      ctx.globalAlpha = (hovered ? (lit ? 0.95 : 0.12) : e.type === "parent" ? 0.45 : 0.7) * Math.min(s.grow, t.grow);
      ctx.strokeStyle = lit ? colors.accent : colors.line;
      ctx.lineWidth = (lit ? 1.6 : 1) * settings.linkWidth / Math.max(0.6, k);
      ctx.setLineDash(e.type === "parent" ? [3 / k, 3 / k] : []);
      ctx.beginPath();
      ctx.moveTo(s.x, s.y!);
      ctx.lineTo(t.x, t.y!);
      ctx.stroke();
      if (settings.arrows && e.type === "link") {
        const ang = Math.atan2(t.y! - s.y!, t.x - s.x);
        const tr = t.r * easeOutBack(t.grow) + 2;
        const ax = t.x - Math.cos(ang) * tr;
        const ay = t.y! - Math.sin(ang) * tr;
        const size = 5 / Math.max(0.7, k);
        ctx.setLineDash([]);
        ctx.fillStyle = lit ? colors.accent : colors.line;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - size * Math.cos(ang - 0.45), ay - size * Math.sin(ang - 0.45));
        ctx.lineTo(ax - size * Math.cos(ang + 0.45), ay - size * Math.sin(ang + 0.45));
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.setLineDash([]);

    // Nodes.
    for (const n of nodesRef.current) {
      if (!visible(n) || n.x == null) continue;
      const scale = easeOutBack(n.grow);
      const r = Math.max(0.5, n.r * scale);
      const focus = n.id === pageId || n.id === ws.activePageId;
      ctx.globalAlpha = isLit(n.id) ? 1 : 0.2;
      ctx.fillStyle = hovered?.id === n.id || focus ? colors.accent : n.kind === "database" ? colors.db : n.kind === "row" ? colors.row : colors.node;
      ctx.beginPath();
      ctx.arc(n.x, n.y!, r, 0, Math.PI * 2);
      ctx.fill();
      if (focus) {
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = 1.5 / k;
        ctx.beginPath();
        ctx.arc(n.x, n.y!, r + 2 / k, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Labels fade in with zoom; hovered and neighbor labels always show. Zoomed out, the most connected
    // pages are still named, as many as fit without touching, so the map can be read before exploring it.
    const fade = Math.max(0, Math.min(1, (k - settings.labels) / 0.35));
    if (hubsRef.current.of !== nodesRef.current) hubsRef.current = { of: nodesRef.current, hubs: hubsOf(nodesRef.current) };
    ctx.font = LABEL_FONT(12);
    const named = fade < 1 && !hovered && !compact ? namedHubs(hubsRef.current.hubs.filter(visible), { x, y, k }, { w, h }, (text) => ctx.measureText(text).width) : null;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = LABEL_FONT(Math.round(12 / k * 100) / 100);
    for (const n of nodesRef.current) {
      if (!visible(n) || n.x == null) continue;
      const strong = hovered && isLit(n.id);
      const labelOpacity = (compact && n.id === pageId) || named?.has(n.id) ? 1 : fade;
      const alpha = strong ? 1 : hovered ? labelOpacity * 0.15 : labelOpacity * Math.min(1, n.grow * 1.4);
      if (alpha < 0.02) continue;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = colors.text;
      const text = labelText(n.title);
      const top = n.y! + n.r * easeOutBack(n.grow) + 4 / k;
      const widest = compact ? Math.min(220, w * 0.5) / k : undefined;
      if (named?.has(n.id)) {
        // Set off from the dots and links it sits among.
        ctx.strokeStyle = colors.paper;
        ctx.lineWidth = 4 / k;
        ctx.lineJoin = "round";
        ctx.strokeText(text, n.x, top, widest);
      }
      ctx.fillText(text, n.x, top, widest);
    }
    ctx.globalAlpha = 1;
    dirtyRef.current = animating || easing;
    if (play && now > play.start + play.duration + POP_MS) {
      playRef.current = null;
      setPlaying(false);
    }
  }, [compact, neighbors, pageId, reduceMotion, settings.arrows, settings.labels, settings.linkWidth, ws.activePageId]);

  const loop = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    const tick = () => {
      draw();
      const sim = simRef.current;
      if (dirtyRef.current || (sim && sim.alpha() > sim.alphaMin()) || playRef.current) frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [draw]);
  const redraw = useCallback(() => {
    dirtyRef.current = true;
    loop();
  }, [loop]);

  // Build or update the simulation when data changes.
  useEffect(() => {
    if (!filtered) return;
    const prev = new Map(nodesRef.current.map((n) => [n.id, n]));
    const order = [...filtered.nodes].sort((a, b) => a.createdAt - b.createdAt);
    const rank = new Map(order.map((n, i) => [n.id, i]));
    const nodes: Node[] = filtered.nodes.map((n) => {
      const old = prev.get(n.id);
      const angle = Math.random() * Math.PI * 2;
      const dist = 40 + Math.random() * 120;
      return Object.assign(old ?? { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist, grow: 0 }, n, { r: radius(n), appearAt: rank.get(n.id)! });
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edges: Edge[] = filtered.edges.map((e) => ({ source: byId.get(e.source)!, target: byId.get(e.target)!, type: e.type }));
    nodesRef.current = nodes;
    edgesRef.current = edges;
    if (hoverRef.current && !byId.has(hoverRef.current.id)) hoverRef.current = null;

    const sim = simRef.current ?? forceSimulation<Node, Edge>().alphaDecay(0.028).velocityDecay(0.38);
    simRef.current = sim;
    sim.nodes(nodes);
    if (!prev.size) fitPendingRef.current = true;
    sim.on("tick", () => {
      dirtyRef.current = true;
      if (!fitPendingRef.current) return;
      if (compact || sim.alpha() < 0.12) fitRef.current();
      if (sim.alpha() < 0.12) fitPendingRef.current = false;
    });
    sim.alpha(prev.size ? 0.35 : 1).restart();
    if (reduceMotion && !prev.size) {
      sim.stop();
      sim.tick(220);
      fitPendingRef.current = false;
      fitRef.current();
    }
    redraw();
    // forces are applied in the next effect
    return undefined;
  }, [compact, filtered, radius, redraw, reduceMotion]);

  // Forces follow the sliders.
  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;
    const edges = edgesRef.current;
    sim
      .force("charge", forceManyBody<Node>().strength(-settings.repel * 9).distanceMax(600))
      .force("link", forceLink<Node, Edge>(edges).id((n) => n.id).distance((e) => settings.linkDistance + (e.type === "parent" ? 10 : 0)).strength(() => 0.5 * settings.linkStrength))
      .force("collide", forceCollide<Node>().radius((n) => n.r + 2))
      .force("x", forceX<Node>(0).strength(0.04 * settings.center))
      .force("y", forceY<Node>(0).strength(0.04 * settings.center))
      .force("center", forceCenter(0, 0).strength(0.05));
    for (const n of nodesRef.current) n.r = radius(n);
    sim.alpha(Math.max(sim.alpha(), 0.3)).restart();
    loop();
  }, [filtered, settings.repel, settings.linkDistance, settings.linkStrength, settings.center, radius, loop]);

  useEffect(() => redraw(), [settings.arrows, settings.labels, settings.linkWidth, ws.activePageId, redraw]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current);
      if (playTimerRef.current) clearTimeout(playTimerRef.current);
      simRef.current?.stop();
    },
    [],
  );

  // Redraw on resize and when the theme flips (refresh cached CSS color tokens only then, not every frame).
  useEffect(() => {
    refreshColors();
    const el = wrapRef.current;
    if (!el) return;
    // Layout dimensions stay stable while the dialog's entrance transform runs.
    const ro = new ResizeObserver(() => {
      if (compact && fitPendingRef.current) fitRef.current();
      redraw();
    });
    ro.observe(el);
    const mo = new MutationObserver(() => {
      refreshColors();
      redraw();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "data-accent", "style"] });
    return () => (ro.disconnect(), mo.disconnect());
  }, [compact, redraw, refreshColors]);

  const toWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const { clientWidth: width, clientHeight: height } = canvas;
    const sx = (clientX - rect.left) * width / rect.width;
    const sy = (clientY - rect.top) * height / rect.height;
    const { x, y, k } = viewRef.current;
    return { wx: (sx - width / 2 - x) / k, wy: (sy - height / 2 - y) / k, sx, sy };
  };
  const hit = (clientX: number, clientY: number) => {
    const { wx, wy } = toWorld(clientX, clientY);
    const k = viewRef.current.k;
    let best: Node | null = null;
    let bestD = Infinity;
    for (const n of nodesRef.current) {
      if (n.x == null || n.grow <= 0) continue;
      const d = Math.hypot(n.x - wx, n.y! - wy);
      if (d < Math.max(n.r + 3, 8 / k) && d < bestD) (best = n), (bestD = d);
    }
    return best;
  };

  const hoverRafRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => () => {
    if (hoverRafRef.current != null) cancelAnimationFrame(hoverRafRef.current);
  }, []);

  const setHovered = (n: Node | null, clientX = 0, clientY = 0) => {
    if (hoverRef.current?.id !== n?.id) {
      hoverRef.current = n;
      redraw();
    }
    if (n) {
      const { sx, sy } = toWorld(clientX, clientY);
      setHover({ node: n, x: sx, y: sy, links: neighbors.get(n.id)?.size ?? 0, maxX: (wrapRef.current?.clientWidth ?? 400) - 250 });
    } else {
      setHover((prev) => (prev === null ? prev : null));
    }
  };

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; k: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (compact) fitPendingRef.current = false;
    (e.target as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), k: viewRef.current.k };
      dragRef.current = null;
      return;
    }
    viewTargetRef.current = null;
    const node = hit(e.clientX, e.clientY);
    dragRef.current = { node, startX: e.clientX, startY: e.clientY, moved: false, panX: viewRef.current.x, panY: viewRef.current.y };
    if (node) {
      node.fx = node.x;
      node.fy = node.y;
      simRef.current?.alphaTarget(0.25).restart();
      loop();
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      viewRef.current.k = clampZoom((pinch.current.k * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.current.d);
      redraw();
      return;
    }
    const drag = dragRef.current;
    if (!drag) {
      if (e.pointerType === "mouse") {
        pendingPointerRef.current = { x: e.clientX, y: e.clientY };
        if (hoverRafRef.current == null) {
          hoverRafRef.current = requestAnimationFrame(() => {
            hoverRafRef.current = null;
            const pt = pendingPointerRef.current;
            pendingPointerRef.current = null;
            if (pt && !dragRef.current) setHovered(hit(pt.x, pt.y), pt.x, pt.y);
          });
        }
      }
      return;
    }
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    if (drag.node) {
      const { wx, wy } = toWorld(e.clientX, e.clientY);
      drag.node.fx = wx;
      drag.node.fy = wy;
      setHovered(drag.node, e.clientX, e.clientY);
    } else {
      viewRef.current.x = drag.panX + dx;
      viewRef.current.y = drag.panY + dy;
      setHover(null);
      redraw();
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.node) {
      drag.node.fx = null;
      drag.node.fy = null;
      simRef.current?.alphaTarget(0);
      if (!drag.moved) ws.openPage(drag.node.id, { mode: "side", list: nodesRef.current.map((n) => n.id), event: e });
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    if (compact) fitPendingRef.current = false;
    const { sx, sy } = toWorld(e.clientX, e.clientY);
    const canvas = canvasRef.current!;
    viewTargetRef.current = null;
    const v = viewRef.current;
    const next = clampZoom(v.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
    // Zoom around the cursor.
    const cx = sx - canvas.clientWidth / 2;
    const cy = sy - canvas.clientHeight / 2;
    v.x = cx - ((cx - v.x) * next) / v.k;
    v.y = cy - ((cy - v.y) * next) / v.k;
    v.k = next;
    setHover(null);
    redraw();
  };
  // React's wheel listener is passive; block page scroll natively.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const stop = (e: WheelEvent) => e.preventDefault();
    el.addEventListener("wheel", stop, { passive: false });
    return () => el.removeEventListener("wheel", stop);
  }, []);

  const fit = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const { x, y } of nodesRef.current) {
      if (x == null || y == null) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    if (minX === Infinity) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const horizontalRoom = width - Math.min(220, width * 0.5) - 24;
    const k = clampZoom(compact
      ? Math.min(horizontalRoom / Math.max(1, spanX), (height - 60) / Math.max(1, spanY), 1.3)
      : Math.min(width / (spanX + 160), height / (spanY + 160), 1.3));
    const target = { k, x: (-(minX + maxX) / 2) * k, y: (-(minY + maxY) / 2) * k };
    if (compact && fitPendingRef.current) {
      viewRef.current = target;
      viewTargetRef.current = null;
    } else {
      viewTargetRef.current = target;
      redraw();
    }
  }, [compact, redraw]);
  useEffect(() => {
    fitRef.current = fit;
  }, [fit]);

  /** Obsidian's “Animate”: replay the graph growing, oldest page first. */
  const animate = useCallback(() => {
    if (playTimerRef.current) {
      clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
    if (playRef.current) {
      playRef.current = null;
      setPlaying(false);
      for (const n of nodesRef.current) n.grow = 1;
      redraw();
      return;
    }
    const nodes = nodesRef.current;
    if (!nodes.length) return;
    const duration = Math.min(9000, Math.max(1800, nodes.length * 60));
    const step = duration / Math.max(1, nodes.length);
    const order = [...nodes].sort((a, b) => a.createdAt - b.createdAt);
    order.forEach((n, i) => {
      n.appearAt = i * step;
      n.grow = 0;
      const angle = Math.random() * Math.PI * 2;
      n.x = Math.cos(angle) * 20;
      n.y = Math.sin(angle) * 20;
      n.vx = n.vy = 0;
    });
    viewRef.current = { x: 0, y: 0, k: viewRef.current.k };
    playRef.current = { start: performance.now(), duration };
    fitPendingRef.current = false;
    playTimerRef.current = setTimeout(() => {
      playTimerRef.current = null;
      fitRef.current();
    }, duration + 600);
    setPlaying(true);
    simRef.current?.alpha(1).restart();
    loop();
  }, [loop, redraw]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const v = viewRef.current;
    const step = 40;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => (v.x += step),
      ArrowRight: () => (v.x -= step),
      ArrowUp: () => (v.y += step),
      ArrowDown: () => (v.y -= step),
      "+": () => (v.k = clampZoom(v.k * 1.2)),
      "=": () => (v.k = clampZoom(v.k * 1.2)),
      "-": () => (v.k = clampZoom(v.k / 1.2)),
      "0": () => fit(),
    };
    const run = keys[e.key];
    if (run && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      if (compact) fitPendingRef.current = false;
      viewTargetRef.current = null;
      run();
      redraw();
    }
  };

  const count = filtered?.nodes.length ?? 0;
  const linkCount = filtered?.edges.length ?? 0;
  const sortedList = useMemo(() => [...(filtered?.nodes ?? [])].sort((a, b) => b.degree - a.degree || pageTitle(a.title).localeCompare(pageTitle(b.title))), [filtered]);

  const toolbar = (
      <div className={cn(
        "flex items-center gap-0.5 [&_button[aria-pressed=true]]:bg-accent-soft [&_button[aria-pressed=true]]:text-accent-text",
        compact ? "shrink-0 justify-end border-b border-line bg-overlay px-3 py-1" : "absolute end-3 top-3 z-20 rounded-xl bg-overlay/85 p-1 shadow-[0_0_0_1px_var(--line),0_8px_24px_-12px_rgb(0_0_0/0.25)] backdrop-blur-md",
      )}>
        <IconButton size="sm" label={playing ? "Stop animation" : "Animate graph"} onClick={animate} aria-pressed={playing}>
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </IconButton>
        <IconButton size="sm" label="Fit to screen" shortcut="0" onClick={fit}>
          <Maximize2 className="size-4" />
        </IconButton>
        <IconButton size="sm" label="Pages as a list" onClick={() => setListOpen((v) => !v)} aria-pressed={listOpen}>
          <List className="size-4" />
        </IconButton>
        <IconButton size="sm" label="Graph settings" onClick={() => setPanelOpen((v) => !v)} aria-pressed={panelOpen} aria-expanded={panelOpen}>
          <Settings2 className="size-4" />
        </IconButton>
      </div>
  );

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", className)}>
      {compact && toolbar}
      <div ref={wrapRef} className="relative isolate min-h-0 flex-1 overflow-hidden bg-canvas">
        <canvas
          ref={canvasRef}
          className={cn("absolute inset-0 block size-full touch-none outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--focus)]", hover ? "cursor-pointer" : "cursor-grab active:cursor-grabbing")}
          role="img"
          aria-label={`${pageId ? "Local graph" : "Graph"} of ${count} pages and ${linkCount} connections. Arrow keys pan, plus and minus zoom, 0 fits. Use the list button for a keyboard list of pages.`}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => !dragRef.current && setHovered(null)}
          onWheel={onWheel}
          onKeyDown={onKeyDown}
          onDoubleClick={(e) => {
            const n = hit(e.clientX, e.clientY);
            if (n) ws.openPage(n.id, { mode: "full" });
          }}
        />

        {q.error && <p role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-danger">{q.error.message}</p>}
        {q.isLoading && !q.data && <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-[13px] text-fg-3"><ButterflyLoader className="size-7 text-fg-2" decorative /><span>Building graph…</span></div>}
        {filtered && count === 0 && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center text-[13.5px] text-fg-3">
            {settings.search ? "No pages match that search." : "No pages to show yet. Link pages with @ mentions to see connections."}
          </div>
        )}

        {hover && (
          <div
            className="pointer-events-none absolute z-10 w-60 animate-in rounded-lg bg-surface p-2.5 text-[13px] shadow-[var(--shadow-pop)] fade-in zoom-in-95"
            style={{ left: Math.min(hover.x + 14, hover.maxX), top: Math.max(8, hover.y + 14) }}
          >
            <div className="flex items-center gap-1.5 font-medium text-fg">
              <PageIcon icon={hover.node.icon} kind={hover.node.kind} size={16} />
              <span className="truncate">{pageTitle(hover.node.title)}</span>
            </div>
            <div className="mt-1 text-[12px] text-fg-3">
              {hover.node.kind === "database" ? "Database" : hover.node.kind === "row" ? "Database row" : "Page"} · {hover.links} {hover.links === 1 ? "connection" : "connections"}
            </div>
            <div className="mt-1.5 text-[11.5px] text-fg-3">Click to peek · double-click to open</div>
          </div>
        )}

        {!compact && toolbar}

        {panelOpen && <GraphPanel settings={settings} set={set} local={!!pageId} compact={compact} onClose={() => setPanelOpen(false)} />}

        {listOpen && (
          <nav aria-label="Pages in the graph" className="absolute bottom-2 start-2 top-12 z-20 flex w-64 max-w-[calc(100%-1rem)] flex-col rounded-lg bg-surface shadow-[var(--shadow-pop)]">
            <div className="flex items-center justify-between border-b border-line px-3 py-2 text-[12.5px] font-medium text-fg-2">
              {count} pages · {linkCount} connections
              <IconButton size="xs" label="Close list" onClick={() => setListOpen(false)}>
                <X />
              </IconButton>
            </div>
            <ul className="scroll-quiet min-h-0 flex-1 overflow-y-auto p-1">
              {sortedList.map((n) => (
                <li key={n.id}>
                  <a
                    href={`/p/${n.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      ws.openPage(n.id, { mode: "side", list: sortedList.map((x) => x.id), event: e });
                    }}
                    onFocus={() => {
                      const node = nodesRef.current.find((x) => x.id === n.id) ?? null;
                      hoverRef.current = node;
                      redraw();
                    }}
                    className="flex items-center gap-2 rounded px-2 py-1 text-[13px] text-fg hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
                  >
                    <PageIcon icon={n.icon} kind={n.kind} size={15} />
                    <span className="min-w-0 flex-1 truncate">{pageTitle(n.title)}</span>
                    <span className="text-[11.5px] tabular-nums text-fg-3" aria-label={`${n.degree} connections`}>
                      {n.degree}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {!compact && filtered && count > 0 && !listOpen && !panelOpen && (
          <p className="pointer-events-none absolute bottom-3 start-3 z-10 rounded-full bg-overlay/85 px-3 py-1 text-[12px] tabular-nums text-fg-3 shadow-[0_0_0_1px_var(--line)] backdrop-blur-md">
            {count.toLocaleString()} {count === 1 ? "page" : "pages"} · {linkCount.toLocaleString()} {linkCount === 1 ? "link" : "links"}
            {filtered.truncated && " · first 5,000"}
          </p>
        )}
      </div>
      {compact && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line bg-overlay px-4 py-2 text-xs">
          <span className="tabular-nums text-fg-2">
            {filtered && `${count.toLocaleString()} ${count === 1 ? "page" : "pages"} ? ${linkCount.toLocaleString()} ${linkCount === 1 ? "link" : "links"}`}
          </span>
          <Link href="/graph" className="rounded font-medium text-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
            Open full graph
          </Link>
        </div>
      )}
    </div>
  );
}

const clampZoom = (k: number) => Math.min(6, Math.max(0.08, k));

function GraphPanel({ settings, set, local, compact, onClose }: { settings: GraphSettings; set: (p: Partial<GraphSettings>) => void; local: boolean; compact?: boolean; onClose: () => void }) {
  const [layout, setLayout] = useState(false);
  const pct = (v: number, base: number) => `${Math.round((v / base) * 100)}%`;
  return (
    <section
      aria-label="Graph settings"
      className={cn(
        "scroll-quiet absolute z-20 overflow-y-auto bg-overlay/95 text-[13px] shadow-[0_0_0_1px_var(--line),0_18px_48px_-16px_rgb(0_0_0/0.35)] backdrop-blur-xl",
        // A floating card beside the toolbar; a bottom sheet on phones.
        "end-3 w-72 rounded-2xl max-sm:inset-x-2 max-sm:top-auto max-sm:bottom-2 max-sm:w-auto max-sm:max-h-[85%]",
        compact ? "top-3 max-h-[calc(100%-1.5rem)]" : "top-16 max-h-[calc(100%-5rem)]",
      )}
    >
      <header className="sticky top-0 z-[1] flex items-center gap-2 bg-overlay/95 px-4 pb-2 pt-3.5 backdrop-blur-xl">
        <h2 className="flex-1 text-[14px] font-semibold text-fg">Graph</h2>
        <IconButton size="xs" label="Reset graph settings" onClick={() => set({ ...DEFAULTS })}>
          <RotateCcw />
        </IconButton>
        <IconButton size="xs" label="Close graph settings" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <div className="px-4 pb-4">
        <label className="relative block">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-3" />
          <input
            type="search"
            placeholder="Find a page"
            aria-label="Search pages in the graph"
            value={settings.search}
            onChange={(e) => set({ search: e.target.value })}
            className="h-9 w-full rounded-lg bg-surface-2 ps-8 pe-3 text-[13px] outline-none placeholder:text-fg-3 focus:shadow-[0_0_0_1.5px_var(--accent)]"
          />
        </label>

        <p className="mb-2 mt-4 text-[12px] font-medium text-fg-3">Show</p>
        <div className="flex flex-wrap gap-1.5">
          <Chip on={settings.orphans} onChange={(orphans) => set({ orphans })} icon={CircleDot} color={DOODLE.amber} label="Unlinked pages" />
          <Chip on={settings.rows} onChange={(rows) => set({ rows })} icon={Database} color={DOODLE.teal} label="Database rows" />
          <Chip on={settings.hierarchy} onChange={(hierarchy) => set({ hierarchy })} icon={ListTree} color={DOODLE.violet} label="Sub-pages" />
        </div>

        {local && <Range label="Depth" hint="How many links away" min={1} max={4} step={1} value={settings.depth} onChange={(depth) => set({ depth })} format={(v) => (v === 1 ? "1 link" : `${v} links`)} />}

        <p className="mb-1 mt-4 text-[12px] font-medium text-fg-3">Look</p>
        <Range label="Dot size" min={0.4} max={3} step={0.1} value={settings.nodeSize} onChange={(nodeSize) => set({ nodeSize })} format={(v) => pct(v, 1)} />
        <Range label="Line weight" min={0.3} max={4} step={0.1} value={settings.linkWidth} onChange={(linkWidth) => set({ linkWidth })} format={(v) => pct(v, 1)} />
        <Range label="Labels" hint="Show every title from this zoom" min={0.2} max={2.5} step={0.05} value={settings.labels} onChange={(labels) => set({ labels })} format={(v) => pct(v, 1)} />
        <div className="flex items-center justify-between py-1.5 text-fg-2">
          <span aria-hidden>Arrows</span>
          <Switch checked={settings.arrows} onCheckedChange={(arrows) => set({ arrows })} label="Arrows" />
        </div>

        <button type="button" aria-expanded={layout} onClick={() => setLayout((v) => !v)} className="mt-3 flex w-full items-center gap-1.5 rounded-md py-1 text-[12px] font-medium text-fg-3 hover:text-fg">
          Layout
          <ChevronDown className={cn("size-3.5 transition-transform", !layout && "-rotate-90 rtl:rotate-90")} />
        </button>
        {layout && (
          <div className="onb-step">
            <Range label="Pull to center" min={0} max={2} step={0.05} value={settings.center} onChange={(center) => set({ center })} format={(v) => pct(v, 0.5)} />
            <Range label="Spread" min={0} max={30} step={0.5} value={settings.repel} onChange={(repel) => set({ repel })} format={(v) => pct(v, 10)} />
            <Range label="Link pull" min={0} max={2} step={0.05} value={settings.linkStrength} onChange={(linkStrength) => set({ linkStrength })} format={(v) => pct(v, 1)} />
            <Range label="Link length" min={10} max={250} step={5} value={settings.linkDistance} onChange={(linkDistance) => set({ linkDistance })} format={(v) => `${v}px`} />
          </div>
        )}
      </div>
    </section>
  );
}

function Chip({ on, onChange, icon, color, label }: { on: boolean; onChange: (v: boolean) => void; icon: typeof FileText; color: string; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium transition-[background,box-shadow,color]",
        on ? "bg-accent-soft text-accent-text" : "text-fg-3 shadow-[0_0_0_1px_var(--line)] hover:text-fg-2",
      )}
    >
      <span className={cn("transition-opacity", !on && "opacity-50 grayscale")}>
        <Doodle icon={icon} color={color} size={13} />
      </span>
      {label}
    </button>
  );
}

function Range({ label, hint, value, min, max, step, onChange, format }: { label: string; hint?: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return (
    <label className="block py-1.5 text-fg-2" title={hint}>
      <span className="flex items-baseline justify-between">
        {label}
        <span className="text-[12px] tabular-nums text-fg-3">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="max-range mt-1.5" style={{ ["--fill" as string]: fill }} />
    </label>
  );
}
