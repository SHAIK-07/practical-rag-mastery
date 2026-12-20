import { createContext, useContext, useMemo, type ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Mermaid } from "./diagram/LiveDiagram";

export { Mermaid };

type Components = NonNullable<ComponentProps<typeof ReactMarkdown>["components"]>;

/* The renderers below are defined once, at module level. If they were created inside Markdown, every re-render
   (e.g. each scroll event updating a progress bar) would give React new component types, and it would unmount and
   redraw every diagram: the "shaking". The text and link handler reach them through context instead. */
const MdContext = createContext<{ text: string; onGuide?: (name: string) => void }>({ text: "" });

function DiagramBlock({ code }: { code: string }) {
  const { text, onGuide } = useContext(MdContext);
  return <Mermaid code={code} context={text} onGuide={onGuide} />;
}

function Link({ href, children }: { href?: string; children?: React.ReactNode }) {
  const { onGuide } = useContext(MdContext);
  const guide = href?.match(/^(?:\.\/)?([\w-]+)\.md(#.*)?$/)?.[1];
  if (guide && onGuide) return <a href="#" onClick={(e) => { e.preventDefault(); onGuide(guide); }}>{children}</a>;
  if (href?.startsWith("../../notebooks/"))
    return <span title={`open ${href.replace("../../", "")} in Jupyter`} className="font-medium text-stone-700">{children}</span>;
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
}

const BASE: Components = {
  code: ({ className, children, node: _node, ...rest }) => {
    const lang = /language-(\w+)/.exec(className ?? "")?.[1];
    if (lang === "mermaid") return <DiagramBlock code={String(children).trim()} />;
    return <code className={className} {...rest}>{children}</code>;
  },
  pre: ({ children, node }) => {
    const first = node?.children?.[0];
    const isMermaid = first && "properties" in first && String(first.properties?.className ?? "").includes("language-mermaid");
    return isMermaid ? <>{children}</> : <pre>{children}</pre>;
  },
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
};

const PLUGINS = [remarkGfm];

/** Markdown with live diagrams. `onGuide` turns links to other study guides (NN_name.md) into in-app navigation.
 *  Pass `components` as a stable (module-level or memoised) object. */
export function Markdown({ text, components, onGuide }: { text: string; components?: Components; onGuide?: (name: string) => void }) {
  const merged = useMemo(() => (components ? { ...BASE, ...components } : BASE), [components]);
  const ctx = useMemo(() => ({ text, onGuide }), [text, onGuide]);
  return (
    <MdContext.Provider value={ctx}>
      <ReactMarkdown remarkPlugins={PLUGINS} components={merged}>{text}</ReactMarkdown>
    </MdContext.Provider>
  );
}
