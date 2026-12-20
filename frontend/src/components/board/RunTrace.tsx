import type { Step } from "../../types";
import { Drawer } from "../Drawer";
import { StepCard } from "../TraceTimeline";

/** A saved run's trace, step by step: an old run can be inspected without running it again. */
export function RunTrace({ title, steps, onClose }: { title: string; steps: Step[]; onClose: () => void }) {
  const maxMs = Math.max(1, ...steps.map((s) => s.ms || 0));
  return (
    <Drawer title={title} onClose={onClose}>
      {steps.length ? (
        <ol className="space-y-1">{steps.map((s, i) => <StepCard key={i} step={s} maxMs={maxMs} />)}</ol>
      ) : <div className="text-sm text-stone-500">This run has no trace.</div>}
    </Drawer>
  );
}
