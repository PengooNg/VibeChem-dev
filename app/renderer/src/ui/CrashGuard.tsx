// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/CrashGuard.tsx — keeps a fault in one part of the window there: without it React
// takes the whole page away, and the user looks at an empty window. A new `resetKey` (another block,
// another tab) tries again.
import { Component, type ErrorInfo, type ReactNode } from "react";

interface CrashGuardProps {
  /** Shown in place of the part that failed. */
  message: string;
  resetKey: string;
  children: ReactNode;
}

export class CrashGuard extends Component<CrashGuardProps, { failedAt: string | null }> {
  override state = { failedAt: null as string | null };

  static getDerivedStateFromProps(
    props: CrashGuardProps,
    state: { failedAt: string | null },
  ): { failedAt: null } | null {
    return state.failedAt === null || state.failedAt === "" || state.failedAt === props.resetKey
      ? null
      : { failedAt: null };
  }

  static getDerivedStateFromError(): { failedAt: string } {
    return { failedAt: "" }; // `componentDidCatch` knows the key
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("[ui] a part of the window failed", error, info.componentStack);
    this.setState({ failedAt: this.props.resetKey });
  }

  override render(): ReactNode {
    if (this.state.failedAt === null) return this.props.children;
    return (
      <p role="alert" className="text-state-error p-3 text-xs">
        {this.props.message}
      </p>
    );
  }
}
