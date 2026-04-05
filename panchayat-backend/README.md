# 🏛️ Gram Panchayat Backend API

AI-powered backend for Gram Panchayat portal — voice complaints, AI chatbot, rule book, budget transparency.

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Setup environment
cp .env.example .env
# Fill in your values in .env

# 3. Push database schema
npx prisma db push

# 4. Seed sample data
npm run db:seed

# 5. Start development server
npm run dev
```

---

## API Reference

Base URL: `http://localhost:3000/api/v1`

All protected routes require: `Authorization: Bearer <token>`

---

### 🔐 Authentication

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/auth/send-otp` | Send OTP to phone | Public |
| POST | `/auth/verify-otp` | Verify OTP → get token | Public |
| POST | `/auth/update-profile` | Update name/ward | Required |
| POST | `/auth/logout` | Invalidate session | Required |

**Login Flow:**
```
POST /auth/send-otp    → { phone: "9876543210" }
POST /auth/verify-otp  → { phone, otp, panchayatId } → { token, user }
```

---

### 📢 Complaints (Shikayat)

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/complaints` | Submit complaint (text/voice/image) | Nagrik |
| GET | `/complaints` | List complaints | Required |
| GET | `/complaints/track/:trackingId` | Public status tracking | Public |
| GET | `/complaints/:id` | Complaint detail | Required |
| PATCH | `/complaints/:id/status` | Update status | Official |
| POST | `/complaints/:id/comments` | Add comment | Required |

**Submit voice complaint:**
```
POST /complaints (multipart/form-data)
Fields:
  - description: "Nali ka paani sadak pe aa raha hai"
  - category: NALI
  - priority: 2
  - audio: <audio file>        ← voice recording
  - images: <image files>      ← optional photos
  - transcriptHindi: "..."     ← from Web Speech API
  - wardId: "ward_id"
  - latitude, longitude        ← optional GPS

Response: { trackingId: "GPC-2024-000042", ... }
```

**Categories:** `SADAK | PAANI | BIJLI | NALI | SAFAI | RATION | AAWAAS | SHIKSHA | SWASTHYA | ANYA`

**Priority:** `1=Low | 2=Medium | 3=High | 4=Emergency`

---

### 🤖 AI Chatbot

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/ai/chat` | Ask AI question | Required |
| POST | `/ai/chat/stream` | Streaming AI response | Required |
| POST | `/ai/transcribe` | Audio → Hindi text | Required |
| POST | `/ai/translate` | Hindi → English | Required |
| POST | `/ai/chat/feedback` | Rate AI response | Required |
| GET | `/ai/stats` | Chat analytics | Official |

**Chat request:**
```json
POST /ai/chat
{
  "message": "Gym kitne baje tak khula rehta hai?",
  "sessionId": "user-session-123",
  "language": "hi"
}

Response:
{
  "answer": "Gym subah 5:30 se 9:00 aur shaam 4:00 se raat 9:00 tak khula rehta hai.",
  "sessionId": "user-session-123"
}
```

**Streaming (for real-time typing effect):**
```
POST /ai/chat/stream
Response: Server-Sent Events
data: {"text": "Gym "}
data: {"text": "subah "}
data: [DONE]
```

---

### 📚 Rule Book (Documents)

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/documents` | Upload document | Secretary+ |
| GET | `/documents` | List documents | Required |
| DELETE | `/documents/:id` | Deactivate | Secretary+ |
| PATCH | `/documents/:id/toggle` | Active/inactive | Secretary+ |

**Upload:**
```
POST /documents (multipart/form-data)
Fields:
  - file: <PDF/DOCX/TXT>
  - title: "Gym & Community Center Rules"
  - titleHindi: "जिम और कम्युनिटी सेंटर नियम"
  - type: RULE_BOOK
```

**Document Types:** `RULE_BOOK | SCHEME_INFO | BUDGET | MEETING_MINUTES | NOTICE | CIRCULAR | TENDER | OTHER`

---

### 📋 Notices

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/notices?panchayatId=` | Public notices | Public |
| POST | `/notices` | Create notice | Official |

---

### 💰 Budget Transparency

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/budget?panchayatId=&year=` | Budget data | Public |

---

### 🏡 Schemes (Yojana)

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/schemes?panchayatId=` | List schemes | Public |
| POST | `/schemes/:id/apply` | Apply for scheme | Nagrik |
| GET | `/schemes/my-applications` | My applications | Required |

---

### 💵 Tax

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/tax/my` | My tax dues | Nagrik |
| POST | `/tax/:id/pay` | Record payment | Nagrik |

---

### 📊 Dashboard

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/dashboard` | Full stats | Official |

---

### 🔔 Notifications

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/notifications` | My notifications | Required |
| PATCH | `/notifications/read-all` | Mark all read | Required |

---

## Roles & Permissions

| Role | Can Do |
|------|--------|
| `NAGRIK` | Submit complaints, chat AI, apply schemes, view own data |
| `WARD_MEMBER` | All nagrik + view ward complaints |
| `SECRETARY` | All + update complaint status, upload documents, create notices |
| `SARPANCH` | All + budget management, scheme creation |
| `ADMIN` | Everything |

---

## Tech Stack

| Layer | Technology | Why |
|-------|-----------|-----|
| Runtime | Node.js + Express | Fast, easy deployment |
| ORM | Prisma | Type-safe, auto migrations |
| Database | PostgreSQL | Reliable, JSON support |
| AI | Anthropic Claude | Best Hindi understanding |
| File Storage | Cloudinary | Free tier, easy |
| SMS | MSG91 | India-specific, cheap |
| Voice | Web Speech API | No cost, browser-native |
| Auth | JWT + OTP | Phone-based, no passwords |
| Hosting | Railway / Render | Free tier available |

---

## Free Tier Costs

| Service | Free Tier | Cost After |
|---------|-----------|------------|
| Neon DB | 512MB storage | $19/mo |
| Cloudinary | 25GB storage | $99/mo |
| Railway | $5/mo credit | Pay as go |
| MSG91 | 100 free SMS | Rs. 0.18/SMS |
| Anthropic | $5 credit | ~$0.003/query |

**Total monthly cost for small panchayat: ~₹500-1000/month**
