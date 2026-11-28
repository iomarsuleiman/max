/** Where to go after signing in or up: only same-site paths ("/f/…", "/name/form/…"), never another site. */
export function safeReturn(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.length > 512) return null;
  return value;
}
