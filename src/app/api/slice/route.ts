import { renderSlice } from "@/lib/server/slice";
import { isPublicCopy } from "@/lib/server/siim";

// One axial slice as a PNG, for the report's key images. Read-only, from webdata/.
//   /api/slice?case=BMETS0105&scan=02&x=105&y=118&image=96&fov=64&lesion=17&color=ff6b57&ring=mark
// image is the ledger's image number (slice index + 1).

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_]{1,40}$/, TP = /^\d\d$/, HEX = /^[0-9a-f]{6}$/i;
const int = (v: string | null, lo: number, hi: number) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : null; };

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const id = q.get("case") ?? "", tp = q.get("scan") ?? "";
  const x = int(q.get("x"), 0, 2048), y = int(q.get("y"), 0, 2048), image = int(q.get("image"), 1, 2048);
  const fov = int(q.get("fov") ?? "64", 20, 260), size = int(q.get("size") ?? "360", 64, 720);
  const lesion = q.get("lesion") ? int(q.get("lesion"), 1, 255) : null;
  const color = q.get("color") ?? "a9c8ff", ring = q.get("ring");
  const seq = q.get("seq") === "t2f" ? "t2f" : "t1c";
  if (!ID.test(id) || !TP.test(tp) || x == null || y == null || image == null || fov == null || size == null || (q.get("lesion") && lesion == null) || !HEX.test(color) || (ring && ring !== "mark" && ring !== "where")) {
    return new Response("Bad request", { status: 400 });
  }
  try {
    const rgb: [number, number, number] = [parseInt(color.slice(0, 2), 16), parseInt(color.slice(2, 4), 16), parseInt(color.slice(4, 6), 16)];
    const body = await renderSlice({ caseId: id, tp, seq, at: [x, y, image - 1], fovMm: fov, size, outline: lesion ? { label: lesion, rgb } : null, ring: (ring as "mark" | "where" | null) ?? null });
    return new Response(new Uint8Array(body), { headers: { "content-type": "image/png", "cache-control": isPublicCopy() ? "public, max-age=3600" : "private, max-age=300" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
