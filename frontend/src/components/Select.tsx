import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type Option = { value: string; label: string; description?: string; icon?: ReactNode; disabled?: boolean };

/** Glass dropdown that replaces the native <select>. The menu is portalled, so scrolling panels never clip it. */
export function Select({ value, options, onChange, placeholder = "Choose…", disabled, size = "md", className = "", menuWidth }: {
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  className?: string;
  menuWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean }>({ left: 0, top: 0, width: 0, up: false });
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);

  const place = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.max(r.width, menuWidth ?? 0);
    const below = window.innerHeight - r.bottom;
    const up = below < 280 && r.top > below;
    const left = Math.min(r.left, window.innerWidth - width - 8);
    setPos({ left, top: up ? window.innerHeight - r.top + 6 : r.bottom + 6, width, up });   // `top` holds the bottom offset when up
  };

  useLayoutEffect(() => { if (open) place(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    const close = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    const reposition = () => place();
    window.addEventListener("mousedown", close);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { menu.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active, open]);

  const choose = (o: Option) => { if (o.disabled) return; onChange(o.value); setOpen(false); button.current?.focus(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === "Escape") { setOpen(false); e.preventDefault(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (options[active]) choose(options[active]); }
  };

  const pad = size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-2 text-sm";
  return (
    <>
      <button ref={button} type="button" disabled={disabled} onClick={() => setOpen(!open)} onKeyDown={onKey}
        aria-haspopup="listbox" aria-expanded={open}
        className={`flex w-full items-center gap-2 rounded-lg btn-secondary text-left ring-1 transition outline-none disabled:opacity-50 ${open ? "ring-2 ring-accent/50" : "ring-stone-300 hover:bg-white focus-visible:ring-2 focus-visible:ring-accent/45"} ${pad} ${className}`}>
        {current?.icon}
        <span className={`min-w-0 flex-1 truncate font-medium ${current ? "text-stone-800" : "text-stone-500"}`}>{current?.label ?? placeholder}</span>
        <svg viewBox="0 0 12 12" className={`size-3 shrink-0 text-stone-500 transition-transform duration-300 ${open ? "rotate-180" : ""}`}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && createPortal(
        <div ref={menu} role="listbox" onKeyDown={onKey}
          style={{ left: pos.left, width: pos.width, ...(pos.up ? { bottom: pos.top } : { top: pos.top }) }}
          className={`glass-strong fixed z-[70] max-h-80 overflow-y-auto rounded-lg p-1 animate-pop ${pos.up ? "origin-bottom" : "origin-top"}`}>
          {options.map((o, i) => {
            const selected = o.value === value;
            return (
              <button key={o.value} type="button" role="option" aria-selected={selected} data-index={i} disabled={o.disabled}
                onMouseEnter={() => setActive(i)} onClick={() => choose(o)}
                className={`flex w-full items-start gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors duration-100 disabled:opacity-40 ${i === active ? "bg-stone-100 text-stone-900" : "text-stone-800"}`}>
                {o.icon && <span className="mt-px shrink-0">{o.icon}</span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-small font-medium">{o.label}</span>
                  {o.description && <span className="block text-2xs leading-snug text-stone-500">{o.description}</span>}
                </span>
                <span className={`mt-0.5 w-3 shrink-0 text-xs ${selected ? "" : "opacity-0"}`}>✓</span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
