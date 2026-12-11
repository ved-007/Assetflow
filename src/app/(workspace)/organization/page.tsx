import { Building2, FolderTree, UsersRound } from "lucide-react";
import Link from "next/link";
import { z } from "zod";
import { DirectoryEditor } from "@/features/organization/directory-ui";
import { catalogOptions, directory, directoryHeads, isDirectory } from "@/features/organization/queries";
import { roleLabels } from "@/features/organization/roles";
import { requirePageActor } from "@/server/auth/actor";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";

export const metadata = { title: "Organization" };
const tabs = [
  { name: "Departments", id: "departments", icon: Building2 },
  { name: "Categories", id: "categories", icon: FolderTree },
  { name: "Employees", id: "members", icon: UsersRound },
] as const;
const cursorSchema = z.strictObject({ name: z.string().max(100), id: z.uuid() });

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; cursor?: string }> }) {
  const actor = await requirePageActor("/organization");
  const params = await searchParams;
  if (actor.role !== "admin") return <section className="guided-panel welcome-panel"><h1>Organization access is restricted</h1>
    <p>Ask an Admin to review the organization directory.</p><Link className="button secondary" href="/workspace">Back to workspace</Link></section>;
  const section = isDirectory(params.tab ?? "") ? params.tab as "departments" | "categories" | "members" : "departments";
  const search = typeof params.q === "string" ? params.q.slice(0, 120) : "";
  let cursor: z.infer<typeof cursorSchema> | undefined;
  try { cursor = decodeCursor(typeof params.cursor === "string" ? params.cursor : undefined, cursorSchema); }
  catch { return <section className="guided-panel welcome-panel" role="alert"><h1>This directory page expired</h1>
    <Link className="button secondary" href={`/organization?tab=${section}`}>Clear filters</Link></section>; }
  const [result, choices, heads] = await Promise.all([directory(actor, section, search, 25, cursor), catalogOptions(actor), directoryHeads(actor)]);
  return <div className="workspace-content">
    <header className="page-heading"><div><h1>Organization</h1><p className="page-intro">Manage departments, categories and workspace access.</p></div>
      <DirectoryEditor section={section} departments={choices.departments} heads={heads} /></header>
    <nav aria-label="Organization sections" className="view-tabs">
      {tabs.map(({ name, id, icon: Icon }) => <Link key={id} href={`/organization?tab=${id}`} aria-current={id === section ? "page" : undefined}><Icon size={16} aria-hidden="true" />{name}</Link>)}
    </nav>
    <form className="catalog-filter" action="/organization">
      <input type="hidden" name="tab" value={section} />
      <label>Search {section === "members" ? "employees" : section}<input name="q" type="search" defaultValue={search} placeholder={section === "members" ? "Name or email" : "Search by name"} /></label>
      <button type="submit" className="button secondary">Search</button>
      {search && <Link className="button secondary" href={`/organization?tab=${section}`}>Clear filters</Link>}
    </form>
    <div className="table-panel">
      <table className="data-table">
        <thead><tr><th scope="col">Name</th>
          {section === "departments" && <><th scope="col">Parent</th><th scope="col">Head</th></>}
          {section === "categories" && <th scope="col">Category fields</th>}
          {section === "members" && <><th scope="col">Department</th><th scope="col">Role</th></>}
          <th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>{result.rows.map((row) => <tr key={row.id}><th scope="row">{row.name}{row.email && <small>{row.email}</small>}</th>
          {section === "departments" && <><td>{row.parent ?? "—"}</td><td>{row.head ?? "Unassigned"}</td></>}
          {section === "categories" && <td>{row.definitions?.map(({ label }) => label).join(", ") || "No additional fields"}</td>}
          {section === "members" && <><td>{row.department ?? "Unassigned"}</td><td>{row.role && roleLabels[row.role]}</td></>}
          <td><span className={`status-pill ${row.active ? "positive" : ""}`}>{row.active ? "Active" : "Inactive"}</span></td>
          <td><DirectoryEditor key={row.version} section={section} row={row} departments={choices.departments} heads={heads} /></td>
        </tr>)}</tbody>
      </table>
      {!result.rows.length && <div className="empty-state"><h2>{search ? "No matches" : "No records yet"}</h2><p>{search ? "Try another search." : "Use the add button to create the first record."}</p></div>}
    </div>
    {result.next && <Link className="button secondary next-page" href={`/organization?${new URLSearchParams({ tab: section, q: search, cursor: encodeCursor(result.next) })}`}>Next page</Link>}
  </div>;
}
