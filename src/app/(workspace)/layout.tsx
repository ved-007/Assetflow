import Link from "next/link";
import { Bell } from "lucide-react";
import { unreadCount } from "@/features/workspace/queries";
import { headers } from "next/headers";
import { safeDestination } from "@/server/http";
import { requirePageActor } from "@/server/auth/actor";
import { Brand } from "@/components/patterns/asset-label";
import { WorkspaceControls, WorkspaceDrawer } from "@/features/workspace/workspace-controls";
import { GlobalSearch, WorkspaceNavigation } from "@/features/workspace/workspace-navigation";
import { ThemePicker } from "@/components/ui/theme";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePageActor(safeDestination((await headers()).get("x-assetflow-destination")));
  const unread = await unreadCount(actor);
  return <div className="workspace-layout">
    <aside className="sidebar"><Link className="sidebar-brand" href="/workspace"><Brand /></Link><WorkspaceNavigation role={actor.role} /></aside>
    <div className="workspace-body">
      <header className="workspace-bar">
        <WorkspaceDrawer><WorkspaceNavigation role={actor.role} /></WorkspaceDrawer>
        <div className="workspace-name">{actor.workspaceName}</div>
        <GlobalSearch />
        <ThemePicker />
        <Link href="/inbox" className="icon-control inbox-trigger" aria-label={`Inbox, ${unread} unread`}><Bell size={18} />{unread > 0 && <span>{Math.min(unread, 99)}</span>}</Link>
        <WorkspaceControls actor={{ name: actor.name, role: actor.role }} />
      </header>
      <main id="main" tabIndex={-1} className="workspace-main">{children}</main>
    </div>
  </div>;
}
