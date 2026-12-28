import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangleIcon, RefreshIcon } from "./Icons";
import { errorMessage } from "../lib/format";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Keeps a render-time crash from blanking the whole WebView. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(errorMessage(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("NoteForge UI crashed:", error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div
        role="alert"
        className="paper-canvas flex min-h-dvh items-center justify-center px-4 py-10"
      >
        <div className="card w-full max-w-lg p-6 text-center sm:p-8">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-vermilion-500/[0.12] text-vermilion-600">
            <AlertTriangleIcon className="h-6 w-6" />
          </span>
          <h1 className="mt-4 font-display text-xl font-bold text-ink-900">
            界面遇到问题，已安全停下
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">
            渲染时发生了意外错误，本地数据库文件未受影响。可以重试渲染或重新载入应用。
          </p>
          <p className="mt-3 break-words rounded-xl bg-vermilion-500/[0.07] px-3 py-2 text-left font-mono text-meta leading-relaxed text-vermilion-600">
            {error.message || "未知错误"}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={this.handleReset} className="btn-secondary !px-4 !py-2 text-xs">
              重试渲染
            </button>
            <button type="button" onClick={this.handleReload} className="btn-primary !px-4 !py-2 text-xs">
              <RefreshIcon className="h-4 w-4" />
              重新载入
            </button>
          </div>
        </div>
      </div>
    );
  }
}
