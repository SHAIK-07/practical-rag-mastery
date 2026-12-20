// One line-icon set for the Data tab's steps (instead of emoji, which render differently on every OS).
import type { ReactNode } from "react";
import type { Section } from "./common";

const PATHS: Record<Section, ReactNode> = {
  overview: <><path d="M9 4 3 6.5v13.5L9 17.5l6 2.5 6-2.5V4l-6 2.5L9 4Z" /><path d="M9 4v13.5M15 6.5V20" /></>,
  files: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
  chunks: <><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="3" width="8" height="8" rx="2" /><rect x="3" y="13" width="8" height="8" rx="2" /><rect x="14.5" y="14.5" width="7" height="7" rx="2" transform="rotate(12 18 18)" /></>,
  embeddings: <><path d="M4 20V10M9 20V4M14 20v-7M19 20V8" /><circle cx="4" cy="7" r="1.4" /><circle cx="14" cy="10" r="1.4" /><circle cx="19" cy="5" r="1.4" /></>,
  indexes: <><circle cx="6" cy="6" r="2.2" /><circle cx="18" cy="7" r="2.2" /><circle cx="12" cy="13" r="2.2" /><circle cx="5" cy="18" r="2.2" /><circle cx="18" cy="18" r="2.2" /><path d="M7.7 7.4 10.4 11.4M16.3 8.4 13.6 11.4M10.3 14.4 6.6 16.6M13.8 14.4l2.5 2.3M8.2 6.1h7.6" /></>,
  hashes: <><path d="M5 9h15M4 15h15M10 3 8 21M16 3l-2 18" /></>,
  cache: <><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" /></>,
  golden: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></>,
};

const CARD: Record<"stored" | "save" | "read", ReactNode> = {
  stored: <><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z" /><path d="m3 8 9 5 9-5M12 13v8" /></>,
  save: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M5 21h14" /></>,
  read: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
};

/** The small icons of the "How it's stored / Save / Retrieve" cards. */
export function CardIcon({ kind }: { kind: keyof typeof CARD }) {
  const tone = kind === "stored" ? "bg-stone-100 text-stone-600" : kind === "save" ? "bg-emerald-50 text-emerald-700" : "bg-sky-50 text-sky-700";
  return (
    <span className={`inline-flex size-6 items-center justify-center rounded-lg ${tone}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className="size-3.5" aria-hidden>{CARD[kind]}</svg>
    </span>
  );
}

export function Glyph({ id, className = "size-4" }: { id: Section; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {PATHS[id]}
    </svg>
  );
}

/** A neutral tile with the step's glyph. */
export function StepIcon({ id, size = "md" }: { id: Section; size?: "sm" | "md" }) {
  const box = size === "sm" ? "size-6 rounded-md" : "size-8 rounded-lg";
  return (
    <span className={`tile inline-flex shrink-0 items-center justify-center bg-stone-100 text-stone-700 ${box}`}>
      <Glyph id={id} className={size === "sm" ? "size-3.5" : "size-[18px]"} />
    </span>
  );
}
