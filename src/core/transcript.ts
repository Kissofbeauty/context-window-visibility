import { readFileSync } from "node:fs";
import type { Usage } from "./types.ts";

export interface AssistantTurn {
  model: string;
  usage: Usage;
  ts: string;
}

// อ่าน .jsonl → array ของ entry · ทนทาน: ข้าม line ที่ parse ไม่ได้
export function parseSession(jsonlPath: string): any[] {
  const text = readFileSync(jsonlPath, "utf-8");
  const entries: any[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      entries.push(JSON.parse(t));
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
export function assistantTurns(entries: any[]): AssistantTurn[] {
  const turns: AssistantTurn[] = [];
  for (const e of entries) {
    const msg = e?.message;
    if (msg && typeof msg === "object" && msg.usage && typeof msg.usage === "object") {
      turns.push({
        model: msg.model ?? "?",
        usage: msg.usage,
        ts: e.timestamp ?? "",
      });
    }
  }
  return turns;
}
