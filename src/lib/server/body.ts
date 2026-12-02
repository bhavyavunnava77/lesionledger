// Reading a request's body with a ceiling. The framework sets none for route handlers, and
// this server has no sign-in, so every POST route reads through here: a body that declares
// itself too large is refused unread, and one that does not is cut off at the ceiling.

export type Read<T> = { ok: true; value: T } | { ok: false; status: 400 | 413; message: string };

const TOO_LARGE = { ok: false, status: 413, message: "The request is too large." } as const;

export const isJson = (req: Request) => (req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");

/** The body's bytes, at most `maxBytes` of them. */
export async function readBytes(req: Request, maxBytes: number): Promise<Read<Uint8Array<ArrayBuffer>>> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return TOO_LARGE;
  if (!req.body) return { ok: true, value: new Uint8Array(new ArrayBuffer(0)) };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return TOO_LARGE;
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, message: "The request could not be read." };
  }
  const bytes = new Uint8Array(new ArrayBuffer(total));
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
  return { ok: true, value: bytes };
}

/** The body as a JSON object. Text that is not JSON, and JSON that is not an object (null, a list, a number), are both a 400. */
export async function readJsonObject(req: Request, maxBytes: number): Promise<Read<Record<string, unknown>>> {
  const raw = await readBytes(req, maxBytes);
  if (!raw.ok) return raw;
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(raw.value)); } catch { return { ok: false, status: 400, message: "Not JSON." }; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, status: 400, message: "The body must be a JSON object." };
  return { ok: true, value: value as Record<string, unknown> };
}
