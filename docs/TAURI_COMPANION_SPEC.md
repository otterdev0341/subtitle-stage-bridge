# Live Relay — Rust + Tauri Audio Companion App Specification

เอกสารนี้เป็นคู่มือออกแบบและสัญญา API (Request / Response + Realtime Signaling + WebRTC Protocol) สำหรับทีมที่จะพัฒนาแอปพลิเคชันขนาดเล็กด้วย **Rust + Tauri v2** เพื่อรับสัญญาณเสียงจากเครื่อง (Audio Input / Audio Interface / Virtual Loopback) ส่งเข้าห้อง Live Relay แบบทำงานเบื้องหลังได้ตลอดเวลา **แม้ผู้ใช้จะสลับแท็บหรือสลับหน้าต่างใน Chrome**

---

## 1. ภาพรวมสถาปัตยกรรม (Architecture & Lovable Safety)

- **ไม่กระทบ Lovable:** ฝั่งเว็บ (Lovable) ใช้ตาราง `rooms`, `room_secrets` และช่องสัญญาณ `room-mic-${signaling_key}` ที่มีอยู่แล้ว 100% ไม่มีการแก้ schema ฐานข้อมูล
- **เชื่อมต่อเข้า Control Room / Meeting Mode อัตโนมัติ:** แอป Tauri ทำหน้าที่เหมือน **Remote Mic** ที่ส่งเสียงเข้าช่อง `room-mic-${signaling_key}` เมื่อเชื่อมต่อแล้ว ชื่ออุปกรณ์จาก Tauri จะไปขึ้นในช่อง **“แหล่งเสียง” (`GeminiDock`)** บนเว็บทันที

```mermaid
sequenceDiagram
    participant Tauri as Rust/Tauri Panel (cpal)
    participant API as POST /api/companion/mic-session
    participant RT as Supabase Realtime (room-mic-<key>)
    participant Web as Control Room / GeminiDock

    Tauri->>API: { roomId, pin, deviceName, channelIndex }
    API-->>Tauri: 200 { signalingKey, realtimeWsUrl, phoenixTopic, iceServers }
    Tauri->>RT: phx_join(realtime:room-mic-<key>)
    loop Every 4s (Announce)
        Tauri->>RT: broadcast event="mic" { action:"mic", from:micId, name }
    end
    Web->>RT: broadcast event="mic" { action:"offer", from:webId, to:micId, sdp }
    Tauri->>RT: broadcast event="mic" { action:"answer", from:micId, to:webId, sdp }
    Tauri<-->Web: WebRTC ICE Candidates + Opus Audio Track (48kHz Mono)
    Note over Tauri,Web: เสียงไหลต่อเนื่องแม้สลับแท็บ Chrome หรือเปิดหน้าต่าง Presenter
```

---

## 2. HTTP API Contract (ฝั่งเซิร์ฟเวอร์เตรียมไว้ให้แล้ว)

### Endpoint
`POST {BASE_URL}/api/companion/mic-session`
(รองรับ `OPTIONS` CORS Preflight สำหรับ `tauri://localhost` และ `http://tauri.localhost`)

### Request Headers
```http
Content-Type: application/json
X-Companion-Version: 1.0.0
```

### Request Body (JSON)
```json
{
  "roomId": "11111111-1111-4111-8111-111111111111",
  "pin": "482910",
  "deviceName": "MacBook Pro · Channel 1",
  "channelIndex": 0
}
```

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `roomId` | `string (UUID)` | Yes | รหัสห้องของ Live Relay |
| `pin` | `string` | Yes | รหัส PIN ของห้อง (เจ้าของห้องต้องปิดโหมดบังคับล็อกอินเพื่อเปิดใช้ PIN) |
| `deviceName` | `string` (1–80) | No | ชื่อที่จะแสดงใน dropdown แหล่งเสียงบนหน้าเว็บ |
| `channelIndex` | `integer` (0–31) | No | หมายเลขแชนเนลเสียงที่เลือก (สำหรับ logging/display) |

### Success Response — `200 OK`
```json
{
  "ok": true,
  "roomId": "11111111-1111-4111-8111-111111111111",
  "roomName": "งานสัมมนาประจำปี",
  "grant": "signed-session-grant...",
  "signalingKey": "9b2f7c1e-...",
  "channel": "room-mic-9b2f7c1e-...",
  "phoenixTopic": "realtime:room-mic-9b2f7c1e-...",
  "supabaseUrl": "https://xxxx.supabase.co",
  "supabaseAnonKey": "eyJhbGciOi...",
  "realtimeWsUrl": "wss://xxxx.supabase.co/realtime/v1/websocket?apikey=...&vsn=1.0.0",
  "iceServers": [
    { "urls": "stun:stun.l.google.com:19302" }
  ],
  "audioSpec": {
    "codec": "opus",
    "sampleRate": 48000,
    "channels": 1,
    "frameDurationMs": 20
  },
  "heartbeatMs": 25000,
  "announceMs": 4000,
  "staleTimeoutMs": 15000
}
```

### Error Responses

| HTTP Status | `code` | Meaning / UI Handling |
| :--- | :--- | :--- |
| `400` | `INVALID_REQUEST` / `INVALID_JSON` | รูปแบบ `roomId` (ต้องเป็น UUID) หรือ `pin` ไม่ถูกต้อง |
| `401` | `WRONG_PIN` | รหัส PIN ผิด (ผิดครบ 5 ครั้งจะถูกล็อก 5 นาที) |
| `403` | `ROOM_CLOSED` | เจ้าของห้องปิดห้องอยู่ — หยุดส่งเสียงและแจ้งผู้ใช้ |
| `403` | `LOGIN_REQUIRED` | ห้องนี้ยังไม่ได้เปิดโหมดเข้าด้วย PIN — แจ้งให้เจ้าของเปิดในแท็บลิงก์ |
| `404` | `ROOM_NOT_FOUND` | ไม่พบรหัสห้องนี้ |
| `429` | `PIN_LOCKED` | ใส่ PIN ผิดครบโควตา ถูกล็อก 5 นาที (มี `lockedUntil`) |
| `500` | `SERVER_MISCONFIGURED` / `INTERNAL_ERROR` | ข้อผิดพลาดฝั่งเซิร์ฟเวอร์ |

---

## 3. Realtime Signaling Protocol (Supabase Realtime Phoenix WS)

แอป Tauri เชื่อมต่อ WebSocket ไปที่ `realtimeWsUrl` ที่ได้จาก API ด้านบน:

### 3.1 Join Channel (`phx_join`)
```json
{
  "topic": "realtime:room-mic-<signalingKey>",
  "event": "phx_join",
  "payload": {
    "config": {
      "broadcast": { "self": false, "ack": false }
    }
  },
  "ref": "1"
}
```

### 3.2 Heartbeat (ทุก `25000ms` ตาม `heartbeatMs`)
```json
{
  "topic": "phoenix",
  "event": "heartbeat",
  "payload": {},
  "ref": "2"
}
```

### 3.3 Broadcast Messages (`event: "broadcast"`)
ข้อความทั้งหมดส่งในรูปแบบ:
```json
{
  "topic": "realtime:room-mic-<signalingKey>",
  "event": "broadcast",
  "payload": {
    "type": "broadcast",
    "event": "mic",
    "payload": { "...MicMessage..." }
  },
  "ref": "3"
}
```

#### โครงสร้าง `MicMessage` (ต้องตรงกับ `src/lib/remote-mic.ts`)
```ts
type MicMessage = {
  action: "listen" | "mic" | "offer" | "answer" | "candidate" | "bye";
  from: string;          // UUID ของผู้ส่ง (Tauri สร้าง 1 ครั้งต่อ session)
  to?: string;           // UUID ปลายทาง (บังคับสำหรับ offer / answer / candidate)
  name?: string;         // ชื่ออุปกรณ์ที่โชว์บนหน้า Control Room
  kind?: "tauri" | "presenter" | "mobile" | "web"; // แนะนำส่ง "tauri" เพื่อให้หน้า Control แสดงป้าย [ผ่าน Tauri App]
  sdp?: { type: "offer" | "answer"; sdp: string };
  candidate?: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null };
};
```

#### ลำดับการส่ง-รับสัญญาณ (State Machine)
1. **เมื่อ Join สำเร็จ:** ส่ง `{ action: "mic", from: micId, name: deviceName }` ทันที และส่งซ้ำทุก `4000ms` (และตอบกลับทันทีทุกครั้งที่ได้รับ `action: "listen"` จากฝั่งเว็บ)
2. **เมื่อได้รับ `action: "offer"` ที่ `to === micId`:**
   - สร้าง `RTCPeerConnection` พร้อม `iceServers`
   - แนบ Audio Track (Opus 48kHz Mono จาก `cpal`)
   - `setRemoteDescription(offer)` → `createAnswer()` → `setLocalDescription(answer)`
   - ส่ง `{ action: "answer", from: micId, to: msg.from, sdp: answer }`
3. **ICE Candidates:** ส่ง `{ action: "candidate", from: micId, to: peerId, candidate }` เมื่อพบ candidate ใหม่ และ `addIceCandidate` เมื่อได้รับจากฝั่งเว็บ
4. **เมื่อผู้ใช้กดหยุด / ปิดแอป:** ส่ง `{ action: "bye", from: micId }` และปิดทุก `RTCPeerConnection`

---

## 4. แนวทางการพัฒนา Rust + Tauri v2 (Recommended Implementation)

### Crates หลักฝั่ง Rust (`src-tauri/Cargo.toml`)
- `tauri = "2"` (พร้อม `tray-icon` เพื่อให้พับลง Menu Bar / System Tray ได้)
- `cpal = "0.15"` — อ่านรายการ Audio Input Devices และดึง raw PCM จากแชนเนลที่เลือกได้โดยตรง (macOS CoreAudio / Windows WASAPI)
- `rubato` — resample จาก sample rate ของเครื่อง (44.1kHz / 48kHz / 96kHz) → **48kHz Mono**
- `reqwest` (JSON) — เรียก `POST /api/companion/mic-session`
- **ทางเลือกการส่ง WebRTC (เลือก 1 แบบ):**
  - **Option A (Pure Rust — แนะนำสำหรับเสถียรภาพสูงสุด):** ใช้ `tokio-tungstenite` + `webrtc` (`webrtc-rs`) + `opus` เข้ารหัส PCM จาก `cpal` เป็น Opus 20ms frame ส่งตรงใน Rust thread (ไม่พึ่ง WebView เลย กิน RAM ต่ำมาก)
  - **Option B (Hybrid เร็วที่สุดในการสร้าง):** จับเสียงใน Rust (`cpal`) แล้วส่ง PCM chunk ผ่าน Tauri Channel (`tauri::ipc::Channel`) เข้า WebView `AudioWorklet` + `RTCPeerConnection` (ใช้โค้ด WebRTC มาตรฐานของเบราว์เซอร์ได้ทันที และไม่ถูก Chrome throttle เพราะเป็นแอป Tauri แยก process)

### Tauri Commands ที่ควรมี
1. `list_audio_inputs() -> Vec<AudioDeviceInfo>`
   - คืนค่า `{ id, name, channels, defaultSampleRate, isDefault }` เพื่อเลือกอุปกรณ์ + เลือกแชนเนล (`Mono Mix`, `Ch 1`, `Ch 2`, …)
2. `start_streaming(config: StreamConfig) -> Result<SessionStatus, String>`
   - รับ `{ serverUrl, roomId, pin, deviceId, channelMode, deviceName }`
   - เรียก `/api/companion/mic-session` → เปิด `cpal` stream → เชื่อม Realtime + WebRTC
3. `stop_streaming() -> Result<(), String>`
   - ส่ง `bye`, ปิด WebRTC, หยุด `cpal` stream
4. Event `audio-level` (emit ทุก ~60ms): `{ rms: f32, peak: f32, clipping: bool }` สำหรับแถบ VU Meter บนหน้า Panel

---

## 5. UI / UX Spec สำหรับ Compact Panel (340 × 460 px)

ออกแบบเป็น **Floating Always-on-Top Panel** โทน **Curved Liquid Glass · Petal Rose & Pandan Green** ให้เข้าชุดกับเว็บ:
1. **Header:** โลโก้ `live relay · mic`, ปุ่ม Pin Always-on-Top, ปุ่มพับลง Tray
2. **Audio Input Section:**
   - Dropdown เลือก **อุปกรณ์เสียง (Audio Input)** เช่น Built-in Mic, BlackHole 2ch, Focusrite Scarlett
   - Dropdown เลือก **Audio Channel** (`Mono Mix (All)`, `Channel 1 (L)`, `Channel 2 (R)`, `Channel 3`, …)
   - แถบ **VU Level Meter** แบบเรียลไทม์ (เขียวใบเตย → แดงเมื่อ clip)
3. **Room Connection Section:**
   - ช่องกรอก **Room ID** (รองรับวางทั้ง UUID หรือวางลิงก์ห้องแล้วดึง UUID ให้อัตโนมัติ)
   - ช่องกรอก **PIN 6 หลัก**
   - ช่องตั้งชื่ออุปกรณ์ (ค่าเริ่มต้น เช่น `MacBook Pro · Tauri Mic`)
4. **Action & Status:**
   - ปุ่มหลัก **`เริ่มส่งเสียงเข้าห้อง`** / **`หยุดส่งเสียง`**
   - สถานะชัดเจน: `พร้อมเชื่อมต่อ` · `กำลังเชื่อมต่อ…` · `● กำลังส่งเสียงเข้าห้อง [ชื่อห้อง]` · `ห้องถูกปิด / PIN ผิด`
   - จดจำค่า `serverUrl`, `deviceId`, `channelMode`, `deviceName` ล่าสุดไว้ใน local store ของ Tauri

---

## 6. Security & Lifecycle Rules
- **ห้ามเก็บ `GEMINI_API_KEY` หรือ `SUPABASE_SERVICE_ROLE_KEY` ในแอป Tauri เด็ดขาด** — แอปใช้แค่ `roomId` + `pin` แลก `signalingKey` ชั่วคราวจาก `/api/companion/mic-session`
- เมื่อเจ้าของห้องปิดห้อง (`rooms.is_open = false`) `signaling_key` จะถูก rotate อัตโนมัติ ทำให้ session เก่าหลุดและต้องขอ PIN ใหม่เมื่อเปิดห้องครั้งถัดไป
- หาก WebSocket หลุด ให้ทำ exponential backoff reconnect (สูงสุด 5 ครั้ง) และถ้า reconnect ไม่ผ่านให้เรียก `/api/companion/mic-session` ใหม่เพื่อเช็กว่าห้องยังเปิดอยู่หรือไม่
