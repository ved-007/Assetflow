import { redirect } from "next/navigation";
import { AccessForm } from "@/components/patterns/access-form";
import { currentActor } from "@/server/auth/actor";
import { config } from "@/server/config";
import { safeDestination } from "@/server/http";

export const metadata = { title: "Sign in" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; verified?: string; error?: string }> }) {
  const params = await searchParams;
  const destination = safeDestination(typeof params.next === "string" ? params.next : null);
  if (await currentActor()) redirect(destination);
  return <AccessForm mode="login" destination={destination} verificationError={params.error !== undefined} verified={params.error === undefined && params.verified === "1"} emailEnabled={config().MAIL_ENABLED} enrollment={config().MAIL_ENABLED && (config().ORGANIZATION_DOMAINS.size > 0 || config().ORGANIZATION_EMAILS.size > 0)} />;
}
