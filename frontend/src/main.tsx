import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import App from "./App";
import "./index.css";

// Glass cards (`card` in index.css) carry a soft light at --mx/--my: follow the pointer over the card under it, and put
// the light back on the card's top edge when the pointer leaves. One passive listener for the whole app.
let lit: HTMLElement | null = null;
document.addEventListener("pointermove", (e) => {
  const card = (e.target as Element | null)?.closest?.<HTMLElement>(".card") ?? null;
  if (card !== lit) {
    lit?.style.removeProperty("--mx");
    lit?.style.removeProperty("--my");
    lit = card;
  }
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty("--mx", `${e.clientX - r.left}px`);
  card.style.setProperty("--my", `${e.clientY - r.top}px`);
}, { passive: true });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
