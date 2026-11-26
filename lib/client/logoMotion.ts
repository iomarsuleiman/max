type Spring = { value: number; velocity: number; target: number };
type Rotation = { kind: "rest" } | { kind: "coast"; target: number; decay: number } | { kind: "settle"; target: number; velocity: number };

export type LogoMotion = { angle: number; x: Spring; y: Spring; press: Spring; rotation: Rotation };
const spring = (): Spring => ({ value: 0, velocity: 0, target: 0 });
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const angularDelta = (from: number, to: number) => ((((to - from + 540) % 360) + 360) % 360) - 180;

export function createLogoMotion(): LogoMotion {
  return { angle: 0, x: spring(), y: spring(), press: spring(), rotation: { kind: "rest" } };
}

export function resetLogoMotion(motion: LogoMotion) {
  motion.angle = 0;
  motion.rotation = { kind: "rest" };
  for (const axis of [motion.x, motion.y, motion.press]) axis.value = axis.velocity = axis.target = 0;
}

/** Whole-turn targets let a fling slow down without a visible snap to the brand's upright pose. */
export function releaseLogoMotion(motion: LogoMotion, angularVelocity: number, speed: number, reduced: boolean) {
  motion.press.target = 0;
  motion.x.target = motion.y.target = 0;
  if (reduced) return resetLogoMotion(motion);
  if (Math.abs(angularVelocity) < 70 || speed < 70) {
    motion.rotation = { kind: "settle", target: Math.round(motion.angle / 360) * 360, velocity: clamp(angularVelocity, -2000, 2000) };
    return;
  }
  const direction = Math.sign(angularVelocity);
  const turns = clamp(Math.ceil(Math.max(speed / 550, Math.abs(angularVelocity) / 650)), 1, 8);
  let target = Math.round((motion.angle + turns * 360 * direction) / 360) * 360;
  if ((target - motion.angle) * direction <= 0) target += 360 * direction;
  motion.rotation = { kind: "coast", target, decay: clamp(Math.abs(target - motion.angle) / Math.max(Math.abs(angularVelocity), 500), 0.3, 0.7) };
}

function stepSpring(axis: Spring, dt: number, stiffness: number, damping: number) {
  axis.velocity += ((axis.target - axis.value) * stiffness - axis.velocity * damping) * dt;
  axis.value += axis.velocity * dt;
  if (Math.abs(axis.value - axis.target) < 0.001 && Math.abs(axis.velocity) < 0.01) {
    axis.value = axis.target;
    axis.velocity = 0;
  }
}

/** Small fixed substeps keep springs stable on both 60Hz and 120Hz phones. */
export function advanceLogoMotion(motion: LogoMotion, elapsed: number): boolean {
  let remaining = clamp(elapsed, 0, 0.05);
  while (remaining > 0) {
    const dt = Math.min(remaining, 1 / 240);
    remaining -= dt;
    stepSpring(motion.x, dt, 150, 17);
    stepSpring(motion.y, dt, 150, 17);
    stepSpring(motion.press, dt, 500, 38);
    const rotation = motion.rotation;
    if (rotation.kind === "coast") {
      motion.angle = rotation.target + (motion.angle - rotation.target) * Math.exp(-dt / rotation.decay);
      if (Math.abs(rotation.target - motion.angle) < 0.04) {
        motion.angle = 0;
        motion.rotation = { kind: "rest" };
      }
    } else if (rotation.kind === "settle") {
      rotation.velocity += ((rotation.target - motion.angle) * 140 - rotation.velocity * 25) * dt;
      motion.angle += rotation.velocity * dt;
      if (Math.abs(rotation.target - motion.angle) < 0.04 && Math.abs(rotation.velocity) < 0.08) {
        motion.angle = 0;
        motion.rotation = { kind: "rest" };
      }
    }
  }
  return motion.rotation.kind !== "rest" || [motion.x, motion.y, motion.press].some((axis) => axis.value !== axis.target || axis.velocity !== 0);
}

const LOGO_FLIGHT_KEY = "max:logo-flight";
/** The other way: the landing's butterfly flies back into the sidebar when a signed-in person opens Max. */
const LOGO_RETURN_KEY = "max:logo-return";

function remember(key: string, { left, top, width }: { left: number; top: number; width: number }) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ left, top, width, at: Date.now() }));
  } catch {
    // Navigation still works when the browser blocks storage.
  }
}

function consume(key: string, maxAge: number) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || !("left" in value && "top" in value && "width" in value && "at" in value)) return null;
    const { left, top, width, at } = value;
    if (typeof left !== "number" || !Number.isFinite(left) || typeof top !== "number" || !Number.isFinite(top)) return null;
    if (typeof width !== "number" || !Number.isFinite(width) || width <= 0 || typeof at !== "number") return null;
    const age = Date.now() - at;
    return age >= 0 && age <= maxAge ? { left, top, width } : null;
  } catch {
    return null;
  }
}

export const rememberLogoFlight = (rect: DOMRectReadOnly) => remember(LOGO_FLIGHT_KEY, rect);
export const consumeLogoFlight = () => consume(LOGO_FLIGHT_KEY, 2000);

type FlightRect = { left: number; top: number; width: number };
let pendingReturn: { rect: FlightRect; ghost: HTMLElement; cover: HTMLElement; timer: number; cancel: () => void; onKey: (event: KeyboardEvent) => void } | null = null;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.reduceMotion === "on";

function clearPendingReturn() {
  const pending = pendingReturn;
  if (!pending) return;
  pendingReturn = null;
  window.clearTimeout(pending.timer);
  window.removeEventListener("popstate", pending.cancel);
  window.removeEventListener("keydown", pending.onKey);
  pending.ghost.remove();
  pending.cover.remove();
}

/** Keep the original mark alive outside the route tree while auth, settings and data load. */
export function rememberLogoReturn() {
  cancelLogoReturn();
  if (reducedMotion()) return;
  const mark = document.querySelector<HTMLElement>("[data-hero-logo]");
  const body = mark?.querySelector<HTMLElement>(".butterfly-body");
  const rect = mark?.getBoundingClientRect();
  if (!mark || !body || !rect?.width || rect.bottom < 0 || rect.top > innerHeight) return;
  const origin = { left: rect.left, top: rect.top, width: rect.width };
  remember(LOGO_RETURN_KEY, origin);
  const cover = document.createElement("div");
  cover.setAttribute("aria-hidden", "true");
  Object.assign(cover.style, { position: "fixed", inset: "0", zIndex: "998", background: getComputedStyle(mark.closest(".landing-system") ?? document.body).backgroundColor, pointerEvents: "auto" });
  const ghost = document.createElement("div");
  ghost.className = "max-logo-flight-ghost";
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, { position: "fixed", left: `${origin.left}px`, top: `${origin.top}px`, width: `${origin.width}px`, height: `${rect.height}px`, zIndex: "999", pointerEvents: "none", transformOrigin: "0 0", color: getComputedStyle(mark).color });
  const wings = body.cloneNode(true) as HTMLElement;
  wings.dataset.flapping = "";
  ghost.appendChild(wings);
  document.body.append(cover, ghost);
  const cancel = () => {
    clearPendingReturn();
    try { sessionStorage.removeItem(LOGO_RETURN_KEY); } catch { /* storage unavailable */ }
  };
  const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") cancel(); };
  const timer = window.setTimeout(cancel, 12_000);
  pendingReturn = { rect: origin, ghost, cover, timer, cancel, onKey };
  window.addEventListener("popstate", cancel, { once: true });
  window.addEventListener("keydown", onKey);
}

/** Release the cover when there is no visible destination or navigation cannot complete. */
export function cancelLogoReturn() {
  clearPendingReturn();
  try { sessionStorage.removeItem(LOGO_RETURN_KEY); } catch { /* storage unavailable */ }
}

/** The in-memory position survives route unmount; storage is a fallback for a full navigation. */
export function consumeLogoReturn() {
  const stored = consume(LOGO_RETURN_KEY, 12_000);
  return pendingReturn?.rect ?? stored;
}

/** The same flapping mark lands on the visible workspace logo without a second loading logo. */
export function flyLogoHome(target: Element, from: FlightRect, hideTarget = true) {
  if (reducedMotion()) { clearPendingReturn(); return; }
  const to = target.getBoundingClientRect();
  if (!to.width || !to.height) { clearPendingReturn(); return; }
  const pending = pendingReturn;
  const ghost = pending?.ghost ?? target.cloneNode(true) as HTMLElement;
  if (!pending) {
    Object.assign(ghost.style, { position: "fixed", left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.width}px`, margin: "0", zIndex: "999", pointerEvents: "none", transformOrigin: "0 0", color: getComputedStyle(target).color });
    ghost.setAttribute("aria-hidden", "true");
    document.body.appendChild(ghost);
  } else {
    window.clearTimeout(pending.timer);
    window.removeEventListener("popstate", pending.cancel);
    window.removeEventListener("keydown", pending.onKey);
    pendingReturn = null;
    pending.cover.style.pointerEvents = "none";
    pending.cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: "forwards" });
  }
  const real = target as HTMLElement;
  const previous = real.style.visibility;
  if (hideTarget) real.style.visibility = "hidden";
  const done = () => {
    ghost.remove();
    pending?.cover.remove();
    if (hideTarget) real.style.visibility = previous;
  };
  const animation = ghost.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width})`, opacity: hideTarget ? 1 : 0, color: getComputedStyle(target).color },
    ],
    { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
  );
  animation.onfinish = animation.oncancel = done;
}
