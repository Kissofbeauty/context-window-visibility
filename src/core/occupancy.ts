import type { Usage } from "./types.ts";

// coerce field จาก .jsonl ให้เป็นตัวเลขปลอดภัย — ข้อมูลจากไฟล์ trust ไม่ได้ 100%
// (field อาจเป็น string/negative/NaN ตามเวอร์ชัน/ไฟล์เสีย) → ถ้าไม่ใช่จำนวนจริง ≥ 0 คืน 0
// ไม่งั้น NaN/string-concat จะลามไปทั้ง report (percent, peak, กราฟ)
function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

// context occupancy = input ที่ผ่าน prefill = สิ่งที่ "อยู่ใน context window" ตอนเทิร์นนั้น
export function occupancy(u: Usage): number {
  return num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
}
