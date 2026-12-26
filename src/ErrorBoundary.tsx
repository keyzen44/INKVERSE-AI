import { Component, type ReactNode } from 'react';

export default class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error('Inkverse interface error:', error.message); }
  render() { if (this.state.failed) return this.props.fallback ?? <div className="loading-screen"><img src="/assets/brand-emblem.png" alt="Inkverse AI"/><h1>Something interrupted your workspace.</h1><p>Your saved writing is still on the server. Reload to reconnect.</p><button className="button primary" onClick={() => window.location.reload()}>Reload Inkverse</button></div>; return this.props.children; }
}
