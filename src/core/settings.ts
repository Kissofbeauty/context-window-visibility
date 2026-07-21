import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

// อ่าน configured model จาก settings chain ของ Claude Code (อ่านอย่างเดียว — R4)
// ที่มา: transcript .jsonl ไม่มี field บอกโหมด [1m] — Claude Code ตัดสิน window จาก config
// เช่น ~/.claude/settings.json มี "model": "claude-fable-5[1m]" (top-level key `model`)

// อ่านค่า model จาก settings ไฟล์เดียว — ไฟล์ไม่มี/อ่านไม่ได้/JSON เสีย = null (ห้าม throw)
function readModelFrom(path: string): string | null {
  try {
    const j = JSON.parse(readFileSync(path, "utf-8"));
    const m = j?.model;
    return typeof m === "string" && m ? m : null;
  } catch {
    return null; // ไฟล์เสีย/ไม่มี → ข้ามไปตัวถัดไปใน chain
  }
}

// settings chain ตาม priority ของ Claude Code — ไฟล์แรกที่มี key `model` ชนะ:
//   <workspace>/.claude/settings.local.json → <workspace>/.claude/settings.json → ~/.claude/settings.json
// homeDir เป็น optional สำหรับ inject ตอนเทส (verify.ts) — กัน fixture ไปอ่าน
// ~/.claude/settings.json จริงของ user แล้วผลเทสไม่ deterministic
export function readConfiguredModel(workspacePath: string | null, homeDir?: string): string | null {
  const chain: string[] = [];
  if (workspacePath) {
    chain.push(join(workspacePath, ".claude", "settings.local.json"));
    chain.push(join(workspacePath, ".claude", "settings.json"));
  }
  chain.push(join(homeDir ?? homedir(), ".claude", "settings.json"));

  for (const p of chain) {
    const m = readModelFrom(p);
    if (m) return m;
  }
  return null;
}
