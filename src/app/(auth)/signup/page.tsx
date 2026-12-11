import { AccessForm } from "@/components/patterns/access-form";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { config } from "@/server/config";

export const metadata = { title: "Create an account" };
export default async function Page() {
  await connection();
  if (!config().MAIL_ENABLED || (config().ORGANIZATION_DOMAINS.size === 0 && config().ORGANIZATION_EMAILS.size === 0)) redirect("/login");
  return <AccessForm mode="signup" />;
}
