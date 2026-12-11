import Link from "next/link";
import { connection } from "next/server";
import { AccessForm } from "@/components/patterns/access-form";
import { config } from "@/server/config";

export const metadata = { title: "Reset your password" };
export default async function Page() {
  await connection();
  if (!config().MAIL_ENABLED) return <div className="access-form">
    <h1>Reset your password</h1>
    <p className="page-intro">Account email is currently unavailable. Contact your administrator for account assistance.</p>
    <p className="access-links"><Link href="/login">Back to sign in</Link></p>
  </div>;
  return <AccessForm mode="forgot" />;
}
