// The TaxLens mark: a lens over stacked chunks, with ₹ in the glass. The same drawing is public/favicon.svg.

export const APP_NAME = "TaxLens";
export const APP_TAGLINE = "RAG, taken apart";

export function Logo({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={className} role="img" aria-label={`${APP_NAME} logo`}>
      <rect width="32" height="32" rx="8" fill="#1c1917" />
      <g fill="#fff" opacity=".45">
        <rect x="5" y="7" width="11" height="2.4" rx="1.2" />
        <rect x="5" y="11.5" width="7" height="2.4" rx="1.2" />
        <rect x="5" y="16" width="6" height="2.4" rx="1.2" />
        <rect x="5" y="20.5" width="8" height="2.4" rx="1.2" />
      </g>
      <circle cx="18.5" cy="14.5" r="7.2" fill="#0a6cf0" stroke="#fff" strokeWidth="2.4" />
      <path d="M23.8 19.8 27 23" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M15.6 11.1h5.8M15.6 13.5h5.8M16.4 11.1h1.5a2.2 2.2 0 0 1 0 4.5h-1.5l4 3.4" fill="none" stroke="#fff"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
