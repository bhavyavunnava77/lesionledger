import { notFound, redirect } from "next/navigation";
import { caseIndex } from "@/lib/server/cases";

export const dynamic = "force-dynamic";

export default async function TissueIndex() {
  const index = await caseIndex();
  const first = index.yale.find((x) => x.id === "YG_VNUGR99FHDRB") ?? index.yale[0];
  if (!first) notFound();
  redirect(`/tissue/${first.id}`);
}
