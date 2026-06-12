// P1 verification — รัน buildReport กับข้อมูลจริง เทียบกับเลขที่ spike พิสูจน์ไว้
// รัน: node src/core/verify.ts
import { join } from "node:path";
import { homedir } from "node:os";
import { buildReport, listSessions } from "./index.ts";

const root = join(homedir(), ".claude", "projects");
let pass = 0;
let fail = 0;
function check(label: string, cond: boolean, detail: string) {
  console.log(`${cond ? "✅" : "❌"} ${label} — ${detail}`);
  cond ? pass++ : fail++;
}

// --- session ของเราเอง (มี subagent, occupancy ~221k, 1M window) ---
const oursDir = join(root, "c--Users-User-WorkSpace-Project-Context-window-visibility");
const sessions = listSessions(oursDir);
console.log("listSessions:", sessions.length, "session\n");

const ours = join(oursDir, sessions[0].sessionId + ".jsonl");
const r = buildReport(ours);
console.log("=== OUR SESSION ===");
console.log(
  `  ${r.current.model}  ${r.current.occupancy.toLocaleString()} / ${r.current.window.toLocaleString()} = ${r.current.percent.toFixed(1)}%`
);
console.log(`  peak=${r.peak.toLocaleString()}  timeline=${r.timeline.length} จุด`);
for (const s of r.subagents) {
  console.log(`  └─ ${s.agentType} [${s.model}] ${s.occupancy.toLocaleString()} (${s.percent.toFixed(1)}%) tool=${s.toolUseId}`);
}

check("occupancy > 200k", r.current.occupancy > 200_000, `${r.current.occupancy.toLocaleString()}`);
check("auto-detect 1M window", r.current.window === 1_000_000, `${r.current.window.toLocaleString()}`);
check("timeline ≥ 100 จุด (ทำกราฟได้)", r.timeline.length >= 100, `${r.timeline.length}`);
check("เจอ subagent ≥ 1", r.subagents.length >= 1, `${r.subagents.length} ตัว`);
const haiku = r.subagents.find((s) => s.model.includes("haiku"));
check("subagent ใช้คนละโมเดล (haiku) + window=200k", !!haiku && haiku.window === 200_000, haiku ? `${haiku.model} win=${haiku.window}` : "ไม่เจอ");

// --- session ที่เคย compact จริง (Sinthawee) ---
console.log("\n=== COMPACTION TEST (Sinthawee) ===");
const sinDir = join(root, "c--Users-User-Sinthawee");
const sin = join(sinDir, "76f5a945-2cf8-4634-9a86-fb3365119fb8.jsonl");
const r2 = buildReport(sin);
for (const c of r2.compactions) {
  console.log(`  compact @turn${c.turnIndex} trigger=${c.trigger} ${c.preTokens.toLocaleString()} → ${c.postTokens.toLocaleString()}`);
}
check("detect compaction ≥ 1", r2.compactions.length >= 1, `${r2.compactions.length} ครั้ง`);
check("compaction มี preTokens > postTokens", r2.compactions.some((c) => c.preTokens > c.postTokens), "context หดจริง");

console.log(`\n${fail === 0 ? "🎉 PASS" : "⚠️  FAIL"} — ผ่าน ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
