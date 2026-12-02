// Illustrative draft impressions. The public dataset has no radiology reports, so these
// were written by the team to show the check; the app labels them as illustrative.
// Keyed by case and "prior-current".

export const DRAFTS: Record<string, Record<string, string>> = {
  BMETS0105: {
    "01-02": "Marked interval decrease in intracranial metastatic burden. Postsurgical change at the site of the dominant left lesion.",
    "02-03": "Stable postsurgical change. Treated lesions remain small.",
    "03-04": "Postsurgical change. No new lesions.",
  },
  BMETS0232: {
    "01-02": "Treated right-sided lesion is unchanged to slightly smaller.",
    "03-04": "Continued decrease of the treated left lesion. No new lesions.",
  },
  BMETS0099: {
    "02-03": "Stable treated left-sided lesion. No new lesions.",
  },
  BMETS0224: {
    "03-04": "Two treated left-sided lesions, without new lesions.",
  },
  BMETS0245: {
    "01-02": "Previously seen right-sided enhancing lesions are no longer identified. No new enhancing lesions.",
  },
};

export function draftFor(caseId: string, prior: string, current: string): string {
  return DRAFTS[caseId]?.[`${prior}-${current}`] ?? "";
}
