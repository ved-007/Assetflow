import { Package } from "lucide-react";

export function AssetLabel({ tag }: { tag: string }) {
  return <span className="asset-label"><span className="label-stripes" aria-hidden="true" />{tag}</span>;
}

export function Brand() {
  return <span className="brand"><span className="brand-icon"><Package size={20} strokeWidth={1.7} aria-hidden="true" /></span>AssetFlow</span>;
}
