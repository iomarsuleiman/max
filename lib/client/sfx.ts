"use client";

let ctx: AudioContext | null = null;
let enabled = true;

export function setSoundsEnabled(on: boolean) {
  enabled = on;
  if (on) preloadSounds();
  preloadPoof();
}

function audio(): AudioContext | null {
  if (!enabled || typeof window === "undefined" || document.hidden) return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  return ctx;
}

// A warm recorded air whoosh (public/sfx/poof.wav, CC0, see public/sfx/CREDITS.md).
const TRASH_SOUND = "/sfx/poof.wav";
let trashBytes: Promise<ArrayBuffer | null> | null = null;
let trashBuffer: Promise<AudioBuffer | null> | null = null;

/** Fetch the sound files ahead of time so the first delete plays without a gap. */
export function preloadSounds() {
  if (typeof window === "undefined") return;
  trashBytes ??= fetch(TRASH_SOUND)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .catch(() => null);
}

function trashSound(a: AudioContext): Promise<AudioBuffer | null> {
  preloadSounds();
  trashBuffer ??= trashBytes!.then((bytes) => (bytes ? a.decodeAudioData(bytes.slice(0)) : null)).catch(() => null);
  return trashBuffer;
}

/**
 * A soft, warm, airy "poof" when a page goes to the trash: runs the recorded air whoosh through
 * a velvety low-pass sweep and smooth fade envelope (no harsh hiss or rough transient), paired
 * with a subtle warm low-end cushion.
 */
export function playTrash() {
  const a = audio();
  if (!a) return;
  void trashSound(a).then((buffer) => {
    const t = a.currentTime;
    const dur = 0.28;

    // Velvety low-pass sweep removes harsh high-frequency roughness.
    const lp = a.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 0.55;
    lp.frequency.setValueAtTime(1150, t);
    lp.frequency.exponentialRampToValueAtTime(280, t + dur);

    // Trim sub-bass thump so it stays airy and light.
    const hp = a.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 95;

    // Soft attack + smooth exponential tail.
    const env = a.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.36, t + 0.022);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    if (buffer) {
      const source = a.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1.08;
      source.connect(hp).connect(lp).connect(env).connect(a.destination);
      source.start(t);
      source.stop(t + dur + 0.02);
    } else {
      // Fallback: pure soft pink-noise puff if audio file wasn't fetched.
      const len = Math.floor(a.sampleRate * dur);
      const noise = a.createBuffer(1, len, a.sampleRate);
      const data = noise.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        data[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
      }
      const source = a.createBufferSource();
      source.buffer = noise;
      source.connect(hp).connect(lp).connect(env).connect(a.destination);
      source.start(t);
    }

    // Tiny warm cushion underneath for that soft "puff" body.
    const body = a.createOscillator();
    body.type = "sine";
    body.frequency.setValueAtTime(185, t);
    body.frequency.exponentialRampToValueAtTime(82, t + 0.11);
    const bodyGain = a.createGain();
    bodyGain.gain.setValueAtTime(0.0001, t);
    bodyGain.gain.linearRampToValueAtTime(0.055, t + 0.015);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    body.connect(bodyGain).connect(a.destination);
    body.start(t);
    body.stop(t + 0.13);
  });
}

const POOF_FRAMES = 5;
const POOF_FRAME_MS = 80;
const POOF_SPRITE = "/sfx/poof.svg";
let poofSprite: HTMLImageElement | null = null;

/** Decode the cloud sprite up front so the first poof doesn't flash empty frames. */
function preloadPoof() {
  if (typeof window === "undefined" || poofSprite) return;
  poofSprite = new Image();
  poofSprite.src = POOF_SPRITE;
}

/**
 * The page's row in the sidebar goes "poof", cloned from dragging an item off the macOS Dock:
 * the row vanishes at once and a cartoon smoke cloud plays where it was, as five hand-drawn
 * frames stepped through without tweening (public/sfx/poof.svg, made by
 * scripts/generate-poof-sprite.mjs). The caller clears the row animation after the mutation.
 */
export function poof(pageId: string): Promise<() => void> {
  const rows = [...document.querySelectorAll<HTMLElement>(`[data-page-id="${CSS.escape(pageId)}"]`)];
  const restore = () => rows.forEach((row) => row.classList.remove("max-poofing"));
  if (!rows.length || matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.reduceMotion === "on") return Promise.resolve(restore);
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    if (!box.width && !box.height) continue;
    const puff = document.createElement("span");
    puff.className = "max-poof";
    puff.setAttribute("aria-hidden", "true");
    puff.style.left = `${box.left + Math.min(box.width, 160) / 2}px`;
    puff.style.top = `${box.top + box.height / 2}px`;
    puff.style.setProperty("--poof-frames", String(POOF_FRAMES));
    puff.style.animationDuration = `${POOF_FRAMES * POOF_FRAME_MS}ms`;
    document.body.appendChild(puff);
    window.setTimeout(() => puff.remove(), POOF_FRAMES * POOF_FRAME_MS + 50);
    row.classList.add("max-poofing");
  }
  return new Promise((resolve) => window.setTimeout(() => resolve(restore), 60));
}
