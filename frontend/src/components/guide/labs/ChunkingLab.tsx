import { useMemo, useState } from "react";
import { LabCard, LabState, PillButton, useInView, useLab } from "../common";

type Section = {
  section: string; heading: string; act: string; header: string; text: string;
  chunks: { id: string; text: string; page: number; tokens: number }[]
};

const SECTIONS = [
  { n: "202", label: "S202 new tax regime" },
  { n: "29", label: "S29 employee welfare" },
  { n: "19", label: "S19 salary deductions" },
];

const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

type Piece = { start: number; end: number; midWord: boolean };

function naivePieces(text: string, size: number): Piece[] {
  const out: Piece[] = [];
  for (let s = 0; s < text.length; s += size) {
    const e = Math.min(text.length, s + size);
    out.push({ start: s, end: e, midWord: e < text.length && isWord(text[e - 1]) && isWord(text[e]) });
  }
  return out;
}

export function ChunkingLab() {
  const [n, setN] = useState("202");
  const [size, setSize] = useState(800);
  const [pick, setPick] = useState<{ kind: "naive" | "smart"; i: number }>({ kind: "naive", i: 1 });
  const { data, error, loading } = useLab<Section>(`/api/lab/section?number=${n}`);
  const [ref, seen] = useInView<HTMLDivElement>();

  const naive = useMemo(() => (data ? naivePieces(data.text, size) : []), [data, size]);
  const smart = useMemo(() => {
    let at = 0;
    return (data?.chunks ?? []).map((c) => { const p = { start: at, end: at + c.text.length + 1, c }; at = p.end; return p; });
  }, [data]);
  const total = data ? data.text.length : 1;
  const cuts = naive.filter((p) => p.midWord).length;

  const selNaive = pick.kind === "naive" ? naive[Math.min(pick.i, naive.length - 1)] : null;
  const selSmart = pick.kind === "smart" ? smart[Math.min(pick.i, smart.length - 1)] : null;

  const ribbon = (kind: "naive" | "smart", pieces: { start: number; end: number; midWord?: boolean }[], colors: string[]) => (
    <div className="flex h-9 w-full overflow-hidden rounded-xl ring-1 ring-stone-200">
      {pieces.map((p, i) => {
        const active = pick.kind === kind && pick.i === i;
        return (
          <button key={`${kind}-${size}-${i}`} type="button" onClick={() => setPick({ kind, i })}
            title={`${kind === "naive" ? "naive" : "structured"} chunk ${i + 1}: ${p.end - p.start} chars`}
            className={`relative h-full border-r border-white/80 transition-all duration-300 ${active ? "brightness-95 saturate-150" : "hover:brightness-105"} ${seen ? "animate-pop" : "opacity-0"}`}
            style={{ width: `${((p.end - p.start) / total) * 100}%`, background: colors[i % colors.length], animationDelay: `${i * 45}ms` }}>
            {active && <span className="absolute inset-0 ring-2 ring-stone-900/60 ring-inset" />}
            {p.midWord && <span title="cut in the middle of a word" className="absolute top-0 -right-px h-full w-0.5 bg-red-500" />}
          </button>
        );
      })}
    </div>
  );

  return (
    <LabCard title="Where you cut decides what can be found" kind="live"
      caption="A real section of the Income-tax Act, 2025, chunked two ways. Naive cuts every N characters (notebook 01); structured chunks follow the Act's sections and start with a context header (notebook 02). Click any piece to read it.">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {SECTIONS.map((s) => <PillButton key={s.n} active={n === s.n} onClick={() => { setN(s.n); setPick({ kind: "naive", i: 1 }); }}>{s.label}</PillButton>)}
        <label className="ml-auto flex items-center gap-2 text-xs text-stone-600">
          naive size <input type="range" min={200} max={2000} step={100} value={size} onChange={(e) => setSize(+e.target.value)} className="w-36 accent-[#ff9f0a]" />
          <b className="w-16 font-mono">{size} ch</b>
        </label>
      </div>
      <div ref={ref}>
        <LabState loading={loading && !data} error={error} />
        {data && (
          <div className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-baseline gap-2 text-xs">
                <b>Naive</b><span className="text-stone-500">{naive.length} chunks ·</span>
                <span className={cuts ? "font-medium text-red-600" : "text-emerald-600"}>{cuts} cut mid-word</span>
                <span className="text-stone-500">· none of them knows it is section {data.section}</span>
              </div>
              {ribbon("naive", naive, ["#ffe2b8", "#ffd08a"])}
            </div>
            <div>
              <div className="mb-1.5 flex items-baseline gap-2 text-xs">
                <b>Structured</b><span className="text-stone-500">{smart.length} chunks · each starts with</span>
                <code className="rounded bg-sky-50 px-1 font-mono text-2xs text-sky-800">{data.header}</code>
              </div>
              {ribbon("smart", smart, ["#cfe6ff", "#a9d2ff"])}
            </div>

            <div key={`${pick.kind}-${pick.i}-${size}`} className="rounded-2xl card p-4 ring-1 ring-stone-200 animate-fade-up">
              {selNaive && (
                <>
                  <div className="mb-2 text-xs text-stone-500">Naive chunk {naive.indexOf(selNaive) + 1} of {naive.length} · characters {selNaive.start}–{selNaive.end}</div>
                  <p className="max-h-56 overflow-y-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-stone-700">
                    {selNaive.start > 0 && isWord(data.text[selNaive.start - 1]) && isWord(data.text[selNaive.start])
                      ? <><mark className="rounded bg-red-100 text-red-700">{data.text.slice(selNaive.start, selNaive.start + 12)}</mark>{data.text.slice(selNaive.start + 12, selNaive.end)}</>
                      : data.text.slice(selNaive.start, selNaive.end)}
                    {selNaive.midWord && <mark className="rounded bg-red-100 text-red-700">✂</mark>}
                  </p>
                  <p className="mt-2 text-xs text-stone-500">No title and no section label: nothing tells the retriever or the LLM that this text belongs to section {data.section} of the Act.</p>
                </>
              )}
              {selSmart && (
                <>
                  <div className="mb-2 text-xs text-stone-500">Structured chunk {smart.indexOf(selSmart) + 1} of {smart.length} · page {selSmart.c.page} · {selSmart.c.tokens} tokens</div>
                  <p className="max-h-56 overflow-y-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-stone-700">
                    <span className="rounded bg-sky-100 text-sky-800">{data.header}</span>{"\n\n"}{selSmart.c.text}
                  </p>
                  <p className="mt-2 text-xs text-stone-500">The header travels with every piece, so even the 3rd slice of a section knows where it came from. All slices share a parent id, so the whole section can be fetched back (small-to-big).</p>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </LabCard>
  );
}
