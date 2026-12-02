import { describe, expect, it } from "vitest";
import { isJson, readBytes, readJsonObject } from "@/lib/server/body";

// Every POST route reads its body through here: the framework sets no ceiling of its own.

const post = (body: BodyInit | null, headers: Record<string, string> = {}) => new Request("http://localhost:3130/x", { method: "POST", body, headers, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);
/** A body that never says how long it is, sent in pieces; `pulled` counts the pieces that were asked for. */
function endless(piece: number, pieces: number) {
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= pieces) return controller.close();
      state.pulled++;
      controller.enqueue(new Uint8Array(piece).fill(0x20));
    },
    cancel() { state.cancelled = true; },
  }, { highWaterMark: 0 });
  return { stream, state };
}

describe("a request body with a ceiling", () => {
  it("is read whole when it fits", async () => {
    expect(await readJsonObject(post(JSON.stringify({ a: 1, text: "métastase" })), 1000)).toEqual({ ok: true, value: { a: 1, text: "métastase" } });
    const exact = JSON.stringify({ a: "x".repeat(50) });
    expect((await readJsonObject(post(exact), new TextEncoder().encode(exact).length)).ok).toBe(true);
  });

  it("is refused unread when it declares itself too large", async () => {
    const { stream, state } = endless(1024, 1000);
    expect(await readBytes(post(stream, { "content-length": "5000000" }), 64_000)).toEqual({ ok: false, status: 413, message: "The request is too large." });
    expect(state.pulled).toBe(0);
  });

  it("is cut off at the ceiling when it does not say how large it is", async () => {
    const { stream, state } = endless(16_384, 100_000); // 1.6 GB if it were read to the end
    expect(await readJsonObject(post(stream), 64_000)).toMatchObject({ ok: false, status: 413 });
    expect(state.pulled).toBeLessThan(10);
    expect(state.cancelled).toBe(true);
  });

  it("counts bytes, not characters", async () => {
    const text = JSON.stringify({ t: "é".repeat(600) }); // about 600 characters, about 1,200 bytes
    expect(text.length).toBeLessThan(1000);
    expect(await readJsonObject(post(text), 1000)).toMatchObject({ ok: false, status: 413 });
  });

  it("answers 400 to text that is not JSON, and to JSON that is not an object", async () => {
    expect(await readJsonObject(post("{nope"), 1000)).toEqual({ ok: false, status: 400, message: "Not JSON." });
    expect(await readJsonObject(post(""), 1000)).toMatchObject({ ok: false, status: 400 });
    for (const text of ["null", "[]", "[{}]", "7", '"text"', "true"]) expect(await readJsonObject(post(text), 1000), text).toEqual({ ok: false, status: 400, message: "The body must be a JSON object." });
    expect(await readJsonObject(post(null), 1000)).toMatchObject({ ok: false, status: 400 });
  });

  it("knows a JSON request by its content type", () => {
    expect(isJson(post("{}", { "content-type": "application/json; charset=utf-8" }))).toBe(true);
    expect(isJson(post("{}", { "content-type": "text/plain" }))).toBe(false);
    expect(isJson(post("a=b", { "content-type": "application/x-www-form-urlencoded" }))).toBe(false);
  });
});
