// A dark command block with a Copy button. Lines starting with "#" are comments: shown dimmed, never copied.
import { useState } from "react";

export function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(code.split("\n").filter((l) => !l.startsWith("#")).join("\n"))
    .then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1400); }).catch(() => {});
  return (
    <div className="group relative">
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-stone-900 px-3 py-2.5 pr-14 text-2xs leading-relaxed text-stone-100">{code.split("\n").map((l, i) => (
        <div key={i} className={l.startsWith("#") ? "text-stone-400" : ""}>{l}</div>
      ))}</pre>
      <button type="button" onClick={copy} className="absolute right-2 top-2 rounded-md bg-white/10 px-2 py-0.5 text-2xs font-medium text-stone-200 opacity-70 transition hover:bg-white/20 group-hover:opacity-100">
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
