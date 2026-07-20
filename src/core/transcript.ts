import { readFileSync } from "node:fs";
import type { Usage } from "./types.ts";
import { occupancy } from "./occupancy.ts";

export interface AssistantTurn {
  model: string;
  usage: Usage;
  ts: string;
  entryIndex: number; // index ใน entries (หลัง dedupe) — ใช้ map compact_boundary → turn บนแกนกราฟ
}

// อ่าน .jsonl → array ของ entry · ทนทาน: ข้าม line ที่ parse ไม่ได้
// dedupe ด้วย `uuid` ระดับ entry ทั้งไฟล์ (เก็บตัวแรก):
//   session resume ทำให้ Claude Code replay entry เก่าซ้ำลงไฟล์เดิม (ยืนยันจาก transcript จริง —
//   ทั้ง assistant turn และ compact_boundary โผล่ซ้ำ uuid เดียวกัน) → ถ้าไม่ dedupe
//   timeline จะมี segment ซ้ำ เกิด occupancy-drop ปลอม + นับ compaction เกินจริง
export function parseSession(jsonlPath: string): any[] {
  const text = readFileSync(jsonlPath, "utf-8");
  const entries: any[] = [];
  const seenUuids = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const e = JSON.parse(t);
      const u = e?.uuid;
      if (typeof u === "string" && u) {
        if (seenUuids.has(u)) continue; // entry replay จาก resume → ข้าม
        seenUuids.add(u);
      }
      entries.push(e);
    } catch {
      // ข้าม line เสีย (format อาจเปลี่ยนตามเวอร์ชัน — R3)
    }
  }
  return entries;
}

// ชื่อ session ที่ Claude Code ตั้งให้ — entry ชนิด "ai-title" (เอาตัวล่าสุด)
export function sessionTitle(entries: any[]): string {
  let title = "";
  for (const e of entries) {
    if (e?.type === "ai-title" && typeof e.aiTitle === "string") title = e.aiTitle;
  }
  return title;
}

// อ่าน title แบบเบา (ไม่ parse ทั้งไฟล์) — ใช้ใน listSessions ที่มีหลาย session
export function readSessionTitle(jsonlPath: string): string {
  let text: string;
  try {
    text = readFileSync(jsonlPath, "utf-8");
  } catch {
    return "";
  }
  let title = "";
  const re = /"aiTitle":"((?:[^"\\]|\\.)*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) title = m[1];
  return title.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

// ดึงเฉพาะ assistant message ที่มี usage (= เทิร์นที่วัด context ได้)
// - dedup: 1 คำตอบถูก log หลายบรรทัด (thinking/text/tool_use) แชร์ usage+id เดียวกัน → นับครั้งเดียว
// - ข้าม entry usage ว่าง (occ=0) ที่เป็นสัญญาณรบกวน
export function assistantTurns(entries: any[]): AssistantTurn[] {
  const turns: AssistantTurn[] = [];
  let lastId: string | null = null;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const msg = e?.message;
    if (!msg || typeof msg !== "object" || !msg.usage || typeof msg.usage !== "object") continue;
    if (msg.role && msg.role !== "assistant") continue;

    const id = typeof msg.id === "string" ? msg.id : null;
    if (id && id === lastId) continue; // block ซ้ำของ message เดียวกัน
    lastId = id;

    if (occupancy(msg.usage) <= 0) continue; // usage ว่าง = ไม่ใช่ measurement จริง
    turns.push({
      // เช็ค type จริง ไม่ใช่แค่ nullish — ถ้า model เป็น number/object แล้วปล่อยผ่าน
      // extension.ts จะเรียก model.replace(...) แล้ว throw นอก try/catch → refresh loop ตายทั้งวง
      model: typeof msg.model === "string" ? msg.model : "?",
      usage: msg.usage,
      ts: typeof e.timestamp === "string" ? e.timestamp : "",
      entryIndex: i,
    });
  }
  return turns;
}
