import { requirePageActor } from "@/server/auth/actor";
import { CircleHelp, Radio } from "lucide-react";
import { roleLabels } from "@/features/organization/roles";

export const metadata = { title: "Workspace" };

export default async function Page() {
  const actor = await requirePageActor();
  return <div className="workspace-content">
    <header className="page-heading">
      <div><h1>Workspace</h1><p className="page-intro">Welcome, {actor.name.split(" ")[0]}.</p></div>
      <span className="status-pill"><Radio size={14} aria-hidden="true" /> {roleLabels[actor.role]}</span>
    </header>
    <section className="guided-panel welcome-panel">
      <CircleHelp size={22} aria-hidden="true" /><h2>Your workspace is ready</h2>
      <p>{actor.department ? `You’re signed in with ${actor.department}.` : "Your account is verified and your membership is active."}</p>
    </section>
  </div>;
}
