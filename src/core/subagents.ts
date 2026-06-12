import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { SubagentInfo } from "./types.ts";
import { occupancy } from "./occupancy.ts";
import { effectiveWindow } from "./models.ts";
import { parseSession, assistantTurns } from "./transcript.ts";

// อ่าน subagents/agent-<id>.meta.json + agent-<id>.jsonl → context ของแต่ละ subagent
// .meta.json: { agentType, description, toolUseId }  (toolUseId = ลิงก์ parent)
export function readSubagents(projectDir: string, sessionId: string): SubagentInfo[] {
  const subDir = join(projectDir, sessionId, "subagents");
  if (!existsSync(subDir)) return [];

  const out: SubagentInfo[] = [];
  for (const f of readdirSync(subDir)) {
    if (!f.endsWith(".meta.json")) continue;

    let meta: any = {};
    try {
      meta = JSON.parse(readFileSync(join(subDir, f), "utf-8"));
    } catch {
      continue;
    }

    const jsonl = join(subDir, f.replace(".meta.json", ".jsonl"));
    let model = "?";
    let occ = 0;
    if (existsSync(jsonl)) {
      const turns = assistantTurns(parseSession(jsonl));
      if (turns.length) {
        const last = turns[turns.length - 1];
        model = last.model;
        occ = occupancy(last.usage);
      }
    }

    const window = effectiveWindow(model, occ);
    out.push({
      agentType: meta.agentType ?? "?",
      description: meta.description ?? "",
      toolUseId: meta.toolUseId ?? "",
      model,
      occupancy: occ,
      window,
      percent: window ? (occ / window) * 100 : 0,
    });
  }
  return out;
}
