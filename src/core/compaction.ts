import type { CompactionEvent } from "./types.ts";

// detect compaction · marker จริงจาก spike:
//   - entry มี object `compactMetadata{trigger, preTokens, postTokens, ...}`
//   - หรือ flag `isCompactSummary:true`
// ระวัง false positive: ต้องเป็น "field จริง" ของ entry ไม่ใช่สตริงในเนื้อความ
function getCompactMetadata(e: any): any | null {
  const m = e?.compactMetadata ?? e?.message?.compactMetadata;
  return m && typeof m === "object" ? m : null;
}

export function findCompactions(entries: any[]): CompactionEvent[] {
  const events: CompactionEvent[] = [];
  entries.forEach((e, i) => {
    const meta = getCompactMetadata(e);
    if (meta) {
      events.push({
        turnIndex: i,
        trigger: meta.trigger === "manual" ? "manual" : "auto",
        preTokens: meta.preTokens ?? 0,
        postTokens: meta.postTokens ?? 0,
      });
    }
  });
  return events;
}
