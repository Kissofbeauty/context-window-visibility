# Context Window Visibility

VS Code extension ที่ทำให้ **มองเห็นการใช้ context window ของ Claude Code** ได้แบบ real-time — ตอบ 3 คำถาม: ใช้ context ไปกี่ %, ประวัติโต/หดยังไง, และ compact เกิดตอนไหน

อ่านจากไฟล์ transcript `.jsonl` ที่ `~/.claude/projects/<project>/` แบบ **read-only** (ไม่แตะ/แก้ไฟล์ของ Claude Code)

> ต้องเป็นผู้ใช้ **Claude Code** (มีโฟลเดอร์ `~/.claude/projects/`) — ถ้าโปรเจกต์ไม่เคยใช้ Claude Code จะแสดง `—`

## ✨ Features
- **Status bar** — โชว์ `% context` ของ session ที่ active แบบ live (อัปเดตเมื่อ transcript เปลี่ยน) + สีเตือนที่ 75% / 90%
- **Panel** — gauge %, กราฟประวัติ context ตามเทิร์น, จุดที่เกิด **compact**, **subagent tree** (context ของแต่ละ subagent), ชื่อ session
- ดู/สลับได้ทุก session ในโปรเจกต์
- ธีม Claude (สีส้ม) + pixel sprite ขยับตาม % context

## 📦 Installation

### ความต้องการ
- [Node.js](https://nodejs.org/) 18+ และ npm
- VS Code 1.85+
- ใช้ Claude Code อยู่ (มี `~/.claude/projects/`)

### ติดตั้งจาก source (clone repo)
```bash
git clone <repo-url>
cd Context-window-visibility
npm install
npm run build          # bundle → dist/extension.cjs
```

จากนั้นเลือกวิธีติดตั้ง 1 ใน 2:

**ทางที่ 1 — package เป็น .vsix แล้วติดตั้ง (ใช้งานจริง)**
```bash
npm run package        # ได้ context-window-visibility-<version>.vsix
code --install-extension context-window-visibility-*.vsix
```
หรือใน VS Code: `Extensions` (Ctrl+Shift+X) → `···` → **Install from VSIX…**

> หลังติดตั้ง: **Reload Window** (Ctrl+Shift+P → "Developer: Reload Window")

**ทางที่ 2 — รันแบบ dev (ทดสอบ/แก้โค้ด)**
- เปิดโฟลเดอร์นี้ใน VS Code → กด **F5** → เปิด Extension Development Host
- เปิดโฟลเดอร์โปรเจกต์ที่เคยใช้ Claude Code ในหน้าต่างนั้น

## 🚀 Usage
- มองมุม **ขวาล่าง** → เห็น `<icon> 42% · opus-4-8` · hover ดูรายละเอียด · คลิกเปิด panel
- Command Palette (Ctrl+Shift+P):
  - `Context Window: เปิด Panel`
  - `Context Window: เลือก Session`
  - `Context Window: Refresh`

## 🛠 Development
```bash
npm run verify:core    # ทดสอบ core logic กับข้อมูลจริง
npm run watch          # esbuild watch mode
npm run build          # bundle
npm run package        # สร้าง .vsix
```

โครงสร้าง:
- `src/core/**` — pure logic (parse jsonl, occupancy, compaction, subagents) — **ไม่ผูก VS Code API** เทสได้แยก
- `src/extension.ts` — activation, status bar, FileSystemWatcher, webview panel
- `media/**` — webview (HTML/CSS/JS + uPlot + icon)

## 🔒 Privacy & Safety
- **อ่านอย่างเดียว** — ไม่เขียน/แก้ไฟล์ใด ๆ ใน `~/.claude/`
- **ไม่ส่งข้อมูลออกนอกเครื่อง** — ไม่มี network call
- ไม่ commit transcript (`*.jsonl`) เข้า repo (กันไว้ใน `.gitignore`)

## License
MIT (TODO: เพิ่มไฟล์ LICENSE)
