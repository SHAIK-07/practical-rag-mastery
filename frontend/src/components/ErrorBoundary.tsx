// Catches a render error in one tab or one lab, so the rest of the app keeps working. Shows the error and a retry.
import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { label: string; children: ReactNode; compact?: boolean };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.label}]`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const retry = () => this.setState({ error: null });
    if (this.props.compact) {
      return (
        <div role="alert" className="rounded-xl bg-rose-50 p-5 text-sm text-rose-900 ring-1 ring-rose-200">
          <b>{this.props.label} stopped with an error.</b> The rest of the page still works.
          <div className="mt-1 font-mono text-xs break-words text-rose-700">{error.message}</div>
          <button type="button" onClick={retry} className="mt-3 rounded-full bg-white px-3 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100">
            Try again
          </button>
        </div>
      );
    }
    return (
      <div role="alert" className="glass flex min-h-0 flex-1 items-center justify-center rounded-2xl p-6">
        <div className="max-w-lg text-sm text-stone-700">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="mb-3 size-6 text-amber-600" aria-hidden><path d="M12 3 2 20h20zM12 10v4M12 17h.01" /></svg>
          <b className="text-stone-900">The {this.props.label} tab stopped with an error.</b> The other tabs still work.
          <pre className="mt-3 max-h-40 overflow-auto rounded-lg bg-stone-100 p-3 font-mono text-xs whitespace-pre-wrap break-words text-rose-700">{error.message}</pre>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={retry} className="btn-primary rounded-md px-4 py-1.5 text-xs font-semibold">Try again</button>
            <button type="button" onClick={() => location.reload()} className="rounded-md btn-secondary px-4 py-1.5 text-xs font-semibold text-stone-700 ring-1 ring-stone-300 hover:bg-white">
              Reload the page
            </button>
          </div>
          <p className="mt-3 text-xs text-stone-500">The full error is in the browser console (F12).</p>
        </div>
      </div>
    );
  }
}
