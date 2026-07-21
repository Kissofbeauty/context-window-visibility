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

// config บอกโหมด 1M หรือไม่: ค่า model จาก settings chain (settings.ts) ลงท้าย `[1m]`
// และเข้ากับโมเดลของ session — รูปแบบค่าเป็นได้ทั้ง full id (`claude-fable-5[1m]`)
// และ alias (`fable[1m]`/`opus[1m]`/`sonnet[1m]`)
//   - full id: strip `[1m]` แล้วต้องเท่ากับ session model ตรง ๆ
//   - alias: strip `[1m]` แล้ว session model ต้อง contain alias นั้น + อยู่ใน ONE_MILLION_CAPABLE
export function isOneMillionConfigured(configured: string | null, sessionModel: string): boolean {
  if (!configured || !configured.endsWith("[1m]")) return false;
  const base = configured.slice(0, -"[1m]".length).trim();
  if (!base) return false;
  if (base === sessionModel) return true; // full id ตรงกัน
  return sessionModel.includes(base) && ONE_MILLION_CAPABLE.has(sessionModel);
}

// effective window: heuristic จาก plan gotcha #3 — transcript ไม่มี field บอกโหมด 1M
// (สแกนทั้งไฟล์แล้ว) แต่ "อ่านจาก settings chain ได้" → ทางหลักคือ config ผ่าน
// settings.ts + isOneMillionConfigured (buildReport ให้ config ชนะ) · heuristic นี้เป็น
// fallback เมื่อ config ไม่บอก/อ่านไม่ได้:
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
