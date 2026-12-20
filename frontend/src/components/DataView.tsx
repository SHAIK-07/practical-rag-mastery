import { useState, type ReactNode } from "react";
import { AccessBadge, ChunkLink, YearBadge } from "./ui";

// Renders any step's `data`: chunk tables with score bars, chips, vectors, token history, nested objects.

const DESCRIBE = new Set(["id", "file", "title", "access", "year", "section", "snippet"]);
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isPrim = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
const isChunkRow = (v: unknown) => isObj(v) && typeof v.id === "string" && ("snippet" in v || "file" in v);

export function fmtNum(n: number) {
  if (Number.isInteger(n)) return n.toLocaleString("en-IN");
  return Math.abs(n) < 0.001 ? n.toExponential(1) : n.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

function Prim({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-stone-500">—</span>;
  if (typeof value === "boolean") return value ? <span className="text-emerald-600">✓</span> : <span className="text-stone-500">✗</span>;
  if (typeof value === "number") return <span className="font-mono">{fmtNum(value)}</span>;
  return <span>{String(value)}</span>;
}

export function DataView({ data }: { data: Obj }) {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  if (!entries.length) return null;
  return (
    <div className="space-y-2.5 text-xs">
      {entries.map(([key, value]) => (
        <div key={key}>
          <div className="mb-0.5 font-medium text-stone-500">{key.replaceAll("_", " ")}</div>
          <Value name={key} value={value} />
        </div>
      ))}
    </div>
  );
}

function Value({ name, value }: { name: string; value: unknown }): ReactNode {
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-stone-500">none</span>;
    if (name === "first_values" && value.every((v) => typeof v === "number")) return <VectorBars values={value as number[]} />;
    if (name === "history" && value.every((v) => isObj(v) && "tokens" in v)) return <TokenHistory rows={value as Obj[]} />;
    if (value.every(isPrim)) return <Chips items={value} />;
    if (value.every(isObj)) return <RowsTable rows={value as Obj[]} />;
    return <pre className="overflow-x-auto rounded bg-stone-50 p-2 font-mono text-2xs">{JSON.stringify(value, null, 1)}</pre>;
  }
  if (isObj(value)) {
    const vals = Object.entries(value);
    if (!vals.length) return <span className="text-stone-500">none</span>;
    if (vals.every(([, v]) => isPrim(v)))
      return (
        <div className="flex flex-wrap gap-1">
          {vals.map(([k, v]) => (
            <span key={k} className="rounded-full card px-2 py-0.5 ring-1 ring-stone-200"><span className="text-stone-500">{k}:</span> <Prim value={v} /></span>
          ))}
        </div>
      );
    return <div className="border-l-2 border-stone-200 pl-2"><DataView data={value} /></div>;
  }
  if (typeof value === "string" && value.length > 120)
    return <p className="whitespace-pre-wrap rounded-xl card p-2.5 leading-relaxed text-stone-700 ring-1 ring-stone-200">{value}</p>;
  return <Prim value={value} />;
}

function Chips({ items }: { items: unknown[] }) {
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((v, i) => (
        <span key={i} className="rounded-full card px-2 py-0.5 font-mono text-2xs text-stone-700 ring-1 ring-stone-200">{String(v)}</span>
      ))}
    </div>
  );
}

function VectorBars({ values }: { values: number[] }) {
  const max = Math.max(...values.map(Math.abs)) || 1;
  return (
    <div className="flex items-end gap-1">
      {values.map((v, i) => (
        <div key={i} className="flex w-12 flex-col items-center">
          <div className="flex h-10 w-3 flex-col justify-center">
            <div className={`w-3 ${v >= 0 ? "self-end bg-emerald-400" : "bg-rose-400"}`} style={{ height: `${(Math.abs(v) / max) * 20}px`, marginTop: v >= 0 ? 0 : 20 }} />
          </div>
          <span className="font-mono text-2xs text-stone-500">{v.toFixed(3)}</span>
        </div>
      ))}
      <span className="pb-3 text-stone-500">… 384 dims</span>
    </div>
  );
}

function TokenHistory({ rows }: { rows: Obj[] }) {
  const max = Math.max(...rows.map((r) => Number(r.tokens) || 0)) || 1;
  return (
    <div className="space-y-1">
      {rows.map((r, i) => {
        const extra = Object.entries(r).filter(([k, v]) => !["step", "chunks", "tokens"].includes(k) && Array.isArray(v) && v.length);
        return (
          <div key={i}>
            <div className="flex items-center gap-2">
              <span className="w-28 shrink-0 text-stone-600">{String(r.step)}</span>
              <div className="h-3 flex-1 overflow-hidden rounded-full bg-black/5">
                <div className="h-3 rounded-full bg-indigo-500 transition-[width] duration-700" style={{ width: `${(Number(r.tokens) / max) * 100}%` }} />
              </div>
              <span className="w-32 shrink-0 text-right font-mono text-2xs text-stone-600">
                {Number(r.tokens).toLocaleString("en-IN")} tok · {String(r.chunks)} ch
              </span>
            </div>
            {extra.map(([k, v]) => (
              <div key={k} className="mt-1 ml-28 pl-2"><span className="text-stone-500">{k}</span><Value name={k} value={v} /></div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Flattens one level of nested objects (e.g. fusion `ranks`) into columns. */
function columnsOf(rows: Obj[], chunk: boolean) {
  const cols: { key: string; sub?: string }[] = [];
  const seen = new Set<string>();
  for (const row of rows)
    for (const [k, v] of Object.entries(row)) {
      if (chunk && (DESCRIBE.has(k) || k === "n")) continue;
      if (isObj(v)) {
        for (const sub of Object.keys(v)) if (!seen.has(`${k}.${sub}`)) { seen.add(`${k}.${sub}`); cols.push({ key: k, sub }); }
      } else if (!seen.has(k)) { seen.add(k); cols.push({ key: k }); }
    }
  return cols;
}

const cell = (row: Obj, c: { key: string; sub?: string }) => (c.sub ? (row[c.key] as Obj | undefined)?.[c.sub] : row[c.key]);

function RowsTable({ rows }: { rows: Obj[] }) {
  const [all, setAll] = useState(false);
  const chunk = rows.every(isChunkRow);
  const cols = columnsOf(rows, chunk);
  const max: Record<string, number> = {};
  for (const c of cols) {
    const nums = rows.map((r) => cell(r, c)).filter((v): v is number => typeof v === "number");
    if (nums.length) max[c.key + (c.sub ?? "")] = Math.max(...nums.map(Math.abs)) || 1;
  }
  const shown = all ? rows : rows.slice(0, 12);
  return (
    <div className="overflow-x-auto rounded-xl card ring-1 ring-stone-200">
      <table className="w-full text-2xs">
        <thead className="bg-black/[0.03] text-stone-500">
          <tr>
            <th className="px-1.5 py-1 text-left font-medium">#</th>
            {chunk && <th className="px-1.5 py-1 text-left font-medium">chunk</th>}
            {cols.map((c) => (
              <th key={c.key + (c.sub ?? "")} className="px-1.5 py-1 text-left font-medium whitespace-nowrap">
                {c.sub ? <><span className="text-stone-500">{c.key} · </span>{c.sub}</> : c.key.replaceAll("_", " ")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, i) => (
            <tr key={i} className="border-t border-stone-200 align-top transition-colors hover:bg-accent/[0.04]">
              <td className="px-1.5 py-1 text-stone-500">{typeof row.n === "number" ? row.n : i + 1}</td>
              {chunk && (
                <td className="max-w-md px-1.5 py-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <ChunkLink id={String(row.id)}>{String(row.file || row.id)}</ChunkLink>
                    {row.section ? <span className="text-stone-500">S{String(row.section)}</span> : null}
                    <YearBadge year={row.year as string} />
                    <AccessBadge access={row.access as string} />
                  </div>
                  {row.snippet ? <div className="line-clamp-2 text-stone-500">{String(row.snippet)}</div> : null}
                </td>
              )}
              {cols.map((c) => {
                const v = cell(row, c);
                const m = max[c.key + (c.sub ?? "")];
                return (
                  <td key={c.key + (c.sub ?? "")} className="px-1.5 py-1 whitespace-nowrap">
                    {c.key === "id" && typeof v === "string" ? <ChunkLink id={v} /> :
                      typeof v === "number" && m ? (
                        <div className="flex items-center gap-1.5">
                          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-black/5"><div className="h-1.5 rounded-full bg-accent transition-[width] duration-700" style={{ width: `${(Math.abs(v) / m) * 100}%` }} /></div>
                          <Prim value={v} />
                        </div>
                      ) : isPrim(v) ? <Prim value={v} /> : <span className="font-mono">{JSON.stringify(v)}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 12 && (
        <button type="button" onClick={() => setAll(!all)} className="w-full border-t border-stone-200 py-1.5 text-2xs font-medium text-accent hover:bg-accent/5">
          {all ? "show fewer" : `show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}
