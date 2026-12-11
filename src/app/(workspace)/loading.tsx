export default function Loading() {
  return <div aria-busy="true" aria-label="Loading workspace">
    <div className="skeleton skeleton-title" /><div className="skeleton skeleton-panel" />
  </div>;
}
