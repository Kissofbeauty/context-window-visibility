// map model → context window (R6: ต้องครอบทุกโมเดล)

const BASE: Record<string, number> = {
  "claude-opus-4-8": 200_000,
  "claude-sonnet-4-6": 200_000,
  "claude-haiku-4-5-20251001": 200_000,
  "claude-fable-5": 200_000,
  "claude-sonnet-5": 200_000,
};
const DEFAULT_WINDOW = 200_000;

// โมเดลที่รองรับโหมด [1m] (fable[1m]/sonnet[1m])
const ONE_MILLION_CAPABLE = new Set([
  "claude-opus-4-8",
  "claude-sonnet-4-6",
  "claude-fable-5",
  "claude-sonnet-5",
]);

export function baseWindow(model: string): number {
  return BASE[model] ?? DEFAULT_WINDOW;
}

// effective window: heuristic จาก plan gotcha #3 — ยังไม่เจอ field ตรง ๆ
// ถ้า occupancy เกิน base และโมเดลรองรับ 1M → ถือว่าเปิดโหมด 1M
// หมายเหตุ: caller ระดับ session (buildReport) ต้องส่ง "สัญญาณสูงสุดของ session"
// (max ของ peak occupancy + compactMetadata.preTokens) ไม่ใช่ occupancy เทิร์นล่าสุด
// — ไม่งั้นหลัง compact ค่าตกต่ำกว่า base แล้ว window เด้งกลับ 200k ทั้งที่เป็น session 1M
export function effectiveWindow(model: string, occupancy: number): number {
  const base = baseWindow(model);
  if (occupancy > base && ONE_MILLION_CAPABLE.has(model)) {
    return 1_000_000;
  }
  return base;
}
