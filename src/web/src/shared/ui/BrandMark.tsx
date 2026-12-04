// The Tangentry mark uses a terminal prompt and cursor.
export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return <span className={className} aria-hidden="true"><svg viewBox="0 0 64 64" focusable="false">
    <path d="M6 6h52v52H6z" fill="none" stroke="currentColor" strokeWidth="2"/>
    <path d="m19 22 10 10-10 10m16 0h11" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="square" strokeLinejoin="miter"/>
  </svg></span>
}
