"use client";

import { cn } from "@/components/ui";

/**
 * Crisp, authentic SVG brand icons for Max's connected services and built-in integrations.
 * Rendered inside a subtle uniform tile so every provider feels native to Max's Settings UI.
 */
export function BrandIcon({ id, size = 32, className }: { id: string; size?: number; className?: string }) {
  const glyph = Math.round(size * 0.56);
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-lg bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]",
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <BrandGlyph id={id} size={glyph} />
    </span>
  );
}

export function BrandGlyph({ id, size = 18 }: { id: string; size?: number }) {
  switch (id) {
    case "github":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className="text-fg">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z"
          />
        </svg>
      );
    case "google_calendar":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <rect x="3" y="3" width="18" height="18" rx="3" fill="#fff" />
          <path d="M17.5 3H6.5C4.567 3 3 4.567 3 6.5V8H21V6.5C21 4.567 19.433 3 17.5 3Z" fill="#4285F4" />
          <path d="M21 8H17V17H21V8Z" fill="#FBBC04" />
          <path d="M17 17H7V21H17V17Z" fill="#34A853" />
          <path d="M7 17H3V17.5C3 19.433 4.567 21 6.5 21H7V17Z" fill="#188038" />
          <path d="M21 17H17V21H17.5C19.433 21 21 19.433 21 17.5V17Z" fill="#EA4335" />
          <path d="M7 8H3V17H7V8Z" fill="#1967D2" />
          <rect x="7" y="8" width="10" height="9" fill="#fff" />
          <text x="12" y="15" textAnchor="middle" fontSize="7.5" fontWeight="700" fontFamily="system-ui, sans-serif" fill="#1A73E8">
            31
          </text>
        </svg>
      );
    case "google_drive":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path d="M8.5 3.5L15.5 3.5L22 14.8L15 14.8L8.5 3.5Z" fill="#FBBC04" />
          <path d="M2 14.8L5.5 20.5L18.5 20.5L22 14.8L9 14.8L2 14.8Z" fill="#4285F4" />
          <path d="M8.5 3.5L2 14.8L5.5 20.5L12 9.2L8.5 3.5Z" fill="#0F9D58" />
          <path d="M15 14.8L18.5 20.5L22 14.8H15Z" fill="#EA4335" />
        </svg>
      );
    case "gmail":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path d="M3 7.5V18.5C3 19.328 3.672 20 4.5 20H7V11.8L3 8.8V7.5Z" fill="#4285F4" />
          <path d="M21 7.5V18.5C21 19.328 20.328 20 19.5 20H17V11.8L21 8.8V7.5Z" fill="#34A853" />
          <path d="M17 6.5V11.8L21 8.8V6.8C21 5.3 19.3 4.45 18.1 5.35L17 6.5Z" fill="#FBBC04" />
          <path d="M7 11.8V6.5L12 10.25L17 6.5V11.8L12 15.55L7 11.8Z" fill="#EA4335" />
          <path d="M3 6.8V8.8L7 11.8V6.5L5.9 5.35C4.7 4.45 3 5.3 3 6.8Z" fill="#C5221F" />
        </svg>
      );
    case "plain":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#18181B" />
          <path d="M8.5 16.5V7.5H13C14.933 7.5 16.5 9.067 16.5 11C16.5 12.933 14.933 14.5 13 14.5H10.7V16.5H8.5ZM10.7 12.4H12.9C13.728 12.4 14.35 11.8 14.35 11C14.35 10.2 13.728 9.6 12.9 9.6H10.7V12.4Z" fill="#34D399" />
        </svg>
      );
    case "slack":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path d="M6.2 14.8a2 2 0 1 1-2-2h2v2Zm1 0a2 2 0 0 1 4 0v5a2 2 0 1 1-4 0v-5Z" fill="#E01E5A" />
          <path d="M9.2 6.2a2 2 0 1 1 2-2v2h-2Zm0 1a2 2 0 0 1 0 4h-5a2 2 0 1 1 0-4h5Z" fill="#36C5F0" />
          <path d="M17.8 9.2a2 2 0 1 1 2 2h-2v-2Zm-1 0a2 2 0 0 1-4 0v-5a2 2 0 1 1 4 0v5Z" fill="#2EB67D" />
          <path d="M14.8 17.8a2 2 0 1 1-2 2v-2h2Zm0-1a2 2 0 0 1 0-4h5a2 2 0 1 1 0 4h-5Z" fill="#ECB22E" />
        </svg>
      );
    case "teams":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <circle cx="17.5" cy="7.5" r="2.2" fill="#5059C9" />
          <path d="M15.5 10.8H19.6C20.4 10.8 21 11.4 21 12.2V15.5C21 17 19.8 18.2 18.3 18.2H15.5V10.8Z" fill="#5059C9" />
          <circle cx="13" cy="6.2" r="2.7" fill="#7B83EB" />
          <path d="M9.5 10.2H16.2C17.2 10.2 18 11 18 12V16.2C18 18.4 16.2 20.2 14 20.2H12C9.8 20.2 8 18.4 8 16.2V11.7C8 10.9 8.7 10.2 9.5 10.2Z" fill="#7B83EB" />
          <rect x="3" y="7.5" width="9.5" height="9.5" rx="2" fill="#4B53BC" />
          <path d="M5.4 10.1H10.1V11.5H8.55V15H7V11.5H5.4V10.1Z" fill="#fff" />
        </svg>
      );
    case "notion":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className="text-fg">
          <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.98-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466l1.823 1.447Zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933Zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952l1.448.327s0 .84-1.168.84l-3.22.186c-.094-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.14c-.093-.514.28-.887.747-.933l3.222-.187Z" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-fg-2">
          <rect x="4" y="4" width="16" height="16" rx="4" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
  }
}
