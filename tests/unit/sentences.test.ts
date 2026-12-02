import { describe, expect, it } from "vitest";
import { sentences } from "@/lib/domain/draft";

// sentences() runs on text anyone can send (the sign-off service has no sign-in). It was a
// pattern whose time grew with the square of a run of full stops; it is now one pass. These
// tests hold the new one to the old one's answers, and to the clock.

/** The pattern as it was, kept here as the reference. */
function before(draft: string) {
  const out: { text: string; start: number; end: number; lesions: number[] }[] = [];
  const re = /\S[^\n]*?(?:[.!?]+(?=\s|$)|(?=\n|$))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(draft))) out.push({ text: m[0], start: m.index, end: m.index + m[0].length, lesions: [...m[0].matchAll(/\bL(\d{1,3})\b/g)].map((x) => Number(x[1])) });
  return out;
}

const DRAFTS = [
  "Marked interval decrease in intracranial metastatic burden. There is a 4 mm enhancing focus on the right at image 96. No other change.",
  "Overall stable disease. New 4 mm enhancing focus in the left frontal lobe. New 0.7 cm lesion on the right at image 61. The dominant right lesion measures 11 mm.",
  "No new lesions.",
  "IMPRESSION:\n1. Interval decrease in size of the dominant right frontal metastasis, now 1.2 cm (previously 2.8 cm).\n2. New 3.8 mm enhancing focus, right parietal (L17, image 96).\n3. No hydrocephalus or midline shift.",
  "Stable. New focus (L3, image 42). Also L12.",
  "Lesion on the left increased from 6 mm to 11 mm (L1, image 42)!  Is this true progression?   Comparison is limited by the change from 1.5 T to 3 T.",
  "  \n\n  Post-treatment changes in the left cerebellum, e.g. T2/FLAIR hyperintensity measuring approx. 2.5 x 1.8 cm.\r\nNo restricted diffusion.\r\n",
  "Recurrent 6.5 mm enhancing focus on the right (L4, image 61), at the site of a lesion that measured 6 mm on scan 1 and was not seen on the prior examination. Radiation was given since it was first seen, so recurrence and treatment effect are both possible.",
  "Findings discussed with Dr. Smith at 14:30... Follow-up MRI in 6-8 weeks is recommended",
  "Mixed response: L1 larger, L2 smaller, L3 stable; L4 not seen?! See key images.No space after this stop. End",
  "Méningiome frontal gauche stable ; pas de nouvelle lésion. Œdème péri-lésionnel inchangé.",
  "1) Decrease in metastatic burden\n2) 4 mm focus, right, image 96 – indeterminate\n\n\n3) Recommend short-interval follow-up.",
  "",
  "   ",
  ".",
  "...",
  ". Leading stop. And more",
  "a.b.c. d",
  "?!\n!?",
];

describe("the draft as sentences", () => {
  it("is cut exactly as before on realistic drafts", () => {
    for (const d of DRAFTS) expect(sentences(d), JSON.stringify(d)).toEqual(before(d));
    expect(sentences(DRAFTS[0]).map((s) => s.text)).toEqual(["Marked interval decrease in intracranial metastatic burden.", "There is a 4 mm enhancing focus on the right at image 96.", "No other change."]);
    expect(sentences("Size 3.8 mm. Next").map((s) => s.text)).toEqual(["Size 3.8 mm.", "Next"]);
  });

  it("is cut exactly as before on thousands of awkward strings", () => {
    // A fixed sequence, so a failure can be reproduced.
    let seed = 20261201;
    const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const alphabet = [".", ".", "!", "?", " ", " ", "\n", "\t", "\r", " ", "a", "L", "1", "7", "m", ",", "é", "\ud83d", "\ude00"];
    for (let k = 0; k < 4000; k++) {
      let d = "";
      for (let i = 0, n = Math.floor(next() * 40); i < n; i++) d += alphabet[Math.floor(next() * alphabet.length)];
      expect(sentences(d), JSON.stringify(d)).toEqual(before(d));
    }
  });

  it("takes time in step with the length of the text, not with its square", () => {
    // Before: about two seconds for this one string, on every call.
    const dots = ".".repeat(20_000) + "x";
    const t = performance.now();
    const out = sentences(dots);
    const ms = performance.now() - t;
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe(dots);
    expect(ms).toBeLessThan(200);
    // The same shape many times over, and long runs between words.
    const runs = ("?".repeat(999) + "a").repeat(20) + " " + ("!.".repeat(500) + "b").repeat(20);
    const t2 = performance.now();
    sentences(runs);
    expect(performance.now() - t2).toBeLessThan(200);
  });
});
