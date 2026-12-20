import { useEffect, useMemo, useState } from "react";
import { LabCard, LabState, PillButton, Segmented, useInView, useLab } from "../common";
import { StepControls, usePlayer } from "./StoryLabs";

/* Lesson 10 · caching & incremental indexing. Every number shown here comes from notebook 10's real run. */

async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function useSha(text: string) {
  const [hex, setHex] = useState("");
  useEffect(() => {
    let live = true;
    sha256Hex(text).then((h) => { if (live) setHex(h); }).catch(() => setHex(""));
    return () => { live = false; };
  }, [text]);
  return hex;
}

const bitsOf = (n: number) => (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1) + ((n >> 3) & 1);
const bitDiff = (a: string, b: string) =>
  a.length !== b.length ? 0 : [...a].reduce((s, ch, i) => s + bitsOf(parseInt(ch, 16) ^ parseInt(b[i], 16)), 0);

function HexLine({ hex, other }: { hex: string; other: string }) {
  return (
    <code key={hex} className="block break-all font-mono text-xs leading-relaxed animate-fade-up">
      {[...hex].map((ch, i) => (
        <span key={i} className={other && ch !== other[i] ? "text-rose-600" : "text-stone-500"}>{ch}</span>
      ))}
    </code>
  );
}

/* ------------------------------------------------------------------ hashing: the avalanche effect */
const QUOTE = "you will be required to verify your return within 30 days of filing of your ITR"; // G05 evidence, e-Filing portal
const TWEAKS: { value: string; label: string; apply: (t: string) => string }[] = [
  { value: "same", label: "Identical", apply: (t) => t },
  { value: "space", label: "+ one space", apply: (t) => `${t} ` },
  { value: "caps", label: "Capital Y", apply: (t) => t.charAt(0).toUpperCase() + t.slice(1) },
  { value: "double", label: "Double space", apply: (t) => t.replace("30 days", "30  days") },
];

export function HashLab() {
  const [a, setA] = useState(QUOTE);
  const [tweak, setTweak] = useState("space");
  const [b, setB] = useState(TWEAKS[1].apply(QUOTE));
  const ha = useSha(a), hb = useSha(b);
  const same = !!ha && ha === hb;
  const bits = bitDiff(ha, hb);
  const pick = (v: string) => { setTweak(v); setB(TWEAKS.find((t) => t.value === v)!.apply(a)); };
  return (
    <LabCard title="One byte in, a completely different fingerprint out" kind="play"
      caption="sha256 is computed here in your browser. Any change, even an invisible space, flips about half of the 256 bits; no change leaves every bit the same. That is why notebook 10 compares hashes, not dates, to decide what to re-parse and re-embed.">
      <div className="grid gap-3 md:grid-cols-2">
        {([["Last run (in the manifest)", a, setA, ha, hb], ["On disk now", b, (v: string) => { setTweak(""); setB(v); }, hb, ha]] as const).map(([label, text, set, hex, other]) => (
          <div key={label} className="rounded-2xl card p-3.5 ring-1 ring-stone-200">
            <div className="mb-1.5 text-2xs font-semibold uppercase tracking-wide text-stone-500">{label}</div>
            <textarea value={text} onChange={(e) => set(e.target.value)} rows={3}
              className="w-full resize-none rounded-xl bg-white p-2 text-small text-stone-800 ring-1 ring-black/10 focus:outline-none focus:ring-accent" />
            <div className="mt-2 text-2xs font-semibold text-stone-500">sha256</div>
            <HexLine hex={hex} other={other} />
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-stone-500">Change the second text:</span>
        <Segmented value={tweak} onChange={pick} options={TWEAKS.map(({ value, label }) => ({ value, label }))} />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-[auto_1fr]">
        <div className="flex items-center gap-3 rounded-2xl card px-4 py-3 ring-1 ring-stone-200">
          <div className="relative size-14">
            <svg viewBox="0 0 36 36" className="size-14 -rotate-90">
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="#e7e5e4" strokeWidth="4" />
              <circle cx="18" cy="18" r="15.5" fill="none" stroke={same ? "#34c759" : "#ff375f"} strokeWidth="4" strokeLinecap="round"
                strokeDasharray={`${(bits / 256) * 97.4} 97.4`} style={{ transition: "stroke-dasharray 600ms cubic-bezier(.22,1,.36,1)" }} />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center font-mono text-2xs font-semibold text-stone-700">{bits}</span>
          </div>
          <div className="text-xs text-stone-600">of 256 bits<br />differ</div>
        </div>
        <div key={String(same)} className={`rounded-2xl p-3.5 text-small ring-1 animate-fade-up ${same ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>
          {same
            ? <><b>unchanged</b>: skip it. No parsing, no chunking, no embedding. In the real run, all 524 source files (114 MB) were hashed in 0.7 s and all 524 were unchanged.</>
            : <><b>changed</b>: only this file is parsed and chunked again, and only its chunks whose text hash is new are embedded. The other files are not touched.</>}
        </div>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ record manager: incremental sync */
type Tile = "plain" | "added" | "deleted" | "edited" | "new" | "embedded" | "reused" | "gone" | "hidden";
const SYNC_STEPS: { say: string; tiles: (i: number) => Tile; row: number }[] = [
  { say: "First build. The records table is empty, so all 50 chunks are “add”. Their texts are already in the embedding cache: 50 vectors reused, 0 embedded.",
    tiles: (i) => (i === 50 ? "hidden" : "added"), row: 0 },
  { say: "Three edits on disk: chunk 0 is gone, chunk 1 gets “ (amended)” at the end, and chunk 50 is new.",
    tiles: (i) => (i === 0 ? "deleted" : i === 1 ? "edited" : i === 50 ? "new" : "plain"), row: -1 },
  { say: "Plan: hash every text and compare with the records. Unknown id → add. Same id, new hash → update. Missing id → delete. The rest are unchanged.",
    tiles: (i) => (i === 0 ? "deleted" : i === 1 ? "edited" : i === 50 ? "new" : "plain"), row: 1 },
  { say: "Write only the plan. Chunk 1 is new text: 1 embedding. Chunk 50's text was already cached: its vector is reused. Chunk 0 is deleted. 48 chunks are not touched.",
    tiles: (i) => (i === 0 ? "gone" : i === 1 ? "embedded" : i === 50 ? "reused" : "plain"), row: 1 },
  { say: "Run it again: every hash matches its record. 0 writes, 0 embeddings. That is what makes re-indexing safe to run often.",
    tiles: (i) => (i === 0 ? "gone" : "plain"), row: 2 },
];
const TILE: Record<Tile, string> = {
  plain: "bg-white text-stone-500 ring-black/10",
  added: "bg-emerald-50 text-emerald-600 ring-emerald-300",
  deleted: "bg-rose-50 text-rose-500 ring-rose-300 line-through",
  edited: "bg-amber-50 text-amber-600 ring-amber-300",
  new: "bg-sky-50 text-sky-600 ring-sky-300",
  embedded: "bg-violet-100 text-violet-700 ring-violet-400",
  reused: "bg-lime-50 text-lime-700 ring-lime-400",
  gone: "scale-50 opacity-0",
  hidden: "scale-50 opacity-0",
};
const SYNC_ROWS = [
  { run: "first build", add: 50, update: 0, unchanged: 0, del: 0, embedded: 0, reused: 50 },
  { run: "after edits", add: 1, update: 1, unchanged: 48, del: 1, embedded: 1, reused: 1 },
  { run: "again", add: 0, update: 0, unchanged: 50, del: 0, embedded: 0, reused: 0 },
];

export function SyncLab() {
  const [ref, seen] = useInView<HTMLDivElement>();
  const p = usePlayer(SYNC_STEPS.length, 2600, seen);
  const st = SYNC_STEPS[p.step];
  return (
    <LabCard title="Re-index only what changed" kind="sketch"
      caption="A record manager keeps chunk id → text hash for everything in the index. The counts are the real run of notebook 10 on a scratch copy of 50 chunks; the motion is a sketch."
      actions={<StepControls step={p.step} count={SYNC_STEPS.length} onStep={p.jump} playing={p.playing} onPlay={p.toggle} />}>
      <div ref={ref}>
        <div className="grid grid-cols-[repeat(17,minmax(0,1fr))] gap-1 rounded-2xl card p-3 ring-1 ring-stone-200">
          {Array.from({ length: 51 }, (_, i) => {
            const t = st.tiles(i);
            return (
              <div key={i} title={`chunk ${i}`}
                className={`flex aspect-square items-center justify-center rounded-md font-mono text-2xs ring-1 transition-all duration-500 ${TILE[t]}`}
                style={{ transitionDelay: `${(i % 17) * 12}ms` }}>
                {t === "embedded" ? "✦" : t === "reused" || (t === "added") ? "⚡" : i}
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-2xs text-stone-500">
          <span><b className="text-lime-700">⚡</b> vector reused from the cache</span>
          <span><b className="text-violet-700">✦</b> sent to the embedding model</span>
          <span className="text-amber-600">■ edited</span><span className="text-sky-600">■ new</span><span className="text-rose-500">■ deleted</span>
        </div>
        <p key={p.step} className="mt-3 rounded-2xl card p-3 text-small text-stone-700 ring-1 ring-stone-200 animate-fade-up">{st.say}</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-stone-500">{["run", "add", "update", "unchanged", "delete", "embedded", "reused vectors"].map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {SYNC_ROWS.map((r, i) => (
                <tr key={r.run} className={`font-mono transition-colors duration-500 ${i === st.row ? "bg-lime-100/70 text-stone-900" : i < st.row || (st.row < 0 && i === 0) ? "text-stone-600" : "text-stone-300"}`}>
                  <td className="rounded-l-lg px-2 py-1 font-sans">{r.run}</td>
                  <td className="px-2">{r.add}</td><td className="px-2">{r.update}</td><td className="px-2">{r.unchanged}</td><td className="px-2">{r.del}</td>
                  <td className="px-2 font-semibold">{r.embedded}</td><td className="rounded-r-lg px-2">{r.reused}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ retrieval cache: what belongs in the key */
const G12 = "What total income did I report in my ITR for AY 2025-26?";
const PEOPLE = {
  asha: { name: "Asha", role: "taxpayer", pan: "DCVPP1790M", color: "#0a84ff" },
  ravi: { name: "Ravi", role: "taxpayer", pan: "EURFP1354A", color: "#ff9f0a" },
};
type Mode = "question" | "scoped";

function KeyChips({ who, mode, hash }: { who: keyof typeof PEOPLE; mode: Mode; hash: string }) {
  const p = PEOPLE[who];
  return (
    <div className="flex flex-wrap items-center gap-1 text-2xs">
      <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-stone-600">question</span>
      <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-stone-600">k=6 · pool=20</span>
      <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-stone-600">index bf0ad120</span>
      {mode === "scoped" && <span className="rounded-md px-1.5 py-0.5 font-semibold text-white animate-pop" style={{ background: p.color }}>{p.role} · {p.pan}</span>}
      <span className="ml-1 font-mono text-stone-500">→ {hash.slice(0, 12) || "…"}</span>
    </div>
  );
}

export function CacheKeyLab() {
  const [mode, setMode] = useState<Mode>("question");
  const [ref, seen] = useInView<HTMLDivElement>();
  const p = usePlayer(4, 2400, seen);
  useEffect(() => { p.reset(); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const keyText = (who: keyof typeof PEOPLE) =>
    JSON.stringify(["retrieval", G12, mode === "scoped" ? `${PEOPLE[who].role}:${PEOPLE[who].pan}` : null, { k: 6, pool: 20 }, "bf0ad120a2310e57"]);
  const kA = useSha(keyText("asha")), kR = useSha(keyText("ravi"));
  const hit = mode === "question";
  const tiles = (owner: "asha" | "ravi" | null) => Array.from({ length: 6 }, (_, i) => (i < 3 && owner ? owner : "public"));
  const shown = p.step >= 3 ? (hit ? tiles("asha") : tiles("ravi")) : p.step >= 1 ? tiles("asha") : [];
  const say = [
    `Asha (taxpayer ${PEOPLE.asha.pan}) asks G12. The key is built and looked up: miss.`,
    "Her search runs with her access: 6 chunks, 3 of them from her own return. They are stored under the key.",
    "Ravi, another taxpayer, asks the same words. His key is built the same way…",
    hit ? "…and it is the same key. Cache HIT: Ravi is served Asha's 3 private chunks. That is a data leak, and it is fast." :
      "…but his access scope is part of it, so it is a different key. Miss: his own search runs, and he sees 0 chunks he may not see.",
  ][p.step];
  return (
    <LabCard title="The cache key decides who gets what" kind="sketch"
      caption={<>A retrieval cache is only safe if its key holds everything the result depends on, <b>including who is asking</b>. The real leak test in notebook 10: with the key = question, Ravi and Meera were served 3 of Asha's chunks (G12) and Asha and Ravi 6 CA-only chunks (G11); with the access scope in the key, 0.</>}
      actions={<Segmented value={mode} onChange={setMode} options={[{ value: "question", label: "key = question" }, { value: "scoped", label: "key + access scope" }]} />}>
      <div ref={ref}>
        <div className="mb-3 flex items-center gap-3">
          <div className="rounded-2xl rounded-br-md bg-accent px-3 py-1.5 text-small text-white shadow-sm">{G12}</div>
          <div className="ml-auto"><StepControls step={p.step} count={4} onStep={p.jump} playing={p.playing} onPlay={p.toggle} /></div>
        </div>
        <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr]">
          <div className="space-y-2">
            {(["asha", "ravi"] as const).map((who, wi) => {
              const active = wi === 0 ? p.step <= 1 : p.step >= 2;
              return (
                <div key={who} className={`rounded-2xl card p-3 ring-1 transition-all duration-500 ${active ? "ring-2" : "opacity-50 ring-stone-200"}`}
                  style={active ? { boxShadow: `0 0 0 2px ${PEOPLE[who].color}33`, borderColor: PEOPLE[who].color } : undefined}>
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="flex size-6 items-center justify-center rounded-full text-2xs font-bold text-white" style={{ background: PEOPLE[who].color }}>{PEOPLE[who].name[0]}</span>
                    <span className="text-small font-semibold text-stone-800">{PEOPLE[who].name}</span>
                    <span className="font-mono text-2xs text-stone-500">{PEOPLE[who].pan}</span>
                  </div>
                  {(wi === 0 || p.step >= 2) && <KeyChips who={who} mode={mode} hash={who === "asha" ? kA : kR} />}
                </div>
              );
            })}
          </div>
          <div className="flex flex-col items-center justify-center gap-1 px-2">
            <div className={`rounded-xl px-3 py-1.5 text-center text-2xs font-bold tracking-wide ring-1 transition-all duration-500 ${p.step === 3 ? (hit ? "bg-rose-500 text-white ring-rose-500 animate-pop" : "bg-stone-100 text-stone-600 ring-black/10 animate-pop") : p.step === 0 ? "bg-stone-100 text-stone-600 ring-black/10" : "card text-stone-500 ring-stone-200"}`}>
              {p.step === 3 ? (hit ? "⚡ HIT · LEAK" : "MISS") : p.step === 0 ? "MISS" : "cache"}
            </div>
            <div className="text-2xs text-stone-500">{p.step >= 2 && kA && kR ? (kA === kR ? "same key" : "different keys") : ""}</div>
          </div>
          <div className="rounded-2xl card p-3 ring-1 ring-stone-200">
            <div className="mb-2 text-2xs font-semibold uppercase tracking-wide text-stone-500">{p.step >= 3 ? "What Ravi receives" : "Search result"}</div>
            <div className="grid grid-cols-3 gap-1.5">
              {shown.map((o, i) => (
                <div key={`${p.step}-${mode}-${i}`} className={`rounded-lg px-2 py-2 text-center text-2xs ring-1 animate-pop ${o === "asha" ? (p.step >= 3 ? "bg-rose-50 text-rose-600 ring-rose-300" : "bg-sky-50 text-sky-700 ring-sky-200") : o === "ravi" ? "bg-amber-50 text-amber-700 ring-amber-200" : "bg-white text-stone-500 ring-black/10"}`}
                  style={{ animationDelay: `${i * 70}ms` }}>
                  {o === "public" ? "public" : o === "asha" ? "Asha's ITR" : "his own"}
                </div>
              ))}
              {!shown.length && <div className="col-span-3 py-4 text-center text-2xs text-stone-500">nothing yet</div>}
            </div>
          </div>
        </div>
        <p key={`${mode}-${p.step}`} className={`mt-3 rounded-2xl p-3 text-small ring-1 animate-fade-up ${p.step === 3 && hit ? "bg-rose-50 text-rose-800 ring-rose-200" : "card text-stone-700 ring-stone-200"}`}>{say}</p>
        <p className="mt-2 text-2xs text-stone-500">The key hashes are real sha256 values of the key parts, computed in your browser. Which of Ravi's chunks a real search returns is not shown here; the lesson is the key.</p>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ semantic cache: similar is not the same */
type Sem = { cosine: number; terms_a: string[]; terms_b: string[]; mismatch: string[]; guard_ok: boolean; exact: boolean };
const PAIRS: { kind: "rewording" | "different"; a: string; b: string }[] = [
  { kind: "rewording", a: "What is the maximum deduction under section 80C?", b: "what's the maximum deduction under section 80C" },
  { kind: "rewording", a: "What is the maximum deduction under section 80C?", b: "How much can I claim at most under section 80C?" },
  { kind: "rewording", a: "What are the new regime slab rates for AY 2026-27?", b: "Tell me the income tax slabs under the new tax regime for AY 2026-27" },
  { kind: "rewording", a: "What is the standard deduction for salaried employees?", b: "How much standard deduction do salaried people get?" },
  { kind: "different", a: "What is the maximum deduction under section 80C?", b: "What is the maximum deduction under section 80D?" },
  { kind: "different", a: "What are the new regime slab rates for AY 2026-27?", b: "What are the new regime slab rates for AY 2025-26?" },
  { kind: "different", a: "What are the slab rates under the new tax regime?", b: "What are the slab rates under the old tax regime?" },
  { kind: "different", a: "What is the due date for filing ITR for individuals?", b: "What is the due date for filing ITR for companies?" },
];
const LO = 0.8;
const pos = (v: number) => `${Math.max(0, Math.min(1, (v - LO) / (1 - LO))) * 100}%`;

export function SemanticLab() {
  const [a, setA] = useState(PAIRS[4].a);
  const [b, setB] = useState(PAIRS[4].b);
  const [asked, setAsked] = useState({ a: PAIRS[4].a, b: PAIRS[4].b });
  const [threshold, setThreshold] = useState(0.95);
  const url = useMemo(() => `/api/lab/semantic?a=${encodeURIComponent(asked.a)}&b=${encodeURIComponent(asked.b)}`, [asked]);
  const { data, error, loading } = useLab<Sem>(url);
  const kind = PAIRS.find((x) => x.a === asked.a && x.b === asked.b)?.kind;
  const choose = (i: number) => { setA(PAIRS[i].a); setB(PAIRS[i].b); setAsked({ a: PAIRS[i].a, b: PAIRS[i].b }); };
  const above = !!data && data.cosine >= threshold;
  const reuse = !!data && (data.exact || (above && data.guard_ok));
  const verdict = !data ? null
    : data.exact ? { tone: "ok", text: "Exact cache hit: the same text gives the same hash. Always safe." }
    : !above ? { tone: "miss", text: `Ask the LLM: similarity ${data.cosine.toFixed(3)} is below the threshold ${threshold.toFixed(2)}.` }
    : !data.guard_ok ? { tone: "saved", text: `Ask the LLM. Similar enough (${data.cosine.toFixed(3)}), but the terms that change the answer differ: ${data.mismatch.join(" ≠ ")}. The guard prevented a wrong answer.` }
    : kind === "different" ? { tone: "bad", text: `✗ WRONG ANSWER: the stored answer for a different question would be served (${data.cosine.toFixed(3)} ≥ ${threshold.toFixed(2)}, and no guard term differs).` }
    : { tone: "ok", text: `✓ Reuse the stored answer: ${data.cosine.toFixed(3)} ≥ ${threshold.toFixed(2)} and the guard terms match. 0 LLM calls.` };
  const TONE: Record<string, string> = {
    ok: "bg-emerald-50 text-emerald-800 ring-emerald-200", miss: "bg-stone-50 text-stone-700 ring-black/10",
    saved: "bg-amber-50 text-amber-900 ring-amber-200", bad: "bg-rose-50 text-rose-800 ring-rose-300",
  };
  const terms = (list: string[]) => list.length
    ? list.map((t) => <span key={t} className={`rounded-md px-1.5 py-0.5 font-mono text-2xs ${data?.mismatch.includes(t) ? "bg-rose-100 text-rose-700" : "bg-stone-100 text-stone-600"}`}>{t}</span>)
    : <span className="text-2xs text-stone-500">none</span>;
  return (
    <LabCard title="Similar is not the same" kind="live"
      caption="A semantic cache reuses an answer when a new question is close enough to a stored one. Our embedding model scores 80C vs 80D at 0.962, higher than real rewordings (0.87–0.93). Try the pairs from notebook 10, or type your own: the similarity is computed now with the local model."
      actions={<span className="text-2xs text-stone-500">0 Gemini calls</span>}>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {PAIRS.map((x, i) => (
          <PillButton key={i} onClick={() => choose(i)} active={asked.a === x.a && asked.b === x.b}
            title={`${x.a} → ${x.b}`}>{x.kind === "rewording" ? "≈ " : "≠ "}{x.b.length > 34 ? `${x.b.slice(0, 32)}…` : x.b}</PillButton>
        ))}
      </div>
      <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
        {([["Stored question", a, setA], ["New question", b, setB]] as const).map(([label, v, set]) => (
          <label key={label} className="block">
            <span className="mb-1 block text-2xs font-semibold uppercase tracking-wide text-stone-500">{label}</span>
            <input value={v} onChange={(e) => set(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setAsked({ a, b }); }}
              className="w-full rounded-xl bg-white px-3 py-2 text-small text-stone-800 ring-1 ring-black/10 focus:outline-none focus:ring-accent" />
          </label>
        ))}
        <div className="flex items-end"><button type="button" className="btn-primary rounded-xl px-4 py-2 text-xs" onClick={() => setAsked({ a, b })}>Compare</button></div>
      </div>
      <div className="mt-4">
        <LabState loading={loading && !data} error={error} />
        {data && (
          <>
            <div className="mb-1 flex items-center justify-between text-2xs text-stone-500">
              <span>cosine similarity (0.80 → 1.00)</span>
              <label className="flex items-center gap-2">threshold
                <input type="range" min={0.8} max={1} step={0.005} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="w-32 accent-accent" />
                <span className="w-10 font-mono text-stone-700">{threshold.toFixed(3)}</span>
              </label>
            </div>
            <div className="relative h-8 rounded-full bg-stone-100 ring-1 ring-stone-200">
              <div className={`absolute inset-y-1 left-1 rounded-full transition-all duration-700 ease-[cubic-bezier(.22,1,.36,1)] ${reuse ? "bg-emerald-400" : above ? "bg-amber-400" : "bg-stone-300"}`}
                style={{ width: `calc(${pos(data.cosine)} - 8px)` }} />
              <div className="absolute inset-y-0 w-0.5 bg-stone-800 transition-all" style={{ left: pos(threshold) }} title="threshold" />
              <span className="absolute inset-y-0 right-3 flex items-center font-mono text-xs font-semibold text-stone-800">{data.cosine.toFixed(3)}</span>
            </div>
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              <div className="flex flex-wrap items-center gap-1 text-2xs text-stone-500">guard terms, stored: {terms(data.terms_a)}</div>
              <div className="flex flex-wrap items-center gap-1 text-2xs text-stone-500">guard terms, new: {terms(data.terms_b)}</div>
            </div>
            {verdict && <p key={`${url}-${verdict.tone}`} className={`mt-3 rounded-2xl p-3 text-small ring-1 animate-fade-up ${TONE[verdict.tone]}`}>{verdict.text}</p>}
            <p className="mt-2 text-2xs text-stone-500">Guard terms are tokens with a digit (80c, 2026, 44ada) plus old / new / not / senior / huf / nri / resident. The app's semantic cache uses 0.95 + the guard; “individuals vs companies” (0.943) passes the guard and is only stopped by the threshold.</p>
          </>
        )}
      </div>
    </LabCard>
  );
}
