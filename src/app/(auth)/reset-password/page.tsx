import { AccessForm } from "@/components/patterns/access-form";

export const metadata = { title: "Set a new password" };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <AccessForm mode="reset" token={typeof token === "string" ? token : undefined} />;
}
