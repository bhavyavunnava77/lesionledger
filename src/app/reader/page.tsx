import { describe } from "@/lib/domain/reader-model";
import { readerModels } from "@/lib/server/reader-models";
import { ReaderMirror } from "@/components/reader-mirror";

export const dynamic = "force-dynamic";

// A reader's own page: what their reading added up to (from their files, in the browser) and their
// own curated model (from the retraining loop's records on this computer).
export default async function ReaderPage() {
  const models = (await readerModels()).map(describe);
  return <ReaderMirror models={models} />;
}
