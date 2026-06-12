// Core smoke test — รัน buildReport กับ session จริงในเครื่อง (ถ้ามี)
// รัน: node src/core/verify.ts
// (optional) ทดสอบ compaction: VERIFY_COMPACT_JSONL=<path .jsonl ที่เคย compact> node src/core/verify.ts
import { join } from "node:path";
import { buildReport, listSessions, findProjectDir } from "./index.ts";

let pass = 0;
let fail = 0;
function check(label: string, cond: boolean, detail: string) {
  console.log(`${cond ? "✅" : "❌"} ${label} — ${detail}`);
  cond ? pass++ : fail++;
}

// หา transcript ของโปรเจกต์ปัจจุบันอัตโนมัติ (ไม่ hardcode path/ชื่อใคร)
const projectDir = findProjectDir(process.cwd());
if (!projectDir) {
  console.log("⚠️  ไม่พบ transcript ของโปรเจกต์นี้ใน ~/.claude/projects — ข้าม (รันในโปรเจกต์ที่เคยใช้ Claude Code)");
  process.exit(0);
}

const sessions = listSessions(projectDir);
console.log(`listSessions: ${sessions.length} session`);
if (!sessions.length) {
  console.log("ไม่มี session ในโปรเจกต์นี้");
  process.exit(0);
}

const r = buildReport(join(projectDir, sessions[0].sessionId + ".jsonl"));
console.log("\n=== latest session ===");
console.log(`  ${r.current.model}  ${r.current.occupancy.toLocaleString()} / ${r.current.window.toLocaleString()} = ${r.current.percent.toFixed(1)}%`);
console.log(`  peak=${r.peak.toLocaleString()}  timeline=${r.timeline.length} pts  subagents=${r.subagents.length}  compactions=${r.compactions.length}`);
for (const s of r.subagents) {
  console.log(`  └─ ${s.agentType} [${s.model}] ${s.occupancy.toLocaleString()} (${s.percent.toFixed(1)}%)`);
}

// invariants ที่ต้องจริงกับทุก session (ไม่ผูกกับเลขเฉพาะของใคร)
check("model เป็น string", typeof r.current.model === "string" && r.current.model.length > 0, r.current.model);
check("occupancy ≥ 0", r.current.occupancy >= 0, `${r.current.occupancy}`);
check("window > 0", r.current.window > 0, `${r.current.window.toLocaleString()}`);
check("percent อยู่ในช่วง 0..100", r.current.percent >= 0 && r.current.percent <= 100, `${r.current.percent.toFixed(1)}%`);
check("peak ≥ occupancy ปัจจุบัน", r.peak >= r.current.occupancy, `${r.peak.toLocaleString()}`);
check("timeline เป็น array", Array.isArray(r.timeline), `${r.timeline.length} pts`);
check("subagent percent อยู่ในช่วง", r.subagents.every((s) => s.percent >= 0 && s.percent <= 100), `${r.subagents.length} ตัว`);

// compaction test — optional (ชี้ไฟล์ที่เคย compact ผ่าน env var)
const compactFile = process.env.VERIFY_COMPACT_JSONL;
if (compactFile) {
  const r2 = buildReport(compactFile);
  console.log(`\n=== compaction test (${compactFile}) ===`);
  for (const c of r2.compactions) {
    console.log(`  compact @turn${c.turnIndex} trigger=${c.trigger} ${c.preTokens.toLocaleString()} → ${c.postTokens.toLocaleString()}`);
  }
  check("detect compaction ≥ 1", r2.compactions.length >= 1, `${r2.compactions.length} ครั้ง`);
  check("preTokens > postTokens (context หดจริง)", r2.compactions.some((c) => c.preTokens > c.postTokens), "ok");
} else {
  console.log("\n(ข้าม compaction test — ตั้ง env VERIFY_COMPACT_JSONL=<path .jsonl ที่เคย compact> เพื่อทดสอบ)");
}

console.log(`\n${fail === 0 ? "🎉 PASS" : "⚠️ FAIL"} — ผ่าน ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
