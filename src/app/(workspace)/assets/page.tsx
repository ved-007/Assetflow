import { AssetRegister } from "@/features/assets/asset-register";
import { requirePageActor } from "@/server/auth/actor";

export const metadata = { title: "Assets" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <AssetRegister actor={await requirePageActor("/assets")} params={await searchParams} />;
}
