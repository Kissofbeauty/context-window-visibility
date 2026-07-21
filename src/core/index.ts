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
import { effectiveWindow, isOneMillionConfigured } from "./models.ts";
import { readConfiguredModel } from "./settings.ts";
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
// opts.homeDir: inject home สำหรับเทส (ส่งต่อให้ settings chain — ดู settings.ts)
export function buildReport(jsonlPath: string, opts?: { homeDir?: string }): SessionReport {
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

  // โหมด 1M ไม่มีใน transcript — อ่านจาก settings chain แทน (bug จริง: session 1M ที่
  // occupancy ไม่เคยทะลุ 200k ถูกคิด % กับ 200k เช่น 174k โชว์ 87% ทั้งที่จริง ~17% ของ 1M)
  // หา workspace path จาก field `cwd` ของ entry ล่าสุดที่มี → เรียก settings chain
  // config บอก 1M ให้ชนะ · config ไม่บอก/อ่านไม่ได้ → heuristic sticky เดิมทำงานตามปกติ
  let cwd: string | null = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const c = entries[i]?.cwd;
    if (typeof c === "string" && c) { cwd = c; break; }
  }
  const configured = cwd ? readConfiguredModel(cwd, opts?.homeDir) : null;
  const window = last
    ? (isOneMillionConfigured(configured, last.model) ? 1_000_000 : effectiveWindow(last.model, maxSignal))
    : 200_000;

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
