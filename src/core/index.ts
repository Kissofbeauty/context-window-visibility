import { statSync, readdirSync, existsSync } from "node:fs";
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
import { findCompactions } from "./compaction.ts";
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
export function listSessions(projectDir: string): SessionMeta[] {
  if (!existsSync(projectDir)) return [];
  return readdirSync(projectDir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => ({
      sessionId: f.replace(".jsonl", ""),
      title: readSessionTitle(join(projectDir, f)),
      mtime: statSync(join(projectDir, f)).mtimeMs,
    }))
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

  const last = turns[turns.length - 1];
  const lastOcc = last ? occupancy(last.usage) : 0;
  const window = last ? effectiveWindow(last.model, lastOcc) : 200_000;
  const current: UsageStats = {
    model: last?.model ?? "?",
    occupancy: lastOcc,
    window,
    percent: window ? (lastOcc / window) * 100 : 0,
  };

  const peak = timeline.reduce((m, p) => Math.max(m, p.occupancy), 0);
  const compactions = findCompactions(entries);
  const subagents = readSubagents(projectDir, sessionId);
  const title = sessionTitle(entries);

  return { sessionId, title, current, peak, timeline, compactions, subagents };
}
