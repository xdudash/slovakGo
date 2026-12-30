import { Component, type ErrorInfo, type ReactNode } from "react";
import { misc } from "../locales/misc";
import { apiClient } from "../services/apiClient";

interface Props { children: ReactNode; }
interface State { error: Error | null; }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const msg = error.message || "";
    if (msg.includes("Failed to fetch dynamically imported module") || msg.includes("Importing a module script failed")) {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.getRegistrations().then((regs) => {
          for (const reg of regs) reg.unregister();
          window.location.reload();
        }).catch(() => window.location.reload());
      } else {
        window.location.reload();
      }
      return; // Do not report chunk errors to server
    }

    console.error("[ErrorBoundary]", error, info.componentStack);
    apiClient.reportError({
      message: error.message,
      stack: `${error.stack ?? ""}\n\nComponent:\n${info.componentStack ?? ""}`,
      url: window.location.href,
    }).catch(() => undefined);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="error-boundary">
          <div className="error-boundary-card">
            <div className="error-boundary-icon">⚠</div>
            <h2>{misc().broken}</h2>
            <p className="error-boundary-msg">{this.state.error.message}</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              {misc().reload}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => this.setState({ error: null })}
            >
              {misc().tryAgain}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
