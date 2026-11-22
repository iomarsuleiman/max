/** Per-device conveniences in localStorage. Every access is guarded: storage can be unavailable. */
export function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(`max:${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: unknown): boolean {
  try {
    if (value === undefined || value === null) window.localStorage.removeItem(`max:${key}`);
    else window.localStorage.setItem(`max:${key}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function localKeys(prefix: string): string[] {
  try {
    const storage = window.localStorage;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(`max:${prefix}`)) keys.push(key.slice(4));
    }
    return keys;
  } catch {
    return [];
  }
}
