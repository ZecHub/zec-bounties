// Zcash brand yellow
export const ZCASH_YELLOW = "#F4B728";
export const ZCASH_YELLOW_DARK = "#1a1a1a";

/**
 * Custom Zcash glyph.
 *
 * Size comes from `size` (px, exact) or `className`.
 */
export function ZecIcon({
  className = "h-4 w-4",
  size,
}: {
  className?: string;
  size?: number;
  filled?: boolean;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="443 369 194 342"
      className={`flex-none shrink-0 ${size ? "" : className}`}
      width={size}
      height={size}
      style={{
        fill: ZCASH_YELLOW,
        ...(size
          ? { width: size, height: size, minWidth: size, minHeight: size }
          : null),
      }}
      role="img"
      aria-label="ZEC"
    >
      <path d="M636.3,455.9v-41.1h-73.7v-45.3h-45.3v45.3h-73.7v54.5h114.2l-114.2,155v41.1h73.7v45.2h45.3v-45.2h73.7v-54.5H522L636.3,455.9L636.3,455.9z" />
    </svg>
  );
}
