import { notFound } from "next/navigation";
import { z } from "zod";
import { AssetRegister } from "@/features/assets/asset-register";
import { requirePageActor } from "@/server/auth/actor";

export const metadata = { title: "Asset details" };

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <AssetRegister actor={await requirePageActor(`/assets/${id}`)} params={await searchParams} id={id} />;
}
