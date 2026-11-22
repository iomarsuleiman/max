import type { SVGProps } from "react";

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
