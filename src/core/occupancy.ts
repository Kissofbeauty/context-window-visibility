import type { Usage } from "./types.ts";

// context occupancy = input ที่ผ่าน prefill = สิ่งที่ "อยู่ใน context window" ตอนเทิร์นนั้น
export function occupancy(u: Usage): number {
  return (
    (u.input_tokens ?? 0) +
    (u.cache_creation_input_tokens ?? 0) +
    (u.cache_read_input_tokens ?? 0)
  );
}
