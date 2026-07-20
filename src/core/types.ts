// Public types — "สัญญา interface" ที่ webview/extension จะ consume (ดู implementation-plan.md)

export interface Usage {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}

export interface UsageStats {
  model: string;
  occupancy: number; // input + cache_creation + cache_read
  window: number;
  percent: number;
  // true = ค่าประมาณ (เพิ่ง compact ยังไม่มีเทิร์นใหม่ → ใช้ postTokens จาก compactMetadata แทน)
  // UI ควรแสดงให้รู้ว่าเป็นค่าประมาณ เช่น ใส่ ~ นำหน้า
  estimated?: boolean;
}

export interface TimelinePoint {
  turn: number;
  ts: string;
  occupancy: number;
}

export interface CompactionEvent {
  turnIndex: number;
  trigger: "auto" | "manual";
  preTokens: number;
  postTokens: number;
}

export interface SubagentInfo {
  agentType: string;
  description: string;
  toolUseId: string;
  model: string;
  occupancy: number;
  window: number;
  percent: number;
}

export interface SessionReport {
  sessionId: string;
  title: string; // ชื่อที่ Claude Code ตั้งให้ (จาก ai-title) — ว่างถ้ายังไม่มี
  current: UsageStats; // เทิร์น assistant ล่าสุด
  peak: number;
  timeline: TimelinePoint[];
  compactions: CompactionEvent[];
  subagents: SubagentInfo[];
}

export interface SessionMeta {
  sessionId: string;
  title: string;
  mtime: number;
}
