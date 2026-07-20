import { statSync, readdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import type {
  SessionReport,
  SessionMeta,
  TimelinePoint,
  UsageStats,
} from "./types.ts";
import { parseSession, assistantTurns, sessionTitle, readSessionTitle } from "./transcript.ts";
import { occupancy } from "./occupancy.ts";
import { effectiveWindow } from "./models.ts";
import { findCompactions, detectCompactions } from "./compaction.ts";
import { readSubagents } from "./subagents.ts";

export type {
  SessionReport,
  SessionMeta,
  UsageStats,
  TimelinePoint,
  CompactionEvent,
  SubagentInfo,
} from "./types.ts";
export { findProjectDir, projectsRoot, pathToSlug } from "./slug.ts";

// รายการ session ในโปรเจกต์ เรียงใหม่สุดก่อน (ตัวแรก = active session)
// TOCTOU: ไฟล์อาจถูกลบ/ล็อกระหว่าง readdirSync → statSync — ถ้าปล่อย throw จะหลุดออก
// นอก try ของ refresh() ทั้งวง → try/catch รายไฟล์ แล้ว filter ตัวที่ stat ไม่ได้ทิ้ง
export function listSessions(projectDir: string): SessionMeta[] {
  let files: string[];
  try {
    files = readdirSync(projectDir);
  } catch {
    return []; // dir หายไปทั้งโฟลเดอร์ (ก็ TOCTOU เช่นกัน — existsSync การันตีไม่ได้)
  }
  return files
    .filter((f) => f.endsWith(".jsonl"))
    .map((f): SessionMeta | null => {
      try {
        return {
          sessionId: f.replace(".jsonl", ""),
          title: readSessionTitle(join(projectDir, f)),
          mtime: statSync(join(projectDir, f)).mtimeMs,
        };
      } catch {
        return null; // ไฟล์หายระหว่างทาง → ข้าม
      }
    })
    .filter((s): s is SessionMeta => s !== null)
    .sort((a, b) => b.mtime - a.mtime);
}

// แกนหลัก: อ่าน 1 session → รายงานครบ (%, timeline, compact, subagents)
export function buildReport(jsonlPath: string): SessionReport {
  const entries = parseSession(jsonlPath);
  const turns = assistantTurns(entries);
  const sessionId = basename(jsonlPath).replace(".jsonl", "");
  const projectDir = dirname(jsonlPath);

  const timeline: TimelinePoint[] = turns.map((t, i) => ({
    turn: i,
    ts: t.ts,
    occupancy: occupancy(t.usage),
  }));

  const peak = timeline.reduce((m, p) => Math.max(m, p.occupancy), 0);

  // compaction: marker-based เป็นหลัก · heuristic เฉพาะไฟล์ที่ไม่มี marker เลย (เวอร์ชันเก่า)
  const markerEvents = findCompactions(entries, turns);
  const compactions = markerEvents.length ? markerEvents : detectCompactions(timeline);

  // window ต้อง sticky ระดับ session — ถ้าเดารายเทิร์น หลัง compact occupancy จะต่ำกว่า base
  // แล้ว session 1M ถูกตีเป็น 200k → % ผิด · สัญญาณว่าเป็น 1M: เคยมี turn เกิน base
  // "หรือ" compactMetadata.preTokens เคยเกิน base (กรณี resume มาหลัง compact จน timeline ไม่เหลือค่าสูง)
  const maxSignal = compactions.reduce((m, c) => Math.max(m, c.preTokens), peak);
  const last = turns[turns.length - 1];
  const window = last ? effectiveWindow(last.model, maxSignal) : 200_000;

  // "current" ค้างค่าเก่าหลัง compact: ถ้า boundary ล่าสุดอยู่หลัง assistant turn สุดท้าย
  // (เพิ่ง compact ยังไม่มีเทิร์นใหม่ → turnIndex === turns.length ตาม convention ใน compaction.ts)
  // → ใช้ postTokens จาก compactMetadata เป็นค่าประมาณ + ติด flag estimated ให้ UI แสดง ~
  const lastOcc = last ? occupancy(last.usage) : 0;
  const lastComp = compactions[compactions.length - 1];
  const justCompacted = !!lastComp && lastComp.turnIndex >= timeline.length && lastComp.postTokens > 0;
  const occNow = justCompacted ? lastComp.postTokens : lastOcc;

  const current: UsageStats = {
    model: last?.model ?? "?",
    occupancy: occNow,
    window,
    percent: window ? (occNow / window) * 100 : 0,
    ...(justCompacted ? { estimated: true } : {}),
  };

  const subagents = readSubagents(projectDir, sessionId);
  const title = sessionTitle(entries);

  return { sessionId, title, current, peak, timeline, compactions, subagents };
}
