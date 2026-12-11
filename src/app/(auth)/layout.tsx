import { Fingerprint } from "lucide-react";
import Link from "next/link";
import { Brand } from "@/components/patterns/asset-label";
import { ThemePicker } from "@/components/ui/theme";

export default function AccessLayout({ children }: { children: React.ReactNode }) {
  return <div className="access-layout">
    <div className="access-main">
      <header className="access-header"><Link href="/login" aria-label="AssetFlow home"><Brand /></Link><ThemePicker /></header>
      <main id="main" tabIndex={-1} className="access-form-wrap">{children}</main>
      <footer className="access-footer"><Fingerprint size={15} aria-hidden="true" /> Workspace access requires a verified account.</footer>
    </div>
    <aside className="access-visual" aria-label="About AssetFlow">
      <div className="visual-content">
        <p className="visual-kicker"><span aria-hidden="true" /> Asset custody</p>
        <h2>Know where every asset stands.</h2>
        <p className="visual-intro">Follow a piece of equipment from registration through its last handoff.</p>
      </div>
    </aside>
  </div>;
}
