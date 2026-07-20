import type { CompactionEvent, TimelinePoint } from "./types.ts";
import type { AssistantTurn } from "./transcript.ts";
import { occupancy } from "./occupancy.ts";

// ── ตรวจ compaction ──
// หลัก (marker-based): Claude Code เขียน entry marker ลง .jsonl จริง (ยืนยันจาก transcript
//   เวอร์ชันปัจจุบัน 2.1.x — สมมติฐานเดิมที่ว่า marker หายไปนั้น "ผิด" ต้นเหตุคือ entry replay ซ้ำ):
//   - {type:"system", subtype:"compact_boundary", compactMetadata:{trigger, preTokens, postTokens, ...}}
//   - ตามด้วย {type:"user", isCompactSummary:true} (ใช้เป็นสัญญาณรอง กรณี metadata หาย)
// fallback (heuristic): เฉพาะกรณี "ทั้งไฟล์ไม่มี marker เลย" (เวอร์ชันเก่า) → detectCompactions
//   จากสัญญาณ occupancy หดลง — ดูท้ายไฟล์

function getCompactMetadata(e: any): any | null {
  const m = e?.compactMetadata ?? e?.message?.compactMetadata;
  return m && typeof m === "object" ? m : null;
}

// marker-based detection
// - entries ต้องผ่าน dedupe uuid มาแล้ว (parseSession) — กัน boundary ซ้ำจาก session resume
// - turnIndex = index ของ "assistant turn แรกหลัง boundary" (หน่วยเดียวกับ timeline.turn)
//   เหตุผล: บนกราฟ เส้น occupancy หักลงระหว่าง turn ก่อน compact → turn แรกหลัง compact
//   การปัก marker ที่ turn แรกหลัง boundary ทำให้เส้น dashed ทับจุดที่ค่าตกลงมาแล้วพอดี
//   (ตรงกับ convention เดิมของ heuristic ที่ใช้ timeline[i].turn ฝั่ง "หลัง drop")
//   กรณี boundary อยู่ท้ายไฟล์ (ยังไม่มีเทิร์นใหม่) → turnIndex === turns.length (เกินกราฟ
//   จะไม่ถูกวาด แต่ buildReport ใช้แยกเคส "เพิ่ง compact" สำหรับ current.estimated)
export function findCompactions(entries: any[], turns: AssistantTurn[]): CompactionEvent[] {
  const events: CompactionEvent[] = [];
  let ti = 0; // pointer: จำนวน turn ที่อยู่ "ก่อน" entry ปัจจุบัน
  for (let i = 0; i < entries.length; i++) {
    while (ti < turns.length && turns[ti].entryIndex < i) ti++;

    const e = entries[i];
    const meta = getCompactMetadata(e);
    if (meta) {
      events.push({
        turnIndex: ti,
        trigger: meta.trigger === "manual" ? "manual" : "auto",
        preTokens: meta.preTokens ?? 0,
        postTokens: meta.postTokens ?? 0,
      });
      continue;
    }

    // สัญญาณรอง: entry สรุปหลัง compact (isCompactSummary) — ปกติ boundary มาก่อน summary
    // ใน compaction เดียวกัน · ผูก summary กับ boundary ด้วย "turnIndex เดียวกัน"
    // (= มี event นำหน้าโดยไม่มี assistant turn คั่น) → เป็น summary ของ compaction เดิม ไม่นับซ้ำ
    // — ไม่ใช้ระยะห่างเป็นจำนวน entry เพราะระหว่าง boundary กับ summary อาจมี entry อื่นแทรกได้
    //   (events เรียงตามลำดับ entry และ ti ไม่ลดลง → เช็คแค่ event ล่าสุดพอ)
    if (e?.isCompactSummary === true) {
      const prev = events[events.length - 1];
      if (prev && prev.turnIndex === ti) continue;
      // ไม่มี metadata → ประมาณ pre/post จาก occupancy ของ turn รอบ ๆ (0 ถ้าไม่มี)
      events.push({
        turnIndex: ti,
        trigger: "auto", // ไม่รู้ trigger จริง — เดา auto (marker แบบนี้ไม่บอก)
        preTokens: ti > 0 ? occupancy(turns[ti - 1].usage) : 0,
        postTokens: ti < turns.length ? occupancy(turns[ti].usage) : 0,
      });
    }
  }
  return events;
}

// fallback heuristic — ใช้เฉพาะไฟล์ที่ไม่มี marker เลย (เวอร์ชันเก่า)
// หลักการ: occupancy ปกติ "โตขึ้นเรื่อย ๆ" (ส่งบทสนทนาทั้งหมดซ้ำทุกเทิร์น) → การ "ลดลงมาก"
//          = มีการตัด/สรุป context (auto-compact, /compact, หรือ context-editing)
// เงื่อนไข: ลดลง > 10k tokens + ลด > 10% + ฐานเดิม > 40k (กัน noise ช่วงต้น session)
//          (auto-compact จริงอาจลดแค่ ~17% ไม่ใช่ครึ่งหนึ่ง — threshold ต้องไม่สูงเกิน)
// หมายเหตุ: timeline ต้องมาจาก entries ที่ dedupe uuid แล้ว — ไม่งั้น segment replay
//          จาก session resume จะสร้าง drop ปลอม (false positive)
export function detectCompactions(timeline: TimelinePoint[]): CompactionEvent[] {
  const events: CompactionEvent[] = [];
  for (let i = 1; i < timeline.length; i++) {
    const prev = timeline[i - 1].occupancy;
    const cur = timeline[i].occupancy;
    if (prev > 40_000 && cur < prev * 0.9 && prev - cur > 10_000) {
      events.push({
        turnIndex: timeline[i].turn,
        trigger: "auto",
        preTokens: prev,
        postTokens: cur,
      });
    }
  }
  return events;
}
