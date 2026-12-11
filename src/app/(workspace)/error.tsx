"use client";

export default function WorkspaceError({ reset }: { reset: () => void }) {
  return <section className="guided-panel welcome-panel" role="alert">
    <h1>We couldn’t load your workspace</h1><p>Try again to reconnect.</p>
    <button className="button secondary" type="button" onClick={reset}>Retry</button>
  </section>;
}
