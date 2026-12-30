# BMS – Secure Student Marks Management System

*Every Mark Matters. Every Change Is Verified. Every Result Is Trusted.*

A full-stack, tamper-evident academic records and examination management platform with role-based access control, cryptographic SHA-256 marks hashing, hash-chained append-only audit logs, Ed25519 digital signatures, official QR-verifiable PDF marksheets, Gmail SMTP password reset support, Firebase Auth & Firestore integration, and a free Editable Layered SVG Studio.

## Technology Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide Icons, jsPDF, QRCode, DOMPurify
- **Backend:** Express.js, TypeScript, Zod validation, Nodemailer (Gmail SMTP), Node `crypto` (SHA-256, Ed25519, `scrypt`, HMAC-SHA256)
- **Cloud & Auth:** Firebase Authentication (Google Sign-In) & Cloud Firestore (hardened `firestore.rules` + `firebase-blueprint.json`)
- **SVG Studio:** Built-in zero-paid-key layered SVG editor with `<g>` layer toggling, reordering, live `<text>` editing, recoloring, DOMPurify sanitization, `.svg` import/export, and optional free-tier Gemini draft helper

## Development-Only Demo Accounts

All four portals include clearly marked **Quick Demo** access on the landing page and sign-in dialog (password: `Demo@2026`):

| Role | Identifier | Email | MFA Code (Demo) |
| --- | --- | --- | --- |
| Student | `1BM22CS042` | `aarav.sharma@bms-demo.edu` | — |
| Teacher / Faculty | `FAC-104` | `prof.meera@bms-demo.edu` | — |
| Administrator | `ADM-002` | `rajesh.admin@bms-demo.edu` | `482910` |
| Controller of Examinations (COE) | `COE-001` | `coe@bms-demo.edu` | `739204` |

> **Important:** Demo accounts are strictly for development and review. Disable or replace them before production deployment.

## Gmail SMTP Password Reset Configuration

Set these variables securely in **Settings > Secrets** (never commit credentials to source code):

```env
SMTP_HOST="smtp.gmail.com"
SMTP_PORT="465"
SMTP_USER="your-gmail@gmail.com"
SMTP_PASS="your-16-character-google-app-password"
SMTP_FROM_NAME="BMS Examination Cell"
```

When `SMTP_USER` and `SMTP_PASS` are configured, the Forgot Password flow sends single-use, 30-minute reset links via Gmail SMTP. If not yet configured, the dialog clearly notes setup is needed and displays a single-use test token so the flow remains testable end-to-end.

## Security & Integrity Architecture

- **Password hashing:** `crypto.scryptSync` with per-user random salt and `timingSafeEqual` verification.
- **Sessions:** HMAC-SHA256 signed `Authorization: Bearer` tokens held strictly in JS memory (never stored in `localStorage` or `sessionStorage`), with logout revocation.
- **Tamper evidence vs immutability:** BMS computes deterministic SHA-256 hashes over finalized marks records, chains every audit log entry to the prior entry's hash, and signs result publications with an Ed25519 asymmetric keypair. These mechanisms reliably detect unauthorized modification or deletion; BMS does **not** claim blockchain decentralization or absolute physical immutability.
- **SVG safety:** Every imported, edited, or applied SVG crest/seal is sanitized with `DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true } })` prior to mounting.

## Known Limitations

- Academic state on the Express server persists atomically to `data/bms-store.json` in this starter deployment; for high-concurrency multi-instance university production, back the repository layer with PostgreSQL/Cloud SQL and a hardware KMS for persistent Ed25519 signing keys.
- The per-process Ed25519 keypair is generated in server memory on boot.
- Email-based password resets require valid Gmail App Password secrets (`SMTP_USER`, `SMTP_PASS`).

## Verification Commands

```bash
npx --yes tsx --test src/utils/academic.test.ts server/crypto.test.ts
npm run lint
npm run build
```
