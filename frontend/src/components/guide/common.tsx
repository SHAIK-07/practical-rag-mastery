import { useEffect, useState, type ReactNode } from "react";
import { Spinner } from "../ui";

/** True once the element has scrolled into view: labs start their animation then, not on page load.
 *  Returns a callback ref, so it also works for elements that appear after loading. */
export function useInView<T extends Element>(threshold = 0.25) {
  const [el, setEl] = useState<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen, threshold]);
  return [setEl as (node: T | null) => void, seen] as const;
}

const cache = new Map<string, Promise<unknown>>();
function getCached(url: string) {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => ({}))).detail ?? r.statusText))));
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

/** GET JSON from the lab API (cached per URL); `url = null` waits. */
export function useLab<T>(url: string | null) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: "", loading: !!url });
  useEffect(() => {
    if (!url) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: "" }));
    getCached(url)
      .then((data) => { if (live) setState({ data: data as T, error: "", loading: false }); })
      .catch((e) => { if (live) setState((s) => ({ ...s, error: String(e.message ?? e), loading: false })); });
    return () => { live = false; };
  }, [url]);
  return state;
}

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Steps 0..count-1 on a timer while `playing`; `restart()` goes back to 0. Reduced motion jumps to the end. */
export function useStepper(count: number, ms: number, playing: boolean, loop = false) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!playing) return;
    if (reducedMotion()) { setStep(count - 1); return; }
    const id = window.setInterval(() => setStep((s) => (s + 1 < count ? s + 1 : loop ? 0 : s)), ms);
    return () => window.clearInterval(id);
  }, [playing, count, ms, loop]);
  return { step, setStep, restart: () => setStep(0) };
}

/** Number that counts up from 0 when shown. */
export function CountUp({ value, ms = 1100, start = true, format = (n: number) => Math.round(n).toLocaleString("en-IN") }: {
  value: number; ms?: number; start?: boolean; format?: (n: number) => string;
}) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!start) return;
    if (reducedMotion()) { setN(value); return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      setN(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms, start]);
  return <>{format(n)}</>;
}

export type LabKind = "live" | "sketch" | "play";

const BADGE: Record<LabKind, { label: string; title: string; cls: string }> = {
  live: { label: "LIVE · real data", title: "Computed now by the backend from our real corpus and local models (0 Gemini calls)",
    cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  play: { label: "INTERACTIVE", title: "Change the inputs: the numbers are computed in your browser with the same formulas as the notebook",
    cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  sketch: { label: "ILLUSTRATIVE", title: "An animation of the idea. Example wording comes from the study guide's real run; the motion is a sketch.",
    cls: "bg-violet-50 text-violet-700 ring-violet-200" },
};

export function LabBadge({ kind }: { kind: LabKind }) {
  const b = BADGE[kind];
  return (
    <span title={b.title} className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs font-semibold tracking-wide ring-1 ${b.cls}`}>
      {kind === "live" && <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />}{b.label}
    </span>
  );
}

/** Frame for one visual lab. */
export function LabCard({ title, kind, caption, actions, children, id }: {
  title: string; kind: LabKind; caption?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string;
}) {
  return (
    <section id={id} className="scroll-mt-4 rounded-xl card p-5 ring-1 ring-stone-200">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-semibold tracking-tight text-stone-900">{title}</h3>
        <LabBadge kind={kind} />
        <div className="ml-auto flex items-center gap-1.5">{actions}</div>
      </div>
      {caption && <p className="mb-4 max-w-3xl text-small leading-relaxed text-stone-500">{caption}</p>}
      {children}
    </section>
  );
}

export function LabState({ loading, error }: { loading: boolean; error: string }) {
  if (error) return <div className="rounded-xl bg-red-50 p-3 text-xs text-red-700">Could not load: {error}</div>;
  if (loading) return <div className="flex h-32 items-center justify-center"><Spinner /></div>;
  return null;
}

export function PillButton({ onClick, children, active, title }: { onClick: () => void; children: ReactNode; active?: boolean; title?: string }) {
  return (
    <button type="button" onClick={onClick} title={title}
      className={`rounded-md px-2.5 py-1 text-xs font-medium ring-1 transition ${active ? "bg-stone-900 text-white ring-stone-900" : "btn-secondary text-stone-700 ring-stone-300 hover:bg-white"}`}>
      {children}
    </button>
  );
}

/** iOS-style segmented control. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const i = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="relative inline-grid rounded-md bg-stone-100 p-0.5 text-xs" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <span className="absolute inset-y-0.5 left-0.5 rounded card shadow-sm ring-1 ring-stone-200 transition-transform duration-200"
        style={{ width: `calc(${100 / options.length}% - 2px)`, transform: `translateX(${i * 100}%)` }} />
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={`relative z-10 whitespace-nowrap rounded px-3 py-1 transition-colors ${o.value === value ? "font-semibold text-stone-900" : "text-stone-500 hover:text-stone-700"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Horizontal bar that grows to `pct` (0-1) once `show` is true. */
export function GrowBar({ pct, show, className = "bg-accent", delay = 0, height = "h-2", color }: {
  pct: number; show: boolean; className?: string; delay?: number; height?: string; color?: string;
}) {
  return (
    <div className={`relative ${height} w-full overflow-hidden rounded-full bg-stone-100`}>
      <div className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-1000 ease-[cubic-bezier(0.22,1,0.36,1)] ${className}`}
        style={{ width: show ? `${Math.max(0, Math.min(1, pct)) * 100}%` : "0%", transitionDelay: `${delay}ms`, background: color }} />
    </div>
  );
}

export const fmtIN = (n: number) => Math.round(n).toLocaleString("en-IN");
export const rupees = (n: number) => `₹${fmtIN(n)}`;
