import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatTurn, Golden, Persona, Session } from "../types";
import { GoldenPicker } from "./GoldenPicker";
import { Icon } from "./Icon";
import { Message } from "./Message";
import { Select } from "./Select";
import { personaOptions } from "./SessionSidebar";

const EXAMPLES = [
  { text: "What is the standard deduction for a salaried employee under the new tax regime?", hint: "G10: stale FAQ vs the 2025 Act", icon: "calendar" },
  { text: "What total income did I report in my ITR for AY 2025-26?", hint: "G12: only asha owns this return", icon: "lock" },
  { text: "How much tax do I need to pay? I have 3.5 lakh of deductions.", hint: "Agentic preset: pauses to ask your salary", icon: "calculator" },
  { text: "Who won the last cricket world cup?", hint: "Agentic preset: refused by the router", icon: "ban" },
];

export function ChatPanel({ session, turns, golden, personas, busy, onSend, onReply, onPersona }: {
  session: Session;
  turns: ChatTurn[];
  golden: Golden[];
  personas: Persona[];
  busy: boolean;
  onSend: (text: string) => void;
  onReply: (text: string) => void;
  onPersona: (persona: string) => void;
}) {
  const [text, setText] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const composer = useRef<HTMLFormElement>(null);
  const [composerH, setComposerH] = useState(110);
  useEffect(() => {                               // the composer floats over the list: keep the last message above it
    const el = composer.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setComposerH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {                         // grow with the text, up to ~8 lines, then scroll
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    el.style.overflowY = el.scrollHeight > 200 ? "auto" : "hidden";
  }, [text]);
  const last = turns[turns.length - 1];
  const waiting = last?.status === "interrupted";
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns.length, last?.answer.length, last?.steps.length]);

  const send = (value: string) => {
    if (!value.trim() || busy) return;
    if (waiting) onReply(value.trim()); else onSend(value.trim());
    setText("");
  };
  const persona = personas.find((p) => p.id === session.persona);

  return (
    <section className="glass relative flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl">
      <header className="flex items-center gap-3 border-b border-stone-900/[0.06] px-5 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold tracking-tight text-stone-900">{session.title}</h2>
          {persona && <div className="truncate text-2xs text-stone-500">{persona.about}</div>}
        </div>
        <div className="w-52 shrink-0">
          <Select size="sm" value={session.persona} onChange={onPersona} disabled={busy} menuWidth={280} options={personaOptions(personas)}
            />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-5 pt-5" style={{ paddingBottom: composerH + 16 }}>
        <div className="mx-auto max-w-3xl space-y-7">
          {turns.length === 0 && (
            <div className="pt-6 animate-fade-up">
              <h3 className="mb-1 text-xl font-semibold tracking-tight text-stone-900">Ask about Indian income tax</h3>
              <p className="mb-5 max-w-xl text-sm text-stone-500">
                The answer streams in. Open the <b className="text-stone-700">Worked for…</b> line above it to see the sources and every step: the query embedding,
                BM25 and dense scores, fusion, access filtering, reranking, the context sent and the LLM calls.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {EXAMPLES.map((e) => (
                  <button key={e.text} type="button" onClick={() => send(e.text)}
                    className="flex gap-3 rounded-lg btn-secondary p-3 text-left ring-1 ring-stone-200 transition hover:bg-white hover:ring-stone-300">
                    <Icon name={e.icon} className="mt-0.5 size-4 text-stone-500" />
                    <div>
                    <div className="text-small leading-snug text-stone-800">{e.text}</div>
                    <div className="mt-1 text-2xs text-stone-500">{e.hint}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map((t) => <Message key={t.key} turn={t} onReply={onReply} />)}
          <div ref={bottom} />
        </div>
      </div>

      {/* floating composer */}
      <form ref={composer} className="pointer-events-none absolute inset-x-0 bottom-0 px-5 pt-6 pb-4"
        onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <div className={`pointer-events-auto relative mx-auto flex max-w-3xl items-end gap-2 rounded-2xl bg-white/80 p-1.5 shadow-[inset_0_1px_0_white,0_8px_28px_-10px_rgb(15_23_42/0.3)] ring-1 backdrop-blur-xl transition ${waiting ? "ring-amber-300" : "ring-stone-300 focus-within:ring-2 focus-within:ring-accent/50"}`}>
          <GoldenPicker golden={golden} onPick={(q) => { setText(q); textarea.current?.focus(); }} />
          <textarea ref={textarea} value={text} onChange={(e) => setText(e.target.value)} rows={1}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }}
            placeholder={waiting ? `Reply: ${last.ask}` : "Ask a question…"}
            className="min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-relaxed outline-none transition-[height] duration-150 placeholder:text-stone-500" />
          <button disabled={busy || !text.trim()} aria-label={waiting ? "Resume" : "Send"}
            className="btn-primary flex size-9 shrink-0 items-center justify-center rounded-lg disabled:opacity-35">
            <Icon name={waiting ? "undo" : "send"} className="size-4" strokeWidth={2} />
          </button>
        </div>
      </form>
    </section>
  );
}
