import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Spinner } from "../ui";
import { Icon } from "../Icon";

export type Section = "overview" | "files" | "chunks" | "embeddings" | "indexes" | "hashes" | "cache" | "golden";
export type Nav = { go: (s: Section) => void; file: (path: string) => void; chunk: (id: string) => void; embedding: (id: string) => void };

/** Fetch on mount and whenever `key` changes; `reload` fetches again. */
export function useData<T>(fetcher: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: "", loading: true });
  const latest = useRef(fetcher);
  latest.current = fetcher;
  const load = useCallback(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: "" }));
    latest.current().then((data) => alive && setState({ data, error: "", loading: false }))
      .catch((e) => alive && setState((s) => ({ ...s, error: String(e.message ?? e), loading: false })));
    return () => { alive = false; };
  }, []);
  useEffect(() => load(), [key, load]);
  return { ...state, reload: load };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(t); }, [value, ms]);
  return v;
}

export const fmtBytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)} KB` : `${n} B`);
export const fmtN = (n: number) => n.toLocaleString("en-IN");
export const ago = (t: number | null) => {
  if (!t) return "never";
  const s = Date.now() / 1000 - t;
  return s < 60 ? `${Math.round(s)} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};

export function Loading({ error, loading }: { error: string; loading: boolean }) {
  if (error) return <div className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">{error}</div>;
  if (loading) return <div className="flex items-center gap-2 p-6 text-sm text-stone-500"><Spinner /> loading…</div>;
  return null;
}

export function Panel({ title, sub, right, children, className = "" }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-3xl card p-4 ring-1 ring-stone-200 animate-fade-up ${className}`}>
      {(title || right) && (
        <div className="mb-2.5 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            {title && <div className="text-sm font-semibold tracking-tight text-stone-900">{title}</div>}
            {sub && <div className="text-xs text-stone-500">{sub}</div>}
          </div>
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

export function Hash({ value, n = 12 }: { value: string; n?: number }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-stone-300">—</span>;
  return (
    <button type="button" title={`${value} (click to copy)`}
      onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(value); setCopied(true); window.setTimeout(() => setCopied(false), 900); }}
      className="rounded-md bg-stone-100 px-1.5 py-px font-mono text-2xs text-stone-600 transition hover:bg-stone-200">
      {copied ? "copied" : value.slice(0, n)}
    </button>
  );
}

export function Stat({ label, value, sub, onClick }: { label: string; value: ReactNode; sub?: ReactNode; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} onClick={onClick}
      className={`rounded-lg card p-3 text-left ring-1 ring-stone-200 ${onClick ? "lift cursor-pointer" : ""}`}>
      <div className="text-2xs font-medium text-stone-500">{label}</div>
      <div className="font-mono text-lg font-semibold tabular-nums text-stone-900">{value}</div>
      {sub && <div className="mt-0.5 text-2xs text-stone-500">{sub}</div>}
    </Tag>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="flex items-center rounded-lg card px-3 ring-1 ring-stone-300 focus-within:ring-2 focus-within:ring-accent/50">
      <Icon name="search" className="size-3.5 text-stone-500" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm outline-none" />
      {value && <button type="button" onClick={() => onChange("")} aria-label="Clear search" className="text-stone-500 hover:text-stone-800"><Icon name="x" className="size-3.5" /></button>}
    </div>
  );
}

export function KV({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-stone-500">{k}</dt>
          <dd className="min-w-0 break-words text-stone-700">{v === "" || v === null || v === undefined ? <span className="text-stone-300">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}
