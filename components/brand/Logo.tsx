import type { CSSProperties, SVGProps } from "react";

/** The Max butterfly mark. Inherits the current text colour. */
import { MARK_PATH } from "@/lib/brand";
export { MARK_PATH };

export function LogoMark({ title, ...props }: SVGProps<SVGSVGElement> & { title?: string }) {
  return (
    <svg viewBox="0 0 100 100" fill="currentColor" role={title ? "img" : undefined} aria-hidden={title ? undefined : true} {...props}>
      {title && <title>{title}</title>}
      <path d={MARK_PATH} />
    </svg>
  );
}

/** Flapping Max butterfly used as the loading indicator across the app. */
export function ButterflyLoader({
  className = "size-4",
  label = "Loading",
  decorative = false,
  style,
}: {
  className?: string;
  label?: string;
  decorative?: boolean;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`butterfly-loader ${className}`}
      style={style}
      role={decorative ? undefined : "status"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
    >
      <span className="butterfly-loader__body">
        <span className="butterfly-wing butterfly-wing--left">
          <svg viewBox="0 0 50 100" className="block size-full" fill="currentColor" aria-hidden focusable="false">
            <path d={MARK_PATH} />
          </svg>
        </span>
        <span className="butterfly-wing butterfly-wing--right">
          <svg viewBox="50 0 50 100" className="block size-full" fill="currentColor" aria-hidden focusable="false">
            <path d={MARK_PATH} />
          </svg>
        </span>
      </span>
    </span>
  );
}
