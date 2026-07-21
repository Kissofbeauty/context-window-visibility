// Core verify — fixture สังเคราะห์ (ไม่มีเนื้อหา transcript จริง) + smoke กับ session จริงในเครื่อง
// รัน: npm run verify:core
// (optional) ground-truth: VERIFY_COMPACT_JSONL=<path .jsonl ที่เคย compact> node src/core/verify.ts
//   + ตั้งค่าคาดหวังผ่าน env (กัน hardcode ข้อมูลส่วนตัวลง repo):
//   VERIFY_EXPECT_COMPACTIONS / VERIFY_EXPECT_TRIGGER / VERIFY_EXPECT_FIRST_PRE /
//   VERIFY_EXPECT_FIRST_POST / VERIFY_EXPECT_OCC / VERIFY_EXPECT_WINDOW / VERIFY_EXPECT_PERCENT
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReport, listSessions, findProjectDir } from "./index.ts";
import { occupancy } from "./occupancy.ts";

let pass = 0;
let fail = 0;
function check(label: string, cond: boolean, detail: string) {
  console.log(`${cond ? "✅" : "❌"} ${label} — ${detail}`);
  cond ? pass++ : fail++;
}

// ---------- ส่วนที่ 1: fixture สังเคราะห์ (รันได้ทุกเครื่อง ไม่พึ่งข้อมูลจริง) ----------
// helper สร้าง entry แบบเดียวกับ .jsonl ของ Claude Code (เฉพาะ field ที่ core ใช้)
let tsSeq = 0;
const ts = () => new Date(1_750_000_000_000 + tsSeq++ * 60_000).toISOString();
function asst(uuid: string, id: string, model: string, occ: number): any {
  return {
    type: "assistant",
    uuid,
    timestamp: ts(),
    message: { role: "assistant", id, model, usage: { input_tokens: 10, cache_read_input_tokens: occ - 10 } },
  };
}
function boundary(uuid: string, trigger: string, preTokens: number, postTokens: number): any {
  return {
    type: "system",
    subtype: "compact_boundary",
    uuid,
    timestamp: ts(),
    content: "Conversation compacted",
    compactMetadata: { trigger, preTokens, postTokens },
  };
}
const jsonl = (entries: any[]) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";

const tmp = mkdtempSync(join(tmpdir(), "ctxviz-verify-"));
function fixture(name: string, entries: any[]): string {
  const p = join(tmp, name + ".jsonl");
  writeFileSync(p, jsonl(entries), "utf-8");
  return p;
}

console.log("=== fixture tests (สังเคราะห์) ===");
try {
  // F1: boundary เป็น entry ท้ายสุด (เพิ่ง compact ยังไม่มีเทิร์นใหม่) → current = postTokens + estimated
  //     และ window sticky 1M (เคยมี turn 250k > base, โมเดล fable รองรับ 1m)
  const f1 = buildReport(fixture("f1", [
    asst("u1", "m1", "claude-fable-5", 150_000),
    asst("u2", "m2", "claude-fable-5", 250_000),
    boundary("u3", "manual", 250_000, 8_000),
  ]));
  check("F1 boundary ท้ายไฟล์ → occupancy = postTokens", f1.current.occupancy === 8_000, `${f1.current.occupancy}`);
  check("F1 estimated === true", f1.current.estimated === true, `${f1.current.estimated}`);
  check("F1 compactions = 1 (marker, manual)", f1.compactions.length === 1 && f1.compactions[0].trigger === "manual", `${f1.compactions.length} / ${f1.compactions[0]?.trigger}`);
  check("F1 turnIndex = turns.length (boundary หลังเทิร์นสุดท้าย)", f1.compactions[0].turnIndex === 2, `${f1.compactions[0].turnIndex}`);
  check("F1 window sticky 1M หลัง compact", f1.current.window === 1_000_000, `${f1.current.window.toLocaleString()}`);

  // F2: โมเดล 200k ปกติ ไม่เคยเกิน base → window คง 200k, ไม่มี compaction, ไม่ estimated
  const f2 = buildReport(fixture("f2", [
    asst("u1", "m1", "claude-sonnet-5", 50_000),
    asst("u2", "m2", "claude-sonnet-5", 120_000),
  ]));
  check("F2 window คง 200k", f2.current.window === 200_000, `${f2.current.window.toLocaleString()}`);
  check("F2 ไม่มี compaction + ไม่ estimated", f2.compactions.length === 0 && !f2.current.estimated, `${f2.compactions.length}`);

  // F3: ไฟล์ไม่มี marker เลย + occupancy drop ใหญ่ → fallback heuristic ต้องตรวจเจอ
  const f3 = buildReport(fixture("f3", [
    asst("u1", "m1", "claude-opus-4-8", 300_000),
    asst("u2", "m2", "claude-opus-4-8", 500_000),
    asst("u3", "m3", "claude-opus-4-8", 100_000),
    asst("u4", "m4", "claude-opus-4-8", 120_000),
  ]));
  check("F3 fallback heuristic เจอ drop", f3.compactions.length === 1, `${f3.compactions.length}`);
  check("F3 heuristic pre/post ตรง drop", f3.compactions[0]?.preTokens === 500_000 && f3.compactions[0]?.postTokens === 100_000, `${f3.compactions[0]?.preTokens}→${f3.compactions[0]?.postTokens}`);
  check("F3 window sticky 1M (peak 500k)", f3.current.window === 1_000_000, `${f3.current.window.toLocaleString()}`);

  // F4: entry replay จาก session resume (uuid ซ้ำ) → dedupe แล้ว timeline ไม่มี segment ซ้ำ
  //     (ถ้าไม่ dedupe: [100k,200k,300k,200k,300k] → heuristic เจอ drop ปลอม 300k→200k)
  const f4 = buildReport(fixture("f4", [
    asst("u1", "m1", "claude-opus-4-8", 100_000),
    asst("u2", "m2", "claude-opus-4-8", 200_000),
    asst("u3", "m3", "claude-opus-4-8", 300_000),
    asst("u2", "m2", "claude-opus-4-8", 200_000), // replay
    asst("u3", "m3", "claude-opus-4-8", 300_000), // replay
  ]));
  check("F4 dedupe uuid → timeline 3 จุด", f4.timeline.length === 3, `${f4.timeline.length}`);
  check("F4 ไม่มี false-positive compaction จาก replay", f4.compactions.length === 0, `${f4.compactions.length}`);

  // F5: boundary ซ้ำ (replay) + window 1M จาก preTokens (ทุกเทิร์นต่ำกว่า base)
  //     + marker มาก่อน heuristic (drop 180k→6k ต้องไม่ถูกนับซ้ำเป็นอีก event)
  const f5 = buildReport(fixture("f5", [
    asst("u1", "m1", "claude-sonnet-5", 180_000),
    boundary("ub", "manual", 900_000, 5_000),
    asst("u2", "m2", "claude-sonnet-5", 6_000),
    boundary("ub", "manual", 900_000, 5_000), // replay boundary เดิม
    asst("u3", "m3", "claude-sonnet-5", 7_000),
  ]));
  check("F5 boundary replay ถูก dedupe → 1 event", f5.compactions.length === 1, `${f5.compactions.length}`);
  check("F5 turnIndex = เทิร์นแรกหลัง boundary", f5.compactions[0]?.turnIndex === 1, `${f5.compactions[0]?.turnIndex}`);
  check("F5 window 1M จาก preTokens > base", f5.current.window === 1_000_000, `${f5.current.window.toLocaleString()}`);
  check("F5 มีเทิร์นใหม่หลัง compact แล้ว → ไม่ estimated", f5.current.occupancy === 7_000 && !f5.current.estimated, `${f5.current.occupancy}`);

  // F6 (D1): isCompactSummary ห่างจาก boundary หลาย entry (มี filler คั่น) แต่ไม่มี assistant
  //          turn คั่น → เป็น summary ของ compaction เดิม ต้องได้ 1 event ไม่ใช่ 2
  const filler = (uuid: string): any => ({ type: "user", uuid, timestamp: ts(), message: { role: "user", content: "x" } });
  const f6 = buildReport(fixture("f6", [
    asst("u1", "m1", "claude-opus-4-8", 180_000),
    boundary("u2", "manual", 180_000, 9_000),
    filler("u3"), filler("u4"), filler("u5"),
    { type: "user", uuid: "u6", timestamp: ts(), isCompactSummary: true, message: { role: "user", content: "summary" } },
    asst("u7", "m7", "claude-opus-4-8", 10_000),
  ]));
  check("F6 summary หลัง boundary (filler คั่น) ไม่นับซ้ำ", f6.compactions.length === 1, `${f6.compactions.length}`);
  check("F6 event ที่ได้มาจาก metadata (trigger manual)", f6.compactions[0]?.trigger === "manual", `${f6.compactions[0]?.trigger}`);

  // F6b: isCompactSummary เดี่ยว ๆ ไม่มี boundary เลย (สัญญาณรองยังทำงาน)
  const f6b = buildReport(fixture("f6b", [
    asst("u1", "m1", "claude-opus-4-8", 180_000),
    { type: "user", uuid: "u2", timestamp: ts(), isCompactSummary: true, message: { role: "user", content: "summary" } },
    asst("u3", "m3", "claude-opus-4-8", 10_000),
  ]));
  check("F6b summary เดี่ยว (ไม่มี boundary) → 1 event", f6b.compactions.length === 1, `${f6b.compactions.length}`);

  // F7 (L1): msg.model ไม่ใช่ string → core ต้อง normalize เป็น "?" (กัน model.replace() throw ใน extension)
  const badModel = asst("u1", "m1", "claude-opus-4-8", 50_000);
  badModel.message.model = 12345;
  const f7 = buildReport(fixture("f7", [badModel]));
  check("F7 model ไม่ใช่ string → \"?\"", f7.current.model === "?", `${JSON.stringify(f7.current.model)}`);

  // F8 (L2): usage field เป็น string/ติดลบ/ขยะ → coerce แล้วไม่มี NaN/string-concat ลาม report
  const badUsage = asst("u1", "m1", "claude-opus-4-8", 1);
  badUsage.message.usage = { input_tokens: "abc", cache_creation_input_tokens: -5, cache_read_input_tokens: 5_000 };
  const f8 = buildReport(fixture("f8", [badUsage]));
  check("F8 usage ขยะ → occupancy นับเฉพาะ field ที่ valid", f8.current.occupancy === 5_000, `${f8.current.occupancy}`);
  check("F8 percent เป็นจำนวนจริง (ไม่ NaN)", Number.isFinite(f8.current.percent), `${f8.current.percent}`);
  check("F8 occupancy() ตรง ๆ กับ field ขยะ = 0", occupancy({ input_tokens: "x", cache_read_input_tokens: -1 } as any) === 0, "0");

  // F9 (L3): listSessions ทน entry แปลก ๆ ในโฟลเดอร์ (dir ชื่อ .jsonl) + dir ไม่มีอยู่ → ไม่ throw
  mkdirSync(join(tmp, "ghost.jsonl")); // directory ปลอมชื่อเหมือน session file
  const f9 = listSessions(tmp);
  check("F9 listSessions ไม่ throw + คืน array", Array.isArray(f9), `${f9.length} รายการ`);
  check("F9 listSessions บน dir ที่ไม่มีอยู่ → []", listSessions(join(tmp, "no-such-dir")).length === 0, "[]");

  // ---------- F10–F13: โหมด 1M จาก settings chain (สังเคราะห์ทั้งหมด) ----------
  // workspace ปลอมใน tmpdir + entry ใส่ field `cwd` ชี้ไปที่นั่น · inject homeDir เป็น dir
  // ว่าง (ไม่มี .claude) กันเทสไปอ่าน ~/.claude/settings.json จริงของ user → deterministic ทุกเครื่อง
  const fakeHome = join(tmp, "fake-home");
  mkdirSync(fakeHome);
  const home = { homeDir: fakeHome };
  function workspace(name: string, settings?: string, settingsLocal?: string): string {
    const ws = join(tmp, name);
    mkdirSync(join(ws, ".claude"), { recursive: true });
    if (settings !== undefined) writeFileSync(join(ws, ".claude", "settings.json"), settings, "utf-8");
    if (settingsLocal !== undefined) writeFileSync(join(ws, ".claude", "settings.local.json"), settingsLocal, "utf-8");
    return ws;
  }
  const asstAt = (cwd: string, uuid: string, id: string, model: string, occ: number): any => ({ ...asst(uuid, id, model, occ), cwd });

  // F10: settings มี full id `claude-fable-5[1m]` + ทุกเทิร์นต่ำกว่า 200k → config ชนะ = window 1M
  //      (เคส bug จริง: 174k เคยโชว์ ~87% ของ 200k ทั้งที่จริง ~17% ของ 1M)
  const ws10 = workspace("ws10", JSON.stringify({ model: "claude-fable-5[1m]" }));
  const f10 = buildReport(fixture("f10", [
    asstAt(ws10, "u1", "m1", "claude-fable-5", 100_000),
    asstAt(ws10, "u2", "m2", "claude-fable-5", 174_175),
  ]), home);
  check("F10 config full id [1m] → window 1M", f10.current.window === 1_000_000, `${f10.current.window.toLocaleString()}`);
  check("F10 percent คิดกับ 1M (~17.4%)", Math.abs(f10.current.percent - 17.4175) < 0.01, `${f10.current.percent.toFixed(1)}%`);

  // F10b: settings เป็น alias `fable[1m]` → เข้ากับ claude-fable-5 (contain + 1M-capable) = 1M
  const ws10b = workspace("ws10b", JSON.stringify({ model: "fable[1m]" }));
  const f10b = buildReport(fixture("f10b", [asstAt(ws10b, "u1", "m1", "claude-fable-5", 150_000)]), home);
  check("F10b config alias [1m] → window 1M", f10b.current.window === 1_000_000, `${f10b.current.window.toLocaleString()}`);

  // F11: settings มี model ปกติ (ไม่มี [1m]) → window คง 200k
  const ws11 = workspace("ws11", JSON.stringify({ model: "claude-fable-5" }));
  const f11 = buildReport(fixture("f11", [asstAt(ws11, "u1", "m1", "claude-fable-5", 150_000)]), home);
  check("F11 config ไม่มี [1m] → window 200k", f11.current.window === 200_000, `${f11.current.window.toLocaleString()}`);

  // F12: settings เสีย (JSON parse ไม่ได้) → ข้ามทั้ง chain ไม่ throw → fallback heuristic sticky เดิม
  //      (peak 250k > base + โมเดล 1M-capable → 1M แม้เทิร์นล่าสุดตกลงมา 100k)
  const ws12 = workspace("ws12", "{ broken json !!!");
  const f12 = buildReport(fixture("f12", [
    asstAt(ws12, "u1", "m1", "claude-fable-5", 250_000),
    asstAt(ws12, "u2", "m2", "claude-fable-5", 100_000),
  ]), home);
  check("F12 settings เสีย → heuristic sticky ยังทำงาน (1M)", f12.current.window === 1_000_000, `${f12.current.window.toLocaleString()}`);

  // F12b: ไม่มี settings เลย + ไม่เคยเกิน base → พฤติกรรมเดิม = 200k
  const ws12b = workspace("ws12b");
  const f12b = buildReport(fixture("f12b", [asstAt(ws12b, "u1", "m1", "claude-fable-5", 150_000)]), home);
  check("F12b ไม่มี settings → fallback เดิม (200k)", f12b.current.window === 200_000, `${f12b.current.window.toLocaleString()}`);

  // F13: settings.local.json (ไม่มี [1m]) ต้อง override settings.json (มี [1m]) → 200k (พิสูจน์ priority)
  const ws13 = workspace("ws13", JSON.stringify({ model: "claude-fable-5[1m]" }), JSON.stringify({ model: "claude-fable-5" }));
  const f13 = buildReport(fixture("f13", [asstAt(ws13, "u1", "m1", "claude-fable-5", 150_000)]), home);
  check("F13 settings.local override settings → 200k", f13.current.window === 200_000, `${f13.current.window.toLocaleString()}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// ---------- ส่วนที่ 2: smoke กับ session จริงของโปรเจกต์นี้ (ถ้ามี — ไม่ผูกเลขเฉพาะของใคร) ----------
const projectDir = findProjectDir(process.cwd());
if (!projectDir) {
  console.log("\n⚠️  ไม่พบ transcript ของโปรเจกต์นี้ใน ~/.claude/projects — ข้าม smoke test");
} else {
  const sessions = listSessions(projectDir);
  console.log(`\n=== smoke: latest session (listSessions: ${sessions.length}) ===`);
  if (sessions.length) {
    const r = buildReport(join(projectDir, sessions[0].sessionId + ".jsonl"));
    console.log(`  ${r.current.model}  ${r.current.occupancy.toLocaleString()} / ${r.current.window.toLocaleString()} = ${r.current.percent.toFixed(1)}%${r.current.estimated ? " (~est)" : ""}`);
    console.log(`  peak=${r.peak.toLocaleString()}  timeline=${r.timeline.length} pts  subagents=${r.subagents.length}  compactions=${r.compactions.length}`);
    check("model เป็น string", typeof r.current.model === "string" && r.current.model.length > 0, r.current.model);
    check("occupancy ≥ 0", r.current.occupancy >= 0, `${r.current.occupancy}`);
    check("window > 0", r.current.window > 0, `${r.current.window.toLocaleString()}`);
    check("percent อยู่ในช่วง 0..100", r.current.percent >= 0 && r.current.percent <= 100, `${r.current.percent.toFixed(1)}%`);
    check("timeline เป็น array", Array.isArray(r.timeline), `${r.timeline.length} pts`);
    check("subagent percent อยู่ในช่วง", r.subagents.every((s) => s.percent >= 0 && s.percent <= 100), `${r.subagents.length} ตัว`);
  }
}

// ---------- ส่วนที่ 3: ground-truth (optional ผ่าน env — ไม่ hardcode path/เลขส่วนตัว) ----------
const compactFile = process.env.VERIFY_COMPACT_JSONL;
if (compactFile) {
  const r2 = buildReport(compactFile);
  console.log(`\n=== ground-truth (${compactFile}) ===`);
  console.log(`  current: ${r2.current.model}  ${r2.current.occupancy.toLocaleString()} / ${r2.current.window.toLocaleString()} = ${r2.current.percent.toFixed(1)}%${r2.current.estimated ? " (~est)" : ""}`);
  for (const c of r2.compactions) {
    console.log(`  compact @turn${c.turnIndex} trigger=${c.trigger} ${c.preTokens.toLocaleString()} → ${c.postTokens.toLocaleString()}`);
  }
  check("detect compaction ≥ 1", r2.compactions.length >= 1, `${r2.compactions.length} ครั้ง`);
  // ใช้ some ไม่ใช่ every — ข้อมูลจริงมีเคส /compact ตอน context เล็กมากแล้ว summary ใหญ่กว่าเดิม
  // (เช่น preTokens 5,941 → postTokens 5,995) ซึ่งเป็น compaction จริง ไม่ใช่ bug
  check("มี event ที่ preTokens > postTokens (context หดจริง)", r2.compactions.some((c) => c.preTokens > c.postTokens), "ok");

  const env = process.env;
  if (env.VERIFY_EXPECT_COMPACTIONS)
    check("จำนวน compaction ตรงคาด", r2.compactions.length === Number(env.VERIFY_EXPECT_COMPACTIONS), `${r2.compactions.length} (คาด ${env.VERIFY_EXPECT_COMPACTIONS})`);
  if (env.VERIFY_EXPECT_TRIGGER)
    check(`ทุก event trigger=${env.VERIFY_EXPECT_TRIGGER}`, r2.compactions.every((c) => c.trigger === env.VERIFY_EXPECT_TRIGGER), r2.compactions.map((c) => c.trigger).join(","));
  if (env.VERIFY_EXPECT_FIRST_PRE)
    check("event แรก preTokens ตรงคาด", r2.compactions[0]?.preTokens === Number(env.VERIFY_EXPECT_FIRST_PRE), `${r2.compactions[0]?.preTokens}`);
  if (env.VERIFY_EXPECT_FIRST_POST)
    check("event แรก postTokens ตรงคาด", r2.compactions[0]?.postTokens === Number(env.VERIFY_EXPECT_FIRST_POST), `${r2.compactions[0]?.postTokens}`);
  if (env.VERIFY_EXPECT_OCC)
    check("current.occupancy ตรงคาด", r2.current.occupancy === Number(env.VERIFY_EXPECT_OCC), `${r2.current.occupancy}`);
  if (env.VERIFY_EXPECT_WINDOW)
    check("current.window ตรงคาด", r2.current.window === Number(env.VERIFY_EXPECT_WINDOW), `${r2.current.window}`);
  if (env.VERIFY_EXPECT_PERCENT)
    check("current.percent ≈ ตรงคาด", Math.abs(r2.current.percent - Number(env.VERIFY_EXPECT_PERCENT)) < 0.1, `${r2.current.percent.toFixed(2)}`);
} else {
  console.log("\n(ข้าม ground-truth test — ตั้ง env VERIFY_COMPACT_JSONL=<path .jsonl ที่เคย compact> เพื่อทดสอบ)");
}

console.log(`\n${fail === 0 ? "🎉 PASS" : "⚠️ FAIL"} — ผ่าน ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
