<!--
  BRAND ASSET SLOT
  Replace the path below with the official ZF logo once provided (SVG preferred).
-->
<p align="left">
  <img src="./brand/zf-logo.svg" alt="ZF logo" height="48">
</p>

# E-Signature Portal — Technical Specification

| Field | Value |
| --- | --- |
| Project | E-Signature Portal (internal codename `esign`) |
| Site | ZF Group — El Salto plant |
| Author | Alan Haziel Aguirre García (Smart Factory) |
| Version | 1.0 (draft) |
| Date | 2026-12-08 |
| Status | Draft for review |
| Stack | Node.js + Express · React + Vite · MongoDB · PM2 on Ubuntu |

---

## Table of contents

1. [Summary](#1-summary)
2. [Context, problem and goals](#2-context-problem-and-goals)
3. [Scope](#3-scope)
4. [Glossary](#4-glossary)
5. [Decisions](#5-decisions)
6. [Architecture](#6-architecture)
7. [Roles and permissions](#7-roles-and-permissions)
8. [Data model](#8-data-model)
9. [Lifecycles and versioning](#9-lifecycles-and-versioning)
10. [Functional requirements](#10-functional-requirements)
11. [Authentication: PIN and Teams codes](#11-authentication-pin-and-teams-codes)
12. [Signing flow](#12-signing-flow)
13. [Saved signature image](#13-saved-signature-image)
14. [Signature placement (anchors)](#14-signature-placement-anchors)
15. [Signature stamp layout](#15-signature-stamp-layout)
16. [QR code specification](#16-qr-code-specification)
17. [Verification page](#17-verification-page)
18. [PDF processing pipeline and integrity](#18-pdf-processing-pipeline-and-integrity)
19. [Integration API (calling apps)](#19-integration-api-calling-apps)
20. [Webhooks](#20-webhooks)
21. [Portal API (frontend ↔ backend)](#21-portal-api-frontend--backend)
22. [Notifications via Power Automate](#22-notifications-via-power-automate)
23. [Storage, backups, retention and deletion](#23-storage-backups-retention-and-deletion)
24. [Security model](#24-security-model)
25. [User interface and ZF branding](#25-user-interface-and-zf-branding)
26. [Legal frame (Mexico)](#26-legal-frame-mexico)
27. [Non-functional requirements](#27-non-functional-requirements)
28. [Deployment (Ubuntu + PM2)](#28-deployment-ubuntu--pm2)
29. [Repository structure](#29-repository-structure)
30. [Testing and acceptance criteria](#30-testing-and-acceptance-criteria)
31. [Build phases](#31-build-phases)
32. [Open items and risks](#32-open-items-and-risks)
33. [References](#33-references)

---

## 1. Summary

The E-Signature Portal replaces hand-signed paper approvals at the El Salto plant. A document (PDF or DOCX) is submitted from the portal or by another plant app through an API. The portal resolves who must sign from its own user and role records. Each signer authenticates with **Z + PIN + a one-time code delivered by Microsoft Teams**, and the system stamps a **QR code plus the signer's saved signature image** at the exact place the document marks. Every signature produces a new immutable PDF version, sealed with a server-side PDF digital signature, and is recorded in an append-only audit trail. Scanning any QR opens a verification page on the plant network showing who signed, with which position, and when.

---

## 2. Context, problem and goals

### 2.1 Current situation

- Documents that need authorization are printed and signed by hand.
- The requester has to physically find each signer.
- No digital alternative exists.

### 2.2 Problems

| # | Problem | Effect |
| --- | --- | --- |
| P1 | Collecting signatures takes a long time | Processes stall waiting for people |
| P2 | Documents do not follow a standard format | Inconsistent records |
| P3 | Hand-signed files look poor (crossed-out text, illegible signatures, low-quality scans) | Weak presentation in audits |
| P4 | No traceability of who signed, when, or with which position | No evidence when questioned |

### 2.3 Goals and success measures

| # | Goal | Measure |
| --- | --- | --- |
| G1 | Remove printing and physical signature collection | 0 printed copies for document types onboarded |
| G2 | Standard placement and appearance of signatures | 100 % of signatures stamped through anchors/templates |
| G3 | Full traceability | Every signature has signer, position snapshot, timestamp, document hash, version and audit entry |
| G4 | Tamper evidence | Any change to a published PDF is detectable (PDF seal + hash on verification page) |
| G5 | Reusable service | At least 2 plant apps integrated through the API by end of pilot |
| G6 | Faster approvals | Median time from request to last signature reduced vs. paper baseline (baseline to be measured in pilot area) |

---

## 3. Scope

### 3.1 In scope (version 1)

- Plant-internal use, single site (El Salto), private server on the plant network.
- Input formats: **PDF** and **DOCX**. Output: **PDF** always.
- Signers: employees with a **Z** registered in the portal.
- Signing from desktop and phone browsers (responsive web; no native app).
- Signature roles resolved by the portal (calling apps name roles, not people).
- Any signing order.
- Single and batch signing.
- Integration API with one API key per calling app, plus webhooks.
- Verification page reachable by anyone on the plant network, without login.
- Admin console: users, positions, areas, signature roles, document types, API apps, deletions, audit.
- Controlled multi-step deletion by admins.

### 3.2 Out of scope (version 1)

- External signers (suppliers, external auditors without a Z).
- Firma electrónica avanzada (per-person certificates such as SAT e.firma).
- NOM-151 constancias de conservación (design leaves a hook; see §26).
- Rejection/decline workflow (a signer who does not agree does not sign).
- Native mobile apps.
- Editing document content inside the portal.
- Multi-plant / multi-tenant operation.

---

## 4. Glossary

| Term | Meaning |
| --- | --- |
| **Z** | ZF employee identifier. Unique per employee. Not secret. |
| **PIN** | 6-digit secret chosen by each user, stored only as an argon2id hash. |
| **OTP / Teams code** | 6-digit one-time code sent to the user's Teams chat via Power Automate; valid 5 minutes. |
| **Document** | One submitted file and all its versions. |
| **Version** | One immutable PDF file of a document. v1 is the prepared original; each signature creates the next version. |
| **Anchor** | A text tag inside the document (e.g. `{{firma:gerente_calidad}}`) that marks where a signature goes. |
| **Signature role** | A named role key (e.g. `gerente_calidad`) mapped by admins to the user who holds it. |
| **Slot** | One requested signature on a document: an anchor + a role + the resolved user. |
| **Signature** | A completed slot: the record of who signed, when, and the resulting version. |
| **Stamp** | The visible box drawn on the page: QR + signature image + text. |
| **Seal** | Server-side PDF digital signature (PAdES) applied to each published version. |
| **Calling app** | Another plant app that uses the Integration API. |
| **Owner** | The user who submitted a document (or the requester named by a calling app). |

---

## 5. Decisions

| # | Topic | Decision |
| --- | --- | --- |
| D1 | Build vs buy | Build in-house |
| D2 | Backend | Node.js (current LTS, 24.x) + Express |
| D3 | Frontend | React + Vite + Tailwind CSS (styles from the ZF Tailwind template, §25.2) |
| D4 | Database | MongoDB |
| D5 | Hosting | Private Ubuntu server, all processes under PM2 |
| D6 | Signing authentication | Z + PIN + Teams one-time code |
| D7 | Teams delivery | Power Automate / Teams Workflows flow called by the backend |
| D8 | Signature image | Drawn or uploaded once in the user profile, reused on every signature |
| D9 | Signers | Only users with a Z registered in the portal |
| D10 | Signer resolution | Portal resolves from users and signature roles; calling apps send role keys only |
| D11 | Order | Any order |
| D12 | Confirmation | One document at a time, or several selected in the inbox and confirmed together |
| D13 | Rejection | None; the signing window has Cancel, which records nothing |
| D14 | Inputs / output | PDF and DOCX in; PDF out |
| D15 | Versioning | Every signature creates a new version |
| D16 | API auth | One API key per calling app |
| D17 | Returning results | Portal download, API download, webhook (with optional file push) |
| D18 | Verification | Anyone on the plant network, no login, metadata only |
| D19 | Storage | Server disk |
| D20 | Retention | Until an admin deletes through the multi-step process |
| D21 | Download access | Owner, signers, admins, and the calling app that created the document |
| D22 | PDF engine | Pure Node: `pdf-lib` (stamping), `pdfjs-dist` (anchor detection), `@signpdf/*` (seal). LibreOffice headless only for DOCX → PDF |
| D23 | Job processing | MongoDB-backed queue (`agenda`), no Redis |

---

## 6. Architecture

### 6.1 Component diagram

```mermaid
flowchart LR
  subgraph Clients
    B[Browser - desktop]
    M[Browser - phone]
    Q[Phone camera - QR scan]
  end

  subgraph CallingApps[Calling plant apps]
    A1[Portal_SolicitudesCC]
    A2[Programa de Auditorías]
    A3[Other apps]
  end

  subgraph Server[Ubuntu server - PM2]
    API[esign-api<br/>Express: Portal API + Integration API<br/>serves React build + verification page]
    W[esign-worker<br/>agenda jobs: convert, prepare, stamp, seal,<br/>webhooks, reminders, purge, audit check]
    LO[LibreOffice headless<br/>DOCX to PDF]
    FS[(File storage<br/>/srv/esign/data)]
    DB[(MongoDB)]
  end

  PA[Power Automate / Teams Workflows]
  T[Microsoft Teams chat]
  BK[(Backup target<br/>NAS / second disk)]

  B --> API
  M --> API
  Q --> API
  A1 -- API key --> API
  A2 -- API key --> API
  A3 -- API key --> API
  API --> DB
  API --> FS
  W --> DB
  W --> FS
  W --> LO
  API -- HTTPS webhook --> PA
  W -- HTTPS webhook --> PA
  PA --> T
  W -- signed webhooks --> A1
  W -- signed webhooks --> A2
  FS -.nightly.-> BK
  DB -.nightly.-> BK
```

### 6.2 Components

| Component | Responsibility | Tech |
| --- | --- | --- |
| `esign-api` | HTTP server: portal REST API, integration API, verification page, static React build, auth, permission checks, enqueue jobs | Express, `helmet`, `express-rate-limit`, `multer`, `zod`, `argon2`, `mongoose` |
| `esign-worker` | Long tasks: DOCX conversion, anchor detection, stamping, sealing, webhook delivery, reminders, expiry, purge, audit-chain check | `agenda`, `pdf-lib`, `pdfjs-dist`, `@signpdf/signpdf`, `@signpdf/placeholder-pdf-lib`, `@signpdf/signer-p12`, `qrcode`, `sharp` |
| Frontend | Portal UI: login, inbox, document viewer, signing modal, profile signature, admin console | React, Vite, Tailwind CSS (ZF template), React Router, TanStack Query, `pdfjs-dist` viewer, `signature_pad` |
| MongoDB | Metadata, audit trail, job queue | MongoDB 8.x (replica set of 1 node to enable transactions) |
| File storage | Originals, PDF versions, signature images | Local disk, `/srv/esign/data` |
| LibreOffice | DOCX → PDF | `soffice --headless --convert-to pdf` |
| Power Automate | Delivers OTPs and notifications to Teams | Teams Workflows flow with webhook trigger |

### 6.3 Why API and worker are separate processes

- DOCX conversion and PDF stamping are CPU-heavy and can take seconds; they must not block HTTP requests.
- A crash in LibreOffice or a malformed PDF cannot take down the API.
- Jobs survive restarts because they live in MongoDB.

### 6.4 Concurrency rule

Signatures on the **same document** are processed strictly one after another. Each document has a `lock` field acquired with an atomic `findOneAndUpdate` (`lock: null → {by, at}`); a lock older than 2 minutes is considered stale and can be taken over. Different documents are processed in parallel (worker concurrency default: 4).

---

## 7. Roles and permissions

### 7.1 Roles and relations

- **Admin** (global): manages users, positions, areas, signature roles, document types, API apps; sees all documents; runs deletions; reads the audit log.
- **User** (global): any active employee with a Z. Can upload documents and sign what is assigned.
- **Owner** (per document): who submitted it, or the requester Z sent by a calling app.
- **Signer** (per document): user resolved to at least one slot of the document.
- **API app**: registered calling app; limited to the document types granted to it and to documents it created.

### 7.2 Permission matrix

| Action | Admin | Owner | Signer | Other user | API app | Anonymous (plant network) |
| --- | --- | --- | --- | --- | --- | --- |
| Upload / create document | ✔ | ✔ | — | ✔ | ✔ (granted types) | ✘ |
| Add slots | ✔ | ✔ | ✘ | ✘ | ✔ (own docs) | ✘ |
| Cancel a pending slot | ✔ | ✔ | ✘ | ✘ | ✔ (own docs) | ✘ |
| Cancel whole document | ✔ | ✔ | ✘ | ✘ | ✔ (own docs) | ✘ |
| Sign a slot | only own slots | only own slots | ✔ own slots | ✘ | ✘ | ✘ |
| View document and versions | ✔ | ✔ | ✔ | ✘ | ✔ (own docs) | ✘ |
| Download any version | ✔ | ✔ | ✔ | ✘ | ✔ (own docs) | ✘ |
| Reassign a pending slot | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ |
| Request deletion | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ |
| Approve deletion | ✔ (not the requester) | ✘ | ✘ | ✘ | ✘ | ✘ |
| Verification page (metadata) | ✔ | ✔ | ✔ | ✔ | — | ✔ |
| Manage users / roles / apps / types | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ |
| Read audit log | ✔ | own docs only | ✘ | ✘ | ✘ | ✘ |

Permission checks run in the API on every request (never only in the UI). A request for a document the caller cannot see returns **404**, not 403, so document IDs cannot be probed.

---

## 8. Data model

All timestamps are stored in **UTC** (`Date`) and shown in `America/Mexico_City`. All `_id` fields are MongoDB `ObjectId` unless stated.

### 8.1 `users`

| Field | Type | Rules |
| --- | --- | --- |
| `z` | string | Required, unique, uppercase, regex `^Z[0-9A-Z]{3,12}$` (confirm real format, §32) |
| `fullName` | string | Required, 3–120 chars |
| `email` | string | Required, corporate domain |
| `teamsUpn` | string | Required; Teams/Entra user principal name used by Power Automate (usually equals email) |
| `positionId` | ObjectId → `positions` | Required |
| `areaId` | ObjectId → `areas` | Required |
| `managerUserId` | ObjectId → `users` | Optional; used by the `@manager` role (§14.6) |
| `globalRole` | enum `admin` \| `user` | Default `user` |
| `pinHash` | string | argon2id hash; `null` until the user sets it |
| `pinFailedCount` | int | Reset on success |
| `pinLockedUntil` | Date \| null | Set after 5 failures |
| `pinChangedAt` | Date | |
| `mustSetPin` | bool | `true` on creation and after admin reset |
| `signatureImage` | object \| null | `{ path, sha256, widthPx, heightPx, source: 'drawn' \| 'uploaded', updatedAt }` |
| `active` | bool | Inactive users cannot log in or be resolved to new slots |
| `createdAt`, `updatedAt` | Date | |

Indexes: `{ z: 1 }` unique, `{ email: 1 }` unique, `{ areaId: 1 }`.

### 8.2 `signatureImages` (history)

Every saved signature image is kept, because old signatures reference it.

| Field | Type |
| --- | --- |
| `userId` | ObjectId |
| `path` | string |
| `sha256` | string |
| `source` | `drawn` \| `uploaded` |
| `createdAt` | Date |

### 8.3 `positions`, `areas`

| Collection | Fields |
| --- | --- |
| `positions` | `code` (unique), `title` (e.g. "Gerente de Calidad"), `areaId`, `active` |
| `areas` | `code` (unique), `name` (e.g. "Calidad"), `active` |

### 8.4 `signatureRoles`

| Field | Type | Rules |
| --- | --- | --- |
| `key` | string | Unique, regex `^[a-z0-9_]{2,40}$`, e.g. `gerente_calidad` |
| `label` | string | Human name shown in UI, e.g. "Gerente de Calidad" |
| `holderUserId` | ObjectId → `users` | Required |
| `delegateUserId` | ObjectId → `users` \| null | Substitute while `delegateUntil` is in the future |
| `delegateFrom`, `delegateUntil` | Date \| null | |
| `active` | bool | |

Reserved dynamic keys (not stored here): `@owner`, `@manager` (§14.6).

### 8.5 `apps` (calling apps)

| Field | Type | Rules |
| --- | --- | --- |
| `name` | string | Unique, e.g. `portal-solicitudes-cc` |
| `keyPrefix` | string | First 8 chars of the key, shown in UI to identify it |
| `apiKeyHash` | string | SHA-256 of the full key |
| `allowedDocTypes` | string[] | Document type codes |
| `webhookUrl` | string \| null | HTTPS URL |
| `webhookSecret` | string | 32 random bytes, encrypted at rest (§24.6) |
| `pushFileInWebhook` | bool | Default `false` (§20.5) |
| `active` | bool | |
| `createdAt`, `rotatedAt` | Date | |

### 8.6 `documentTypes`

| Field | Type | Rules |
| --- | --- | --- |
| `code` | string | Unique, e.g. `CAMBIO_PUESTO`, `AUDITORIA_PROCESO` |
| `name` | string | |
| `defaultExpiryDays` | int | Default 15 |
| `reminderEveryHours` | int | Default 48 |
| `maxReminders` | int | Default 3 |
| `requiresNom151` | bool | Default `false` (hook for future) |
| `active` | bool | |

### 8.7 `documents`

| Field | Type | Notes |
| --- | --- | --- |
| `code` | string | Human ID, unique, `ESG-YYYY-NNNNNN` from a counter collection |
| `title` | string | 3–200 chars |
| `typeCode` | string | → `documentTypes.code` |
| `ownerUserId` | ObjectId | |
| `source` | object | `{ kind: 'portal' \| 'api', appId?, externalRef? }` |
| `status` | enum | See §9.1 |
| `original` | object | `{ path, filename, mime, sizeBytes, sha256 }` |
| `pageCount` | int | |
| `anchors` | array | `[{ key, roleKey, page, x, y, w, h, origin: 'text' \| 'manual' }]` (PDF points, origin bottom-left) |
| `currentVersion` | int | |
| `workingPath` | string | Unsealed latest working PDF (§18.5) |
| `expiresAt` | Date | |
| `lock` | object \| null | `{ by, at }` (§6.4) |
| `failure` | object \| null | `{ code, message, at }` |
| `deletion` | object \| null | `{ requestId, state }` |
| `createdAt`, `updatedAt`, `completedAt` | Date | |

Indexes: `{ code: 1 }` unique, `{ ownerUserId: 1, createdAt: -1 }`, `{ 'source.appId': 1, 'source.externalRef': 1 }` unique sparse, `{ status: 1, expiresAt: 1 }`.

### 8.8 `documentVersions` (insert-only)

| Field | Type | Notes |
| --- | --- | --- |
| `documentId` | ObjectId | |
| `number` | int | 1, 2, 3… |
| `path` | string | Published (sealed) PDF |
| `sha256` | string | Hash of the published file |
| `workingSha256` | string | Hash of the unsealed working file it was sealed from |
| `prevSha256` | string \| null | `sha256` of version n−1 |
| `cause` | `prepare` \| `signature` | |
| `signatureId` | string \| null | |
| `sizeBytes` | int | |
| `createdAt` | Date | |

Index: `{ documentId: 1, number: 1 }` unique.

### 8.9 `signatureSlots`

| Field | Type | Notes |
| --- | --- | --- |
| `documentId` | ObjectId | |
| `anchorKey` | string | Must exist in `documents.anchors` |
| `roleKey` | string | |
| `resolvedUserId` | ObjectId | Set at creation |
| `status` | `pending` \| `signed` \| `cancelled` \| `expired` | |
| `requestedBy` | `{ type: 'user' \| 'app', id }` | |
| `requestedAt` | Date | |
| `remindersSent` | int | |
| `lastReminderAt` | Date \| null | |
| `signatureId` | string \| null | |
| `closedAt` | Date \| null | |

Indexes: `{ resolvedUserId: 1, status: 1 }`, `{ documentId: 1 }`, unique partial `{ documentId: 1, anchorKey: 1 }` where `status in ['pending','signed']` (an anchor is signed once).

### 8.10 `signatures` (insert-only)

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | string | **Public ID**: 22-char base62 of 128 random bits (used in QR URL) |
| `shortCode` | string | First 8 chars of `_id`, printed under the QR |
| `documentId`, `slotId`, `userId` | ObjectId | |
| `snapshot` | object | `{ z, fullName, positionTitle, areaName, roleKey, roleLabel }` at signing time |
| `signedAt` | Date | Server time (NTP-synced) |
| `versionBefore`, `versionAfter` | int | |
| `hashBefore`, `hashAfter` | string | SHA-256 of published versions |
| `signatureImageSha256` | string | |
| `consentText` | string | Exact text the signer accepted (§12.4) |
| `auth` | object | `{ method: 'pin+teams_otp', otpChallengeId }` |
| `client` | object | `{ ip, userAgent }` |
| `batchId` | string \| null | Groups signatures confirmed together |

### 8.11 `otpChallenges`

| Field | Type | Notes |
| --- | --- | --- |
| `userId` | ObjectId | |
| `purpose` | `login` \| `sign` | |
| `slotIds` | ObjectId[] | For `sign` |
| `codeHash` | string | SHA-256 of code + per-challenge salt |
| `salt` | string | |
| `expiresAt` | Date | +5 min; TTL index deletes 24 h after |
| `attempts` | int | Max 5 |
| `usedAt` | Date \| null | |
| `deliveredAt` | Date \| null | Set when Power Automate returns 2xx |

### 8.12 `auditLog` (insert-only, hash chain)

| Field | Type | Notes |
| --- | --- | --- |
| `seq` | long | Strictly increasing, from a counter |
| `ts` | Date | |
| `actor` | object | `{ type: 'user' \| 'app' \| 'system' \| 'anonymous', id, z? }` |
| `action` | string | e.g. `document.created`, `slot.created`, `signature.completed`, `pin.locked`, `document.deletion_requested` |
| `target` | object | `{ type, id }` |
| `details` | object | Small, no secrets |
| `ip` | string \| null | |
| `prevHash` | string | `hash` of entry `seq-1` |
| `hash` | string | `SHA-256(prevHash + canonicalJSON(entry without hash))` |

A nightly job recomputes the chain and alerts admins on any break.

### 8.13 `deletionRequests`

| Field | Type |
| --- | --- |
| `documentId` | ObjectId |
| `requestedBy` | ObjectId |
| `reason` | string (min 20 chars) |
| `state` | `requested` \| `approved` \| `rejected` \| `scheduled` \| `purged` \| `restored` |
| `approvals` | `[{ userId, at }]` |
| `purgeAt` | Date |

### 8.14 `webhookDeliveries`

| Field | Type |
| --- | --- |
| `appId` | ObjectId |
| `deliveryId` | string (UUID) |
| `event` | string |
| `payload` | object |
| `attempts` | int |
| `lastStatus` | int \| null |
| `lastError` | string \| null |
| `nextRetryAt` | Date \| null |
| `state` | `pending` \| `delivered` \| `failed` |

### 8.15 `settings`

Single document: `brand` tokens, `verificationBaseUrl`, `otpFlowUrl` (encrypted), `notifyFlowUrl` (encrypted), `maxUploadMb`, `twoAdminDeletion`, `softDeleteDays`, seal certificate metadata.

---

## 9. Lifecycles and versioning

### 9.1 Document states

```mermaid
stateDiagram-v2
  [*] --> processing: upload / API create
  processing --> failed: conversion or anchor error
  processing --> ready: prepared (v1), no pending slots
  processing --> pending: prepared (v1), slots created
  ready --> pending: slot added
  pending --> pending: signature (slots remain)
  pending --> completed: last pending slot signed
  pending --> ready: all pending slots cancelled or expired, none signed
  pending --> completed: all pending cancelled/expired, at least one signed
  completed --> pending: new slot added
  ready --> cancelled: owner/app cancels
  pending --> cancelled: owner/app cancels
  ready --> deletion_requested
  pending --> deletion_requested
  completed --> deletion_requested
  cancelled --> deletion_requested
  failed --> deletion_requested
  deletion_requested --> scheduled_purge: second approval
  deletion_requested --> ready: rejected (back to previous state)
  scheduled_purge --> purged: purgeAt reached
  scheduled_purge --> ready: restored by admin (back to previous state)
  purged --> [*]
```

Notes:

- `deletion_requested → previous state` returns the document to the exact state it had before (stored in `deletion.previousStatus`).
- `cancelled` documents keep all versions; they only stop accepting signatures.
- `failed` documents keep the original file for diagnosis.

### 9.2 Slot states

| From | To | Trigger |
| --- | --- | --- |
| — | `pending` | Slot created; role resolved to a user |
| `pending` | `signed` | Signer completes PIN + OTP |
| `pending` | `cancelled` | Owner, admin or calling app cancels; or document cancelled |
| `pending` | `expired` | `documents.expiresAt` reached |
| `expired` / `cancelled` | — | Final. To ask again, create a new slot on the same anchor |

### 9.3 Versioning rules

1. v1 is created by the **prepare** step (DOCX converted, anchors detected and hidden, sealed).
2. Each signature creates exactly one new version, `n+1`.
3. Published versions are never modified or overwritten. Files are written to a temp name, fsynced, renamed, then set read-only (`0440`).
4. `documentVersions.prevSha256` links each version to the previous one; the chain is shown in the document's history tab.
5. Download "latest" always returns the highest version number.
6. A new anchor cannot be introduced after v1. If the content must change, a new document is created (the old one can be cancelled). This keeps signatures bound to the exact content the signer saw.

---

## 10. Functional requirements

Priority: **M** = must (v1), **S** = should (v1 if time allows), **C** = could (later).

### 10.1 Authentication and session

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-AUTH-01 | Login with Z + PIN, then a Teams OTP | M |
| FR-AUTH-02 | First login: user with `mustSetPin` receives an OTP, then sets a 6-digit PIN (twice) | M |
| FR-AUTH-03 | PIN rules: 6 digits, not all the same digit, not ascending/descending sequence, not equal to the digits of the Z | M |
| FR-AUTH-04 | 5 failed PIN attempts lock the PIN for 15 minutes; 3 lockouts in 24 h lock it until an admin resets it | M |
| FR-AUTH-05 | Session lasts 8 hours of activity, 30 minutes idle on shared devices option | M |
| FR-AUTH-06 | User can change PIN (current PIN + OTP) | M |
| FR-AUTH-07 | Admin can reset a PIN (sets `mustSetPin`, writes audit entry) | M |
| FR-AUTH-08 | "Trust this device for 12 h" skips the login OTP (never the signing OTP) | S |

### 10.2 Profile and signature image

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-PROF-01 | User sees own Z, name, position, area, roles held | M |
| FR-PROF-02 | User draws a signature on a canvas (finger, stylus or mouse) | M |
| FR-PROF-03 | User uploads a photo of a handwritten signature (JPG/PNG/HEIC ≤ 10 MB); system cleans it (§13) and shows a preview to accept or retry | M |
| FR-PROF-04 | Signing is blocked until a signature image exists; the signing modal links to setup | M |
| FR-PROF-05 | Replacing the image keeps the previous one in history; already-signed documents are not changed | M |

### 10.3 Documents

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-DOC-01 | Upload PDF or DOCX up to 25 MB and 100 pages | M |
| FR-DOC-02 | Choose document type and title | M |
| FR-DOC-03 | Anchors detected automatically from text tags (§14) | M |
| FR-DOC-04 | For documents without tags, owner places signature boxes manually by drag-and-drop on the page preview and assigns a role to each | S |
| FR-DOC-05 | After preparation, owner reviews detected anchors and resolved signers before sending | M |
| FR-DOC-06 | Owner adds slots later on any unused anchor | M |
| FR-DOC-07 | Owner cancels a slot or the whole document | M |
| FR-DOC-08 | Document page shows: status, slots (role, signer, status, date), version history with hashes, audit timeline | M |
| FR-DOC-09 | Download any version or the latest; filename `{code}_{slug(title)}_v{n}.pdf` | M |
| FR-DOC-10 | "My documents" list with filters: status, type, date range, text search on title/code | M |
| FR-DOC-11 | DOCX files containing macros (`.docm`, `vbaProject.bin`) are rejected | M |
| FR-DOC-12 | Encrypted/password-protected PDFs are rejected with a clear message | M |

### 10.4 Signing

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-SIGN-01 | Inbox lists the user's pending slots, newest first, with document title, type, owner, requested date, expiry | M |
| FR-SIGN-02 | Opening a slot shows the PDF with the signature box highlighted | M |
| FR-SIGN-03 | Signing modal: consent text, PIN, request Teams code, enter code, confirm | M |
| FR-SIGN-04 | Cancel at any step closes the modal and records no signature | M |
| FR-SIGN-05 | Batch: user selects up to 20 pending slots in the inbox and confirms all with one PIN + one OTP | M |
| FR-SIGN-06 | Batch shows per-document result (signed / failed with reason) | M |
| FR-SIGN-07 | A user resolved to several slots on one document can sign each independently or together | M |
| FR-SIGN-08 | After signing, the new version is visible within 10 s (p95) | M |
| FR-SIGN-09 | Delegation: while `delegateUntil` is active, new slots for that role go to the delegate | M |
| FR-SIGN-10 | Admin can reassign a pending slot to another user (audit entry with reason) | M |

### 10.5 Verification

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-VER-01 | QR URL opens verification page without login | M |
| FR-VER-02 | Page shows signature status, signer snapshot, date/time, document code/title/type, version, version hash | M |
| FR-VER-03 | Page lists all signatures of the same document | M |
| FR-VER-04 | "Check a file": user picks a PDF; browser computes SHA-256 locally and compares against all version hashes of that document | M |
| FR-VER-05 | Manual lookup by short code (typed) | S |

### 10.6 Admin

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-ADM-01 | CRUD users; bulk import from CSV/XLSX (Z, name, email, Teams UPN, position code, area code, manager Z) | M |
| FR-ADM-02 | CRUD positions and areas | M |
| FR-ADM-03 | CRUD signature roles, holder and delegate | M |
| FR-ADM-04 | CRUD document types | M |
| FR-ADM-05 | Register API apps; key shown once; rotate; deactivate | M |
| FR-ADM-06 | Webhook delivery log with manual re-send | M |
| FR-ADM-07 | Deletion workflow (§23.5) | M |
| FR-ADM-08 | Audit log viewer with filters and CSV export | M |
| FR-ADM-09 | Dashboard: pending slots by area, average signing time, overdue slots | S |
| FR-ADM-10 | Pending slots report when a role holder changes, with one-click reassignment | M |

### 10.7 Integration

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-INT-01 | Create document by API with file + metadata + slots (§19) | M |
| FR-INT-02 | Idempotent create via `Idempotency-Key` | M |
| FR-INT-03 | Query status, add/cancel slots, cancel document, download versions | M |
| FR-INT-04 | Webhooks for every state change, HMAC-signed, retried (§20) | M |
| FR-INT-05 | Optional file push inside webhook for apps that cannot pull | S |

### 10.8 Notifications

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-NOT-01 | Teams message to signer when a slot is assigned, with link to the document | M |
| FR-NOT-02 | Reminder every `reminderEveryHours`, up to `maxReminders` | M |
| FR-NOT-03 | Teams message to owner when document is completed | M |
| FR-NOT-04 | Teams message to owner when a slot expires | M |
| FR-NOT-05 | OTP delivery (§11) | M |

---

## 11. Authentication: PIN and Teams codes

### 11.1 Login sequence

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant FE as Portal (React)
  participant API as esign-api
  participant DB as MongoDB
  participant PA as Power Automate
  participant T as Teams

  U->>FE: Z + PIN
  FE->>API: POST /auth/login/start {z, pin}
  API->>DB: find user, check lock, verify argon2id(pin)
  alt PIN wrong
    API->>DB: pinFailedCount++ (lock at 5)
    API-->>FE: 401 INVALID_CREDENTIALS (generic)
  else PIN ok
    API->>DB: create otpChallenge (purpose=login)
    API->>PA: POST flow {upn, code, purpose, expiresAt}
    PA->>T: Flow bot chat message with code
    API-->>FE: 200 {challengeId, expiresAt, maskedUpn}
  end
  U->>FE: 6-digit code
  FE->>API: POST /auth/login/verify {challengeId, code}
  API->>DB: check expiry, attempts, hash
  API-->>FE: 200 + session cookie
```

### 11.2 OTP rules

| Rule | Value |
| --- | --- |
| Length | 6 digits, from `crypto.randomInt(0, 1_000_000)`, zero-padded |
| Validity | 5 minutes |
| Attempts | 5 per challenge, then the challenge is void |
| Resend | Allowed after 60 s; max 3 resends per 15 min per user |
| Storage | `SHA-256(salt + code)` only; the code is never logged |
| Binding | A `sign` challenge is bound to the exact `slotIds`; it cannot be reused for other slots |
| Single use | `usedAt` set atomically with `findOneAndUpdate({_id, usedAt: null})` |

### 11.3 PIN storage

- `argon2id`, memory 64 MiB, iterations 3, parallelism 1 (tune so a hash takes ~100–200 ms on the server).
- Generic error messages: the API never says whether the Z exists or the PIN was wrong.
- Rate limit: 10 login starts per IP per minute; 20 per Z per hour.

### 11.4 Fallback when Teams is unavailable

If Power Automate returns an error or times out (10 s) twice, the API sends the same code by **email** (SMTP relay, if IT provides one) and tells the user where it went. If neither channel works, the user sees "Code could not be delivered; try again in a few minutes" and an audit entry `otp.delivery_failed` is written. Admins see delivery failures on the dashboard.

---

## 12. Signing flow

### 12.1 Single signature

```mermaid
sequenceDiagram
  autonumber
  actor S as Signer
  participant FE as Portal
  participant API as esign-api
  participant DB as MongoDB
  participant PA as Power Automate
  participant W as esign-worker
  participant FS as File storage

  S->>FE: Open pending slot
  FE->>API: GET /documents/:id (latest version + slot)
  S->>FE: Press "Sign"
  FE->>FE: Modal: consent text + PIN
  S->>FE: PIN, accept consent
  FE->>API: POST /sign/start {slotIds:[s1], pin}
  API->>DB: verify PIN, slot pending & resolved to user, signature image exists
  API->>DB: otpChallenge(purpose=sign, slotIds=[s1])
  API->>PA: send code
  API-->>FE: {challengeId}
  S->>FE: Teams code
  FE->>API: POST /sign/confirm {challengeId, code}
  API->>DB: consume challenge, mark slot "signing" (lock)
  API->>W: enqueue stamp-and-seal(slot s1)
  API-->>FE: 202 {jobId}
  W->>DB: acquire document lock
  W->>FS: read working PDF (vN)
  W->>W: build QR + stamp, draw at anchor (pdf-lib)
  W->>FS: write working vN+1
  W->>W: seal (PAdES) -> published vN+1
  W->>FS: write published vN+1 (0440)
  W->>DB: insert signature, version; slot=signed; audit; release lock
  W->>PA: notify owner if document completed
  W->>W: enqueue webhooks
  FE->>API: poll GET /jobs/:jobId (or SSE)
  API-->>FE: done {signatureId, version}
```

### 12.2 Batch signature

- Inbox checkboxes; "Sign selected (n)" button; max 20.
- Same modal; one PIN, one OTP; challenge bound to all selected `slotIds`.
- One `batchId` (UUID) groups the resulting signatures.
- Jobs are enqueued per document; slots on the same document are processed sequentially in one job.
- The result screen lists each document with ✔ signed (version n) or ✘ failed (reason). Failed slots stay `pending`.

### 12.3 Validation before a slot is signed

1. Slot `status == pending`.
2. Slot `resolvedUserId == session user`.
3. Document `status in [pending]` and not `deletion_requested`.
4. Document not expired.
5. User has a signature image.
6. Latest version hash in DB equals the hash of the working file's sealed counterpart on disk (detects disk tampering). Mismatch → job fails with `INTEGRITY_MISMATCH`, admins alerted.

### 12.4 Consent text (shown and stored verbatim)

> Yo, **{fullName}** ({z}), con el puesto de **{positionTitle}**, apruebo y firmo electrónicamente el documento **{code} — {title}**, versión {n}. Reconozco que esta firma electrónica, autenticada con mi PIN personal y un código enviado a mi cuenta de Microsoft Teams, tiene el mismo efecto que mi firma autógrafa para fines internos de ZF El Salto.

Legal/HR must approve the final wording (§32).

### 12.5 Cancel behavior

- Cancel closes the modal at any step.
- If an OTP challenge was already created, it is left to expire; no signature, slot change or version is created.
- An audit entry `otp.issued` exists (security trail), but nothing marks the document as declined.

---

## 13. Saved signature image

### 13.1 Drawn

- Library: `signature_pad`, canvas 600 × 240 CSS px, device-pixel-ratio aware.
- Pen: black `#000000`, min width 1.0, max width 2.5.
- "Clear" and "Save" buttons; Save disabled if fewer than 20 points.
- On phones: prompt to rotate to landscape; canvas fills width.
- Export PNG with transparent background.

### 13.2 Uploaded photo

Input `accept="image/*"` with `capture="environment"` on phones. Server processing with `sharp`:

1. Reject > 10 MB or not an image (magic bytes).
2. Auto-rotate from EXIF, then strip all metadata.
3. Convert to grayscale.
4. Normalize contrast; threshold (Otsu or fixed 160/255, tuned in testing).
5. Make light pixels transparent; ink pixels black.
6. Trim transparent borders; add 8 px padding.
7. Resize to fit 600 × 240 px, keep aspect.
8. Save PNG; compute SHA-256.

The user sees the cleaned result and must accept it (or retry).

### 13.3 Storage

`/srv/esign/data/signatures/{userId}/{sha256}.png`, mode `0440`. Served only through the API to the owner of the image (profile) or embedded by the worker.

---

## 14. Signature placement (anchors)

### 14.1 Tag syntax

```
{{firma:<roleKey>}}
{{firma:<roleKey>#<n>}}
{{firma:<roleKey>;w=<pt>;h=<pt>}}
{{firma:<roleKey>#<n>;w=<pt>;h=<pt>}}
```

| Part | Rule |
| --- | --- |
| `roleKey` | `[a-z0-9_]{2,40}` or reserved `@owner`, `@manager` |
| `#n` | Optional index (1–9) when the same role signs in more than one place |
| `w`, `h` | Optional box size in PDF points; defaults `w=180`, `h=60`; min 120 × 40, max 300 × 100 |

Grammar (regex used by the parser):

```
\{\{firma:(@?[a-z0-9_]{2,40})(?:#([1-9]))?(?:;w=(\d{2,3}))?(?:;h=(\d{2,3}))?\}\}
```

The **anchor key** is the full normalized tag, e.g. `{{firma:gerente_calidad#2}}`.

### 14.2 How authors place tags

- In Word: type the tag where the signature should appear (inside the signature cell of a table is ideal). Font colour can be white and size 6 pt to make it invisible in the source; detection reads text, not colour.
- In PDF-generating apps: print the tag as text at the signature position.
- Tag must be on one line; no line breaks inside it.

### 14.3 Detection (worker, prepare step)

1. Load PDF with `pdfjs-dist` (legacy build for Node).
2. For each page, `getTextContent()`; group text items into lines by `transform[5]` (y) within ±2 pt tolerance; sort by x.
3. Concatenate line text keeping an index map back to items (tags are often split across several items).
4. Run the regex on each line; for each match compute the bounding box from the first and last contributing items (`transform`, `width`, font height).
5. Anchor box: top-left at the tag's top-left; size from `w`/`h` or defaults. If the box exceeds the page, shift it inside the page margins.
6. Store anchors in `documents.anchors`.

### 14.4 Hiding tags

During prepare (before any seal exists), the worker draws a white rectangle over each tag's text bounding box with `pdf-lib`, so tags never show in v1 or later versions.

### 14.5 Errors

| Case | Result |
| --- | --- |
| No tags and no manual boxes | Document goes to `ready`; owner must place boxes manually (FR-DOC-04) or the API call fails with `NO_ANCHORS` if slots were requested |
| Tag with unknown `roleKey` | `UNKNOWN_ROLE` listing the keys |
| Same anchor key twice | `DUPLICATE_ANCHOR` with page numbers |
| Role without active holder | `ROLE_UNASSIGNED` |
| Anchor requested by API but not found | `ANCHOR_NOT_FOUND` |

### 14.6 Role resolution

| Role key | Resolves to |
| --- | --- |
| Stored key (e.g. `gerente_calidad`) | `delegateUserId` if `now` is within delegation dates, else `holderUserId` |
| `@owner` | Document owner |
| `@manager` | `managerUserId` of the document owner |

Resolution happens when the slot is created. If the holder changes later, pending slots stay with the old holder until an admin reassigns them (FR-ADM-10 shows the list).

### 14.7 Manual placement (FR-DOC-04)

- Page preview rendered with `pdfjs-dist` in the browser.
- Owner drags a box (default 180 × 60 pt), picks a role from a dropdown.
- Coordinates converted from viewport pixels to PDF points (origin bottom-left) and stored with `origin: 'manual'` and generated key `{{manual:<roleKey>#n}}`.

---

## 15. Signature stamp layout

Default box 180 × 60 pt (≈ 63.5 × 21 mm). All measures in PDF points.

```
┌────────────────────────────────────────────────────────────┐ 60
│ ┌──────────┐  ┌──────────────────────────────────────────┐ │
│ │          │  │                                          │ │
│ │   QR     │  │        signature image (fit)             │ │
│ │  54×54   │  │             115 × 32                     │ │
│ │          │  └──────────────────────────────────────────┘ │
│ │          │  Ana López Ruiz · Gerente de Calidad   (6 pt) │
│ └──────────┘  2026-12-08 11:42 CST · ID 7fK2pQ9a    (5.5pt)│
└────────────────────────────────────────────────────────────┘ 0
0            60                                              180
```

| Element | Position (x, y from box bottom-left) | Size | Notes |
| --- | --- | --- | --- |
| Border | 0, 0 | 180 × 60 | 0.5 pt, brand primary colour (token `--zf-primary`), optional |
| QR | 3, 3 | 54 × 54 | §16 |
| Signature image | 62, 22 | fit inside 115 × 32 | Keep aspect ratio, centred |
| Line 1 | 62, 13 | font 6 pt | `{fullName} · {positionTitle}`; truncated with "…" to fit |
| Line 2 | 62, 5 | font 5.5 pt | `{YYYY-MM-DD HH:mm} {tz} · ID {shortCode}` |

- Font: embedded **Helvetica** (`StandardFonts.Helvetica`, WinAnsi covers á é í ó ú ü ñ). If the ZF brand requires a corporate font, embed it as a subset TTF (licence check, §32).
- Text colour: `#000000` for legibility when printed.
- Boxes scale proportionally when `w`/`h` differ from defaults (QR keeps ≥ 54 pt; if `h < 60`, QR = `h − 6`, minimum 40 pt).
- Optional small ZF logo in the box: **off** by default (keeps the stamp clean and printable). Setting `brand.logoInStamp`.

---

## 16. QR code specification

| Property | Value |
| --- | --- |
| Content | `https://{verificationHost}/v/{signatureId}` |
| Example | `https://esign.elsalto.local/v/7fK2pQ9aLm3XcV8bN1rT4w` |
| `signatureId` | 22-char base62, 128 random bits (not guessable) |
| Library | `qrcode` (Node), output SVG → drawn as vector paths with `pdf-lib`, or PNG at 600 px |
| Error correction | **M** (15 %) |
| Quiet zone | 2 modules |
| Printed size | ≥ 54 pt (≈ 19 mm), scannable by phone at 20–30 cm |
| Colour | Black on white; never brand colours (contrast) |

The QR holds only a reference. All facts (who, position, when, hash) come from the server, so a QR made by hand with fake text cannot pass verification.

---

## 17. Verification page

### 17.1 Route

`GET /v/:signatureId` — public on the plant network, no login, rate-limited to 60 requests/min per IP. Unknown IDs return the same generic "not found" page after a constant delay.

### 17.2 States

| State | Badge | Shown when |
| --- | --- | --- |
| Valid | ✔ Firma válida (green) | Signature exists, document not deleted, audit chain OK |
| Valid, newer versions exist | ✔ Firma válida · hay versiones posteriores (green + info) | Later signatures added versions |
| Document cancelled | ⚠ Documento cancelado (amber) | Signature valid but document cancelled afterwards |
| Document deleted | ⚠ Documento eliminado el {date} (grey) | Tombstone remains after purge |
| Integrity alert | ✘ Alerta de integridad (red) | Hash mismatch detected by nightly check |
| Not found | ✘ No encontrada (red) | Unknown ID |

### 17.3 Content

- ZF logo and portal name (brand header).
- Signature: signer name, Z, position, area, role label, date/time (local), short code.
- Document: code, title, type, version created by this signature, SHA-256 of that version (with copy button).
- All signatures of the document: table of name, position, date, version.
- "Verificar un archivo" (check a file): file picker; hash computed in the browser with `crypto.subtle.digest('SHA-256', …)`; compared with every version hash; result "Este archivo es la versión {n}" or "Este archivo no coincide con ninguna versión registrada". The file is never uploaded.
- Link "Abrir en el portal" (requires login and permission).

### 17.4 Not shown

Document file, PIN or OTP data, IP addresses, owner's other documents.

---

## 18. PDF processing pipeline and integrity

### 18.1 Pipeline overview

```mermaid
flowchart TD
  U[Upload / API create] --> V{Validate file<br/>magic bytes, size, pages,<br/>macros, encryption}
  V -- invalid --> F1[failed]
  V -- DOCX --> C[LibreOffice headless<br/>DOCX to PDF]
  V -- PDF --> N
  C --> N[Normalize PDF<br/>pdf-lib load + save]
  N --> A[Detect anchors<br/>pdfjs-dist]
  A --> H[Hide tags<br/>white rectangles]
  H --> W1[Working v1]
  W1 --> S1[Seal v1<br/>PAdES]
  S1 --> P1[Published v1]
  P1 --> R[Create slots and notify signers]
  R --> SG[Signature confirmed]
  SG --> ST[Stamp QR + image on working vN<br/>pdf-lib]
  ST --> WN[Working vN+1]
  WN --> SN[Seal vN+1]
  SN --> PN[Published vN+1]
  PN --> R2{Pending slots left?}
  R2 -- yes --> SG
  R2 -- no --> DONE[completed + webhooks]
```

### 18.2 Validation

| Check | Rule |
| --- | --- |
| Type | Magic bytes: `%PDF-` for PDF; ZIP with `word/document.xml` for DOCX |
| Size | ≤ `maxUploadMb` (default 25 MB) |
| Pages | ≤ 100 (after conversion) |
| Macros | Reject if ZIP contains `vbaProject.bin` |
| Encryption | Reject encrypted PDFs |
| Existing signatures | A PDF that already contains digital signatures is accepted; the user is warned that the prepare step will invalidate them in the new copy (the original is kept untouched) |

### 18.3 DOCX → PDF

```
soffice --headless --norestore --nolockcheck \
  -env:UserInstallation=file:///tmp/lo_profile_{jobId} \
  --convert-to pdf:writer_pdf_Export --outdir {tmpDir} {input.docx}
```

- Run as the `esign` system user, in a per-job temp dir, with a 60 s timeout (kill the process tree on timeout).
- Separate profile dir per job allows parallel conversions.
- Fonts installed on the server: `ttf-mscorefonts-installer` (Arial, Times New Roman…), `fonts-crosextra-carlito` (metric-compatible Calibri), `fonts-crosextra-caladea` (Cambria), plus any ZF corporate font (if licensed).
- The original DOCX is stored unchanged next to the versions.
- The owner reviews the converted v1 before slots are sent (FR-DOC-05), so layout problems are caught early.

### 18.4 Integrity design (why it works this way)

`pdf-lib` rewrites the whole file on save. Rewriting a file that already carries a digital seal makes PDF readers report that seal as broken. To keep every published version with a valid seal, the system keeps two files per state:

- **Working copy** (unsealed): the content after the latest stamp. Only the newest one is kept.
- **Published version** (sealed): working copy + PAdES seal. Every published version is kept forever (until deletion).

Each new signature stamps onto the **working copy**, never onto a sealed file, then seals the result as a new published version.

### 18.5 Seal

| Property | Value |
| --- | --- |
| Type | PAdES-B-B (CMS detached, `adbe.pkcs7.detached` / `ETSI.CAdES.detached`) |
| Libraries | `@signpdf/placeholder-pdf-lib` + `@signpdf/signer-p12` + `@signpdf/signpdf` |
| Certificate | Organization certificate "ZF El Salto — E-Signature Service" in `.p12`, issued by ZF IT PKI (preferred) or an internal plant CA |
| Signer name in PDF | `ZF El Salto E-Signature Service` |
| Reason | `Firma de {fullName} ({positionTitle}) — {signatureId}` |
| Location | `ZF El Salto, Jalisco, MX` |
| Visibility | Invisible (the visible evidence is the stamp) |
| Timestamp | Server time; RFC 3161 TSA if ZF provides one (§32) |

If the certificate is not issued by a CA the PCs trust, Acrobat shows "validity unknown". Fix: IT deploys the issuing CA to the Windows trust store / Acrobat trust list by group policy.

### 18.6 Hash chain

For each version n:

```
published_n.sha256  = SHA-256(file bytes)
documentVersions[n].prevSha256 = published_{n-1}.sha256
signatures[k].hashBefore = published_{n-1}.sha256
signatures[k].hashAfter  = published_n.sha256
```

The audit log hash chain (§8.12) covers every creation event, so editing a hash in the database also breaks the audit chain.

### 18.7 Nightly integrity job (02:30)

1. Recompute the audit log chain.
2. For each document modified in the last 24 h plus a rotating 1/30 sample of all documents: recompute SHA-256 of every published file and compare with `documentVersions.sha256`.
3. On mismatch: mark the affected signatures with an integrity alert, notify admins by Teams, write `integrity.alert` audit entry.

---

## 19. Integration API (calling apps)

Base URL: `https://{host}/api/v1`. JSON unless stated. Times in ISO 8601 UTC.

### 19.1 Authentication

```
Authorization: Bearer esk_live_<40 random base62 chars>
```

- Key format `esk_live_` + 40 chars (≈ 238 bits). Stored as SHA-256; shown once at creation/rotation.
- Rotation: new key issued; old key valid for 7 more days, then disabled.
- Rate limit: 60 requests/min per app (429 with `Retry-After`).
- Every call writes an audit entry with `actor.type = 'app'`.

### 19.2 Error format

```json
{
  "error": {
    "code": "ANCHOR_NOT_FOUND",
    "message": "Anchor {{firma:gerente_calidad}} was not found in the document.",
    "details": { "missing": ["{{firma:gerente_calidad}}"] },
    "requestId": "req_01JF8Q2..."
  }
}
```

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Body/params invalid (`details` lists fields) |
| 401 | `UNAUTHORIZED` | Missing/invalid key |
| 403 | `DOC_TYPE_NOT_ALLOWED` | App not granted that document type |
| 404 | `NOT_FOUND` | Unknown or not owned by this app |
| 409 | `IDEMPOTENCY_CONFLICT` | Same key, different body |
| 409 | `INVALID_STATE` | Action not allowed in current document/slot state |
| 413 | `FILE_TOO_LARGE` | |
| 415 | `UNSUPPORTED_FILE` | Not PDF/DOCX, macros, encrypted |
| 422 | `UNKNOWN_ROLE`, `ROLE_UNASSIGNED`, `ANCHOR_NOT_FOUND`, `DUPLICATE_ANCHOR`, `NO_ANCHORS`, `UNKNOWN_USER` | Semantic errors |
| 429 | `RATE_LIMITED` | |
| 500 | `INTERNAL` | |

### 19.3 Create document

`POST /api/v1/documents` — `multipart/form-data`

| Part | Type | Required | Notes |
| --- | --- | --- | --- |
| `file` | file | ✔ | PDF or DOCX |
| `meta` | JSON string | ✔ | See below |

Headers: `Idempotency-Key: <uuid>` (required). Same key + same body within 24 h returns the original response.

`meta`:

```json
{
  "title": "Cambio de puesto — Juan Pérez",
  "typeCode": "CAMBIO_PUESTO",
  "externalRef": "SCC-2026-000457",
  "ownerZ": "Z123456",
  "slots": "auto",
  "expiresInDays": 10
}
```

| Field | Rule |
| --- | --- |
| `title` | 3–200 chars |
| `typeCode` | Must be in `allowedDocTypes` |
| `externalRef` | Optional, unique per app; lets the app find the document later |
| `ownerZ` | Optional; requester shown as owner (must be an active user). If omitted, owner is the app's service identity |
| `slots` | `"auto"` = one slot per detected anchor; or an array `[{ "anchor": "{{firma:gerente_calidad}}" }]`; or `[]` to create without slots |
| `expiresInDays` | 1–90; default from document type |

Response `202 Accepted`:

```json
{
  "documentId": "675a1f0c9b1e8a2d4c3f1a77",
  "code": "ESG-2026-000123",
  "status": "processing",
  "links": {
    "self": "/api/v1/documents/675a1f0c9b1e8a2d4c3f1a77",
    "portal": "https://esign.elsalto.local/d/ESG-2026-000123"
  }
}
```

Processing errors arrive by webhook `document.failed` and on `GET`.

### 19.4 Get document

`GET /api/v1/documents/{documentId}`

```json
{
  "documentId": "675a1f0c9b1e8a2d4c3f1a77",
  "code": "ESG-2026-000123",
  "title": "Cambio de puesto — Juan Pérez",
  "typeCode": "CAMBIO_PUESTO",
  "externalRef": "SCC-2026-000457",
  "status": "pending",
  "currentVersion": 2,
  "expiresAt": "2026-12-18T17:40:00Z",
  "anchors": [
    { "key": "{{firma:supervisor}}", "page": 1 },
    { "key": "{{firma:gerente_calidad}}", "page": 1 }
  ],
  "slots": [
    {
      "slotId": "675a1f2d...",
      "anchor": "{{firma:supervisor}}",
      "roleKey": "supervisor",
      "signer": { "z": "Z100200", "fullName": "Ana López Ruiz", "position": "Supervisor de Producción" },
      "status": "signed",
      "signedAt": "2026-12-08T17:42:11Z",
      "signatureId": "7fK2pQ9aLm3XcV8bN1rT4w",
      "verifyUrl": "https://esign.elsalto.local/v/7fK2pQ9aLm3XcV8bN1rT4w"
    },
    {
      "slotId": "675a1f2e...",
      "anchor": "{{firma:gerente_calidad}}",
      "roleKey": "gerente_calidad",
      "signer": { "z": "Z100345", "fullName": "Luis Martínez", "position": "Gerente de Calidad" },
      "status": "pending"
    }
  ],
  "versions": [
    { "number": 1, "sha256": "9b1c…", "cause": "prepare", "createdAt": "2026-12-08T17:40:05Z" },
    { "number": 2, "sha256": "4e7a…", "cause": "signature", "createdAt": "2026-12-08T17:42:12Z" }
  ]
}
```

### 19.5 Other endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/documents?externalRef=…` | Find by external reference |
| `GET` | `/api/v1/documents?status=pending&updatedSince=…&limit=50&cursor=…` | List own documents (cursor pagination) |
| `POST` | `/api/v1/documents/{id}/slots` | Add slots: `{ "slots": [{ "anchor": "{{firma:director_planta}}" }] }` → 201 with created slots |
| `DELETE` | `/api/v1/documents/{id}/slots/{slotId}` | Cancel a pending slot → 200 |
| `POST` | `/api/v1/documents/{id}/cancel` | Cancel document: `{ "reason": "…" }` |
| `GET` | `/api/v1/documents/{id}/versions/{n}/file` | Download version n (`application/pdf`) |
| `GET` | `/api/v1/documents/{id}/file` | Download latest version |
| `GET` | `/api/v1/documents/{id}/original` | Download original upload (PDF/DOCX) |
| `GET` | `/api/v1/roles` | List active signature role keys and labels (so apps can validate templates) |
| `GET` | `/api/v1/health` | Liveness (no auth) |

File downloads return headers `X-ESig-Version`, `X-ESig-SHA256`, `ETag: "<sha256>"`, and `Content-Disposition` with the standard filename.

### 19.6 Typical integration (calling app)

1. App renders its document (DOCX/PDF) with tags in the signature cells.
2. `POST /documents` with `slots: "auto"` and `externalRef` = its own record ID.
3. Store `documentId` in its record.
4. Receive `signature.completed` webhooks → update its UI (who signed).
5. On `document.completed` → `GET /documents/{id}/file`, replace its stored copy with the signed PDF, and mark the record approved.

---

## 20. Webhooks

### 20.1 Events

| Event | When |
| --- | --- |
| `document.ready` | v1 prepared; `slots` created (or none) |
| `document.failed` | Validation, conversion or anchor error |
| `slot.created` | Slot added later |
| `signature.completed` | A slot was signed (new version exists) |
| `document.completed` | No pending slots remain and at least one signed |
| `slot.cancelled` | Slot cancelled |
| `slot.expired` | Slot expired |
| `document.cancelled` | Document cancelled |
| `document.deleted` | Document purged |

### 20.2 Request

```
POST {webhookUrl}
Content-Type: application/json
X-ESig-Event: signature.completed
X-ESig-Delivery: 2b9f0c5e-6f7a-4b1d-9a0e-2c7d8e1f3a4b
X-ESig-Timestamp: 1765215732
X-ESig-Signature: sha256=5d2f…   (HMAC-SHA256 hex)
```

```json
{
  "event": "signature.completed",
  "deliveryId": "2b9f0c5e-6f7a-4b1d-9a0e-2c7d8e1f3a4b",
  "occurredAt": "2026-12-08T17:42:12Z",
  "document": {
    "documentId": "675a1f0c9b1e8a2d4c3f1a77",
    "code": "ESG-2026-000123",
    "externalRef": "SCC-2026-000457",
    "status": "pending",
    "currentVersion": 2,
    "latestSha256": "4e7a…",
    "fileUrl": "/api/v1/documents/675a1f0c9b1e8a2d4c3f1a77/versions/2/file"
  },
  "signature": {
    "signatureId": "7fK2pQ9aLm3XcV8bN1rT4w",
    "anchor": "{{firma:supervisor}}",
    "signer": { "z": "Z100200", "fullName": "Ana López Ruiz", "position": "Supervisor de Producción" },
    "signedAt": "2026-12-08T17:42:11Z"
  }
}
```

### 20.3 Signature verification (receiver side)

```
signed_payload = X-ESig-Timestamp + "." + raw_body
expected = hex(HMAC_SHA256(webhookSecret, signed_payload))
accept if timingSafeEqual(expected, header) and |now - timestamp| <= 300 s
```

Receivers must deduplicate by `deliveryId` (deliveries can repeat).

### 20.4 Delivery and retries

- Timeout 10 s; success = any 2xx.
- Retries after 1 min, 5 min, 30 min, 2 h, 6 h, 24 h; then `failed` and admins notified.
- Events for one document are delivered in order (next waits for the previous to succeed or fail).
- Admin can re-send from the delivery log.

### 20.5 Optional file push

If the app has `pushFileInWebhook = true`, `document.completed` and `signature.completed` include:

```json
"file": { "filename": "ESG-2026-000123_cambio-de-puesto_v2.pdf", "contentBase64": "JVBERi0x…", "sha256": "4e7a…" }
```

Only when the file is ≤ 10 MB; otherwise `fileUrl` only. The pull model (download with the API key) is preferred: smaller webhooks and the app controls when it downloads.

---

## 21. Portal API (frontend ↔ backend)

Cookie session (`esign_sid`, `HttpOnly`, `Secure`, `SameSite=Strict`), CSRF token header `X-CSRF-Token` on all non-GET calls.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/login/start` | `{z, pin}` → `{challengeId}` |
| `POST` | `/auth/login/verify` | `{challengeId, code, trustDevice?}` → session |
| `POST` | `/auth/pin/setup/start` | First login: `{z}` → OTP |
| `POST` | `/auth/pin/setup/finish` | `{challengeId, code, newPin}` |
| `POST` | `/auth/pin/change` | `{currentPin, challengeId, code, newPin}` |
| `POST` | `/auth/otp/resend` | `{challengeId}` |
| `POST` | `/auth/logout` | |
| `GET` | `/me` | Profile, roles held, flags |
| `GET` | `/me/signature` | PNG of current signature |
| `PUT` | `/me/signature` | Drawn PNG (base64) |
| `POST` | `/me/signature/upload` | Photo → returns cleaned preview + `previewId` |
| `POST` | `/me/signature/upload/{previewId}/accept` | Save cleaned image |
| `GET` | `/inbox` | Pending slots for current user |
| `POST` | `/sign/start` | `{slotIds[], pin, consentAccepted: true}` → `{challengeId}` |
| `POST` | `/sign/confirm` | `{challengeId, code}` → `{jobId, batchId}` |
| `GET` | `/jobs/{jobId}` | Job progress / per-slot results |
| `GET` | `/events` | Server-Sent Events for job and inbox updates |
| `POST` | `/documents` | Upload (multipart: file, title, typeCode) |
| `GET` | `/documents` | Own/assigned documents, filters, pagination |
| `GET` | `/documents/{id}` | Detail |
| `POST` | `/documents/{id}/anchors` | Manual boxes (FR-DOC-04) |
| `POST` | `/documents/{id}/slots` | Add slots `{anchors[]}` |
| `DELETE` | `/documents/{id}/slots/{slotId}` | Cancel slot |
| `POST` | `/documents/{id}/cancel` | Cancel document |
| `GET` | `/documents/{id}/versions/{n}/file` | Download |
| `GET` | `/documents/{id}/versions/{n}/page/{p}.png` | Page preview (cached) |
| `GET` | `/v/{signatureId}` | Verification page (public, server-rendered HTML) |
| `GET` | `/v/{signatureId}.json` | Verification data (public, used by page) |
| `*` | `/admin/...` | Users, positions, areas, roles, types, apps, deliveries, deletions, audit |

---

## 22. Notifications via Power Automate

### 22.1 Flow design

One flow per purpose keeps permissions simple:

| Flow | Trigger | Action |
| --- | --- | --- |
| `ESIGN-OTP` | Teams Workflows: **When a Teams webhook request is received** | **Post card in a chat or channel** → Post as *Flow bot* → Post in *Chat with Flow bot* → Recipient = `upn` |
| `ESIGN-NOTIFY` | Same trigger type | Same action, different card templates |

Backend → flow request body:

```json
{
  "secret": "<shared flow secret>",
  "upn": "ana.lopez@zf.com",
  "kind": "otp",
  "code": "482915",
  "purpose": "sign",
  "expiresAtLocal": "11:47",
  "documentCount": 3
}
```

The flow's first step checks `secret` equals the value stored in the flow (Condition); otherwise it terminates. The webhook URL itself is also a secret (stored encrypted in `settings`).

### 22.2 Message texts (Spanish, plant users)

| Kind | Text |
| --- | --- |
| OTP login | "Tu código para entrar al Portal de Firmas es **{code}**. Vence a las {time}. Si no fuiste tú, avisa a Smart Factory." |
| OTP sign | "Tu código para firmar {n} documento(s) es **{code}**. Vence a las {time}. No lo compartas." |
| New slot | "Tienes un documento por firmar: **{code} — {title}** (solicita {owner}). Vence el {date}. [Abrir]" |
| Reminder | "Recordatorio: **{code} — {title}** sigue pendiente de tu firma. Vence el {date}. [Abrir]" |
| Completed | "Tu documento **{code} — {title}** ya tiene todas las firmas. [Descargar]" |
| Expired | "La firma de {signer} en **{code}** venció sin firmarse. [Ver documento]" |

### 22.3 Constraints to confirm with IT (§32)

- The Teams Workflows webhook trigger and Flow bot chat posting must be allowed in the ZF tenant.
- Who owns the flow (a service account, not a personal account that may leave).
- Throughput limits of the flow (burst of reminders at 08:00 must be spread: reminder job sends max 1 message/second).
- Teams chat retention: OTPs remain visible in chat; acceptable because they expire in 5 min and are single-use.

---

## 23. Storage, backups, retention and deletion

### 23.1 Directory layout

```
/srv/esign/
├── app/                      # code (git checkout), owned by deploy user
├── data/                     # owned by esign:esign, 0750
│   ├── documents/
│   │   └── 2026/12/
│   │       └── 675a1f0c9b1e8a2d4c3f1a77/
│   │           ├── original.docx            # 0440
│   │           ├── v001.pdf                 # published, sealed, 0440
│   │           ├── v002.pdf
│   │           ├── working.pdf              # latest unsealed working copy, 0640
│   │           └── previews/p1_v002.png     # cache, can be deleted anytime
│   ├── signatures/{userId}/{sha256}.png     # 0440
│   └── tmp/                                 # job temp dirs, cleaned hourly
├── certs/
│   ├── tls/  (server.crt, server.key 0400)
│   └── seal/ (seal.p12 0400, passphrase in .env)
├── backups/  (staging before copy off-server)
└── logs/
```

### 23.2 Write rules

1. Write to `tmp/` → `fsync` → `rename` into place (atomic on same filesystem) → `chmod 0440`.
2. Never overwrite a published version.
3. Insert DB records **after** the file is in place; if the DB insert fails, the orphan file is moved to `tmp/orphans/` by a cleanup job.

### 23.3 Capacity estimate

```
monthly_GB ≈ documents_per_month × avg_pdf_MB × (1 + avg_signatures_per_doc) / 1024
```

Example: 2,000 documents/month × 0.5 MB × (1 + 4) ≈ **4.9 GB/month ≈ 59 GB/year**. Size the disk for 3 years plus backups staging, and alert at 80 % usage.

### 23.4 Backups

| Item | Method | Frequency | Retention |
| --- | --- | --- | --- |
| MongoDB | `mongodump --archive --gzip` | Nightly 01:30 | 30 daily + 12 monthly |
| Files | `rsync -a --link-dest` (incremental snapshots) to NAS or second disk | Nightly 02:00 | 30 daily + 12 monthly |
| Config + certs | Encrypted archive (`age` or `gpg`) | On change + weekly | 12 |
| Restore test | Restore to a test VM, run integrity job | Quarterly | — |

Off-server target to be provided by IT (§32). A backup on the same disk is not a backup.

### 23.5 Controlled deletion

```mermaid
sequenceDiagram
  autonumber
  actor A1 as Admin 1
  actor A2 as Admin 2
  participant API as esign-api
  participant W as esign-worker

  A1->>API: Request deletion {documentId, reason (min 20 chars)}
  API->>API: Re-auth A1: PIN + Teams OTP
  API->>API: A1 types the document code to confirm
  API-->>A2: Teams notification: approval needed
  A2->>API: Approve (PIN + OTP, types document code)
  API->>API: state = scheduled_purge, purgeAt = now + 30 days
  Note over API: Document hidden from lists, downloads blocked,<br/>verification shows "scheduled for deletion"
  alt Restore within 30 days
    A1->>API: Restore (PIN + OTP)
    API->>API: back to previous status
  else purgeAt reached
    W->>W: delete files (original, versions, working, previews)
    W->>W: keep tombstone: code, title, type, hashes, signatures metadata
    W->>API: document.deleted webhook, audit entry
  end
```

Rules:

- Two different admins required when `settings.twoAdminDeletion = true` (default when ≥ 2 active admins). With only one admin, the requester confirms twice, at least 24 h apart.
- Grace period `softDeleteDays` default 30.
- The audit log and signature metadata are **never** deleted; the verification page then shows "Documento eliminado el {date}".
- Bulk deletion is not supported in v1 (one document per request).

---

## 24. Security model

### 24.1 Threats and controls

| Threat | Control |
| --- | --- |
| Someone signs with another person's Z | PIN (secret) + OTP to that person's Teams; lockouts; audit with IP and user agent |
| Stolen PIN | OTP still required; OTP is bound to slots and single-use |
| Fake QR printed on paper | QR contains only an opaque ID; facts come from the server |
| Edited PDF after signing | PAdES seal shows broken in PDF readers; SHA-256 check on verification page; nightly hash check |
| DB tampering | Insert-only collections, audit hash chain, nightly verification, restricted DB user |
| File tampering on disk | 0440 permissions, dedicated `esign` user, nightly hash check |
| API key leak | Keys hashed at rest, rotation, per-app doc-type scope, rate limits, audit |
| Webhook spoofing to apps | HMAC signature + timestamp window |
| Malicious upload | Magic-byte check, macro rejection, size/page limits, LibreOffice sandboxed per job with timeout; optional ClamAV scan |
| Brute force | Rate limits on login, OTP, verification page, API |
| XSS / CSRF | React escaping, strict CSP via `helmet`, `SameSite=Strict` cookie, CSRF token |
| ID enumeration | Random 128-bit public IDs; 404 for unauthorized documents |

### 24.2 Transport

- HTTPS only (TLS 1.2+), certificate from ZF IT internal CA for `esign.<plant domain>`. HTTP redirects to HTTPS.
- HSTS enabled once the certificate is trusted on plant devices.

### 24.3 Server hardening

- `esign` system user without login shell runs both PM2 processes.
- MongoDB bound to `127.0.0.1`, auth enabled, app user with `readWrite` on `esign` DB only; a separate backup user.
- UFW: allow 443 from plant network ranges, 22 from IT admin range only.
- Automatic security updates (`unattended-upgrades`).
- NTP sync (`systemd-timesyncd` or chrony) — signature timestamps depend on it.

### 24.4 Secrets

`.env` (mode 0400, owner `esign`):

```
NODE_ENV=production
PORT=443
MONGO_URI=mongodb://esign_app:***@127.0.0.1:27017/esign?replicaSet=rs0
SESSION_SECRET=***
DATA_ENCRYPTION_KEY=***            # 32 bytes base64, for AES-256-GCM fields
SEAL_P12_PATH=/srv/esign/certs/seal/seal.p12
SEAL_P12_PASSPHRASE=***
TLS_CERT_PATH=/srv/esign/certs/tls/server.crt
TLS_KEY_PATH=/srv/esign/certs/tls/server.key
PUBLIC_BASE_URL=https://esign.elsalto.local
PA_OTP_FLOW_URL=***
PA_NOTIFY_FLOW_URL=***
PA_FLOW_SECRET=***
SMTP_URL=                          # optional fallback
```

### 24.5 Logging

- Structured JSON logs (`pino`), rotated by `pm2-logrotate` (10 MB × 30 files).
- Never log: PINs, OTPs, API keys, webhook secrets, session IDs, file contents.
- Each request has a `requestId` returned in responses and logs.

### 24.6 Encryption at rest

Fields `apps.webhookSecret`, `settings.otpFlowUrl`, `settings.notifyFlowUrl` are encrypted with AES-256-GCM using `DATA_ENCRYPTION_KEY`. Disk encryption (LUKS) recommended if IT supports it.

---

## 25. User interface and ZF branding

### 25.1 Brand assets (to be provided)

| Asset | File | Used in |
| --- | --- | --- |
| Primary logo (colour) | `brand/zf-logo.svg` | Header, login, verification page |
| Logo (white / negative) | `brand/zf-logo-white.svg` | Dark header variant |
| Favicon | `brand/favicon.svg`, `favicon.ico` | Browser tab |
| App icon 192/512 | `brand/icon-192.png`, `icon-512.png` | PWA manifest (phone home screen) |
| UI icons | `brand/icons/*.svg` | Navigation, statuses, actions |
| Corporate font | `brand/fonts/*` | UI and (if licensed) stamp |
| Brand guide | PDF | Colours, spacing, logo clear space |

**Brand values are not invented in this spec.** Fill the tokens below from the ZF brand guide/assets you provide.

### 25.2 Design tokens and Tailwind

Styling uses **Tailwind CSS**, built from the ZF Tailwind template (to be provided). Rules:

- The template's `tailwind.config` (theme colours, fonts, spacing, radii) is the single source of truth. The CSS variables below are mapped into it, so components use classes such as `bg-zf-primary`, `text-zf-neutral-700`, `rounded-md`.
- No hard-coded hex values in components; only theme classes or the CSS variables.
- Shared UI primitives (`Button`, `Input`, `StatusChip`, `Card`, `Modal`, `Table`) live in `client/src/components` and wrap the template's classes, so a brand update touches one place.
- If the template defines tokens that differ from the list below, the template wins and this table is updated to match.

```js
// client/tailwind.config.js — structure only; values come from the ZF template
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        zf: {
          primary: "var(--zf-primary)",
          "primary-hover": "var(--zf-primary-hover)",
          secondary: "var(--zf-secondary)",
          neutral: {
            900: "var(--zf-neutral-900)",
            700: "var(--zf-neutral-700)",
            200: "var(--zf-neutral-200)",
            50: "var(--zf-neutral-50)",
          },
        },
        status: {
          success: "var(--status-success)",
          warning: "var(--status-warning)",
          danger: "var(--status-danger)",
          info: "var(--status-info)",
        },
      },
      fontFamily: { sans: ["var(--font-sans)"] },
    },
  },
};
```

```css
:root {
  /* ZF brand — fill from official guide */
  --zf-primary:        #______;  /* ZF corporate blue */
  --zf-primary-hover:  #______;
  --zf-primary-text:   #FFFFFF;  /* text on primary — verify contrast ≥ 4.5:1 */
  --zf-secondary:      #______;
  --zf-neutral-900:    #______;  /* headings */
  --zf-neutral-700:    #______;  /* body text */
  --zf-neutral-200:    #______;  /* borders */
  --zf-neutral-50:     #______;  /* page background */

  /* Status (functional, keep accessible regardless of brand) */
  --status-success:    #1E7B34;
  --status-warning:    #B26A00;
  --status-danger:     #B3261E;
  --status-info:       var(--zf-primary);

  --font-sans: "<ZF corporate font>", "Segoe UI", Arial, sans-serif;
  --radius-sm: 4px;
  --radius-md: 8px;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-6: 24px; --space-8: 32px;
}
```

Rules:

- Logo respects the clear-space and minimum-size rules of the brand guide; never stretched or recoloured.
- Status colours always paired with an icon and text (never colour alone).
- Text contrast ≥ 4.5:1 (WCAG AA).

### 25.3 Screens

| # | Screen | Key elements |
| --- | --- | --- |
| S1 | Login | Logo, Z field, PIN field (numeric keypad on phones), "Continuar"; OTP step with 6 boxes, resend timer |
| S2 | First-time setup | OTP → set PIN twice → draw/upload signature |
| S3 | Inbox (home) | Pending count, list/cards with checkbox, "Firmar seleccionados (n)", filters |
| S4 | Document viewer | PDF pages, highlighted slot box, side panel: slots, versions, history; "Firmar" button |
| S5 | Signing modal | Consent text, PIN, "Enviar código a Teams", code boxes, "Firmar", "Cancelar" |
| S6 | Batch result | Per-document ✔/✘ list |
| S7 | My documents | Table with status chips, search, filters, upload button |
| S8 | Upload | Drop zone, type, title, then review step: anchors found + resolved signers, manual placement |
| S9 | Profile | Data, roles held, signature preview, change signature, change PIN |
| S10 | Verification page | Public; brand header, status badge, signature and document data, check-a-file |
| S11 | Admin: users | Table, import CSV/XLSX, reset PIN, deactivate |
| S12 | Admin: roles | Role key, label, holder, delegate + dates, pending slots count |
| S13 | Admin: document types | Codes, expiry, reminders |
| S14 | Admin: apps | Name, key prefix, types, webhook URL, rotate key, delivery log |
| S15 | Admin: deletions | Requests, approve/reject, scheduled, restore |
| S16 | Admin: audit | Filterable log, export |

### 25.4 Mobile requirements

- Responsive from 360 px width; touch targets ≥ 44 × 44 px.
- PIN and OTP fields use `inputmode="numeric"` and `autocomplete="one-time-code"` for the OTP.
- Signature drawing in landscape; upload uses the camera.
- PWA manifest so users can add the portal to the home screen (no offline mode).
- Phones must reach the server (plant Wi-Fi or VPN) — §32.

### 25.5 Language

UI in Spanish (plant users). Code, API field names and logs in English. Dates `DD/MM/YYYY HH:mm` in UI, ISO 8601 in API.

---

## 26. Legal frame (Mexico)

*Not legal advice; Legal must review before go-live.*

- **Firma electrónica simple.** Article 89 of the Código de Comercio regulates the simple electronic signature; it needs no digital certificate but must meet integrity and authenticity standards. The same article requires express consent and an authentication mechanism. This system provides consent (§12.4), authentication (PIN + Teams OTP), integrity (seal + hashes) and attribution (audit trail). That fits internal approvals.
- **Not covered:** documents that need firma electrónica avanzada (per-person certificate such as SAT e.firma). Keep those out of scope.
- **NOM-151-SCFI-2016** sets the requirements for keeping data messages and digitizing paper documents. It applies to merchants that keep data messages under the Código de Comercio, but a company does not need a constancia for every electronic file, and a file without one does not lose validity. A constancia de conservación pairs the document's SHA digest with a trusted timestamp sealed by an accredited PSC's key. **v1 does not request constancias.** Hook for later: `documentTypes.requiresNom151 = true` → on `document.completed`, send the final SHA-256 to a PSC API and store the returned constancia next to the versions.
- **Data protection:** the system stores employee names, Z, positions, IPs and signature images. Confirm with Legal/HR the privacy notice (aviso de privacidad) for employees under the Ley Federal de Protección de Datos Personales en Posesión de los Particulares.
- **Quality records:** if Calidad documents fall under IATF 16949 record-retention requirements, set retention per document type with Calidad before enabling deletion for those types.

---

## 27. Non-functional requirements

| ID | Category | Requirement |
| --- | --- | --- |
| NFR-01 | Performance | Single signature: confirm → new version available ≤ 10 s p95 for a 20-page PDF |
| NFR-02 | Performance | DOCX conversion ≤ 30 s p95 for 20 pages |
| NFR-03 | Performance | Inbox load ≤ 1.5 s p95 with 500 pending slots |
| NFR-04 | Capacity | 5,000 documents/month, 50 concurrent users without degradation |
| NFR-05 | Availability | 99 % during plant hours (Mon–Sat 06:00–22:00); planned maintenance announced 48 h ahead |
| NFR-06 | Recovery | RPO ≤ 24 h (nightly backup), RTO ≤ 8 h |
| NFR-07 | Time | Server clock NTP-synced, drift < 1 s; all stored times UTC |
| NFR-08 | Browsers | Latest Edge and Chrome (desktop), Chrome Android, Safari iOS |
| NFR-09 | Accessibility | WCAG 2.1 AA for main flows |
| NFR-10 | Observability | `/api/v1/health` and `/admin/status` (queue size, failed jobs, disk usage, last backup, last integrity check) |
| NFR-11 | Maintainability | ESLint + Prettier, TypeScript optional (recommended), ≥ 70 % unit-test coverage on `pdf/`, `auth/`, `audit/` modules |
| NFR-12 | Auditability | Every state change produces an audit entry with actor and time |

---

## 28. Deployment (Ubuntu + PM2)

### 28.1 Server requirements

| Item | Minimum | Recommended |
| --- | --- | --- |
| OS | Ubuntu LTS (same as other Smart Factory servers) | — |
| CPU | 4 vCPU | 8 vCPU |
| RAM | 8 GB | 16 GB |
| Disk | 200 GB SSD for `/srv/esign/data` | 500 GB |
| Network | Reachable from plant LAN and Wi-Fi on 443; outbound HTTPS to Power Automate | — |

### 28.2 Packages

```bash
sudo apt update
sudo apt install -y libreoffice-writer-nogui fonts-crosextra-carlito fonts-crosextra-caladea \
  ttf-mscorefonts-installer fontconfig chrony ufw
# Node.js current LTS via NodeSource or nvm; MongoDB 8 from the official MongoDB repo
sudo npm install -g pm2
pm2 install pm2-logrotate
```

MongoDB as a single-node replica set (`replication.replSetName: rs0`) so multi-document transactions work.

### 28.3 PM2 ecosystem

```js
// /srv/esign/app/ecosystem.config.js
module.exports = {
  apps: [
    {
      name: "esign-api",
      script: "server/dist/api.js",
      cwd: "/srv/esign/app",
      instances: 2,
      exec_mode: "cluster",
      env_file: "/srv/esign/app/.env",
      max_memory_restart: "700M",
      kill_timeout: 10000,
    },
    {
      name: "esign-worker",
      script: "server/dist/worker.js",
      cwd: "/srv/esign/app",
      instances: 1,
      exec_mode: "fork",
      env_file: "/srv/esign/app/.env",
      max_memory_restart: "1500M",
      kill_timeout: 60000, // let running jobs finish
    },
  ],
};
```

```bash
sudo -u esign pm2 start ecosystem.config.js
sudo -u esign pm2 save
sudo pm2 startup systemd -u esign --hp /home/esign
```

Binding to port 443 as a non-root user: `sudo setcap 'cap_net_bind_service=+ep' $(readlink -f $(which node))`, or listen on 8443 and redirect with UFW/iptables. (A reverse proxy such as Nginx is optional and not required by this design.)

### 28.4 Scheduled jobs (inside `esign-worker`, via agenda)

| Job | Schedule |
| --- | --- |
| `reminders` | Every 30 min (sends due reminders, 1 msg/s) |
| `expire-slots` | Every 15 min |
| `webhook-retry` | Every minute |
| `cleanup-tmp` | Hourly |
| `backup` | 01:30 (Mongo), 02:00 (files) — or system cron if IT prefers |
| `integrity-check` | 02:30 |
| `purge-deleted` | 03:00 |
| `preview-cache-trim` | Sunday 04:00 |

### 28.5 Release procedure

1. `git pull` on a tagged release.
2. `npm ci && npm run build` (server + client).
3. `npm run migrate` (idempotent DB migrations).
4. `pm2 reload esign-api` (zero-downtime), `pm2 restart esign-worker`.
5. Smoke test: health, login, verification page of a known signature.

---

## 29. Repository structure

```
esign/
├── frontend/                         # React + Vite
│   ├── public/brand/               # ZF logos, icons, favicon (from brand assets)
│   ├── src/
│   │   ├── app/ (router, providers, theme tokens)
│   │   ├── features/
│   │   │   ├── auth/  inbox/  documents/  signing/  profile/  verify/  admin/
│   │   ├── components/ (Button, StatusChip, PdfViewer, SignaturePad, OtpInput…)
│   │   └── lib/ (api client, sse, hash.ts)
│   ├── tailwind.config.js          # from the ZF Tailwind template
│   ├── src/styles/tokens.css       # CSS variables (§25.2)
│   └── vite.config.ts
├── backend/
│   ├── src/
│   │   ├── api.ts                  # Express bootstrap
│   │   ├── worker.ts               # agenda bootstrap
│   │   ├── config/
│   │   ├── modules/
│   │   │   ├── auth/  users/  roles/  documents/  slots/  signatures/
│   │   │   ├── verify/  apps/  webhooks/  notifications/  admin/  audit/
│   │   ├── pdf/
│   │   │   ├── convert.ts          # LibreOffice
│   │   │   ├── anchors.ts          # detection + regex
│   │   │   ├── stamp.ts            # QR + image + text
│   │   │   ├── seal.ts             # @signpdf
│   │   │   └── hash.ts
│   │   ├── storage/                # atomic writes, paths
│   │   ├── jobs/                   # agenda job definitions
│   │   └── lib/ (crypto, errors, validation, logger)
│   ├── migrations/
│   └── test/ (unit, integration, fixtures/*.docx|pdf)
├── docs/ (this spec, ADRs, API OpenAPI file)
├── ecosystem.config.js
└── package.json (workspaces)
```

An OpenAPI 3.1 file (`docs/openapi.yaml`) is generated from the `zod` schemas and published at `/api/v1/docs` for calling-app developers.

---

## 30. Testing and acceptance criteria

### 30.1 Test levels

| Level | Tooling | Focus |
| --- | --- | --- |
| Unit | Vitest | Anchor regex/grouping, role resolution, PIN rules, OTP lifecycle, hash chain, HMAC |
| Integration | Vitest + mongodb-memory-server | API endpoints, permissions, state transitions, idempotency |
| PDF fixtures | Real plant templates (DOCX/PDF) | Conversion fidelity, anchor detection, stamp position, seal valid in Acrobat Reader |
| End-to-end | Playwright (desktop + mobile viewport) | Login, setup, sign single, sign batch, cancel, verify |
| Security | OWASP ZAP baseline, manual tests | Auth bypass, IDOR, rate limits, upload abuse |
| Load | k6 | NFR-01/03/04 |

### 30.2 Acceptance criteria (pilot sign-off)

| # | Criterion |
| --- | --- |
| AC-01 | A DOCX with 3 tags converts, shows 3 anchors, and tags are invisible in v1 |
| AC-02 | Each signer receives a Teams message and can sign from desktop and phone |
| AC-03 | Each signature creates a new version; version n−1 remains downloadable and unchanged |
| AC-04 | Every published version opens in Adobe Acrobat Reader with a valid (or "unknown CA" until trusted) unbroken seal |
| AC-05 | Editing any published PDF and re-checking it on the verification page shows "no coincide" |
| AC-06 | Scanning the QR with a phone on plant Wi-Fi opens the correct verification page |
| AC-07 | Wrong PIN 5 times locks the user for 15 minutes |
| AC-08 | An OTP cannot be used twice nor for other slots |
| AC-09 | Cancel in the signing modal leaves the slot pending and creates no version |
| AC-10 | Batch of 10 documents signs with one PIN + one OTP and reports per-document results |
| AC-11 | A calling app creates a document by API, receives `signature.completed` and `document.completed` with valid HMAC, and downloads the final PDF |
| AC-12 | Same `Idempotency-Key` twice creates one document |
| AC-13 | Deletion requires the configured approvals, waits the grace period, purges files, keeps the tombstone |
| AC-14 | Nightly integrity job detects a manually altered file and alerts admins |
| AC-15 | Restore from backup on a test VM passes the integrity job |

---

## 31. Build phases

Durations in working weeks for one developer; adjust to the plant calendar (holiday shutdown).

```mermaid
gantt
  title E-Signature Portal — build plan (weeks)
  dateFormat  X
  axisFormat  W%s
  section Foundation
  F0 Setup repo, server, Mongo, PM2, TLS, CI        :f0, 0, 1
  section Core
  F1 Users, roles, PIN, OTP via Power Automate, profile signature :f1, after f0, 2
  F2 Document upload, DOCX conversion, anchors, v1 + seal          :f2, after f1, 3
  F3 Signing (single + batch), stamp, versions, verification page :f3, after f2, 2
  section Integration
  F4 Integration API, webhooks, OpenAPI                            :f4, after f3, 2
  section Operations
  F5 Admin console, deletion flow, backups, integrity job          :f5, after f4, 2
  F6 Security tests, load tests, brand polish                      :f6, after f5, 1
  section Rollout
  F7 Pilot with one area + one calling app                         :f7, after f6, 2
```

| Phase | Exit criteria |
| --- | --- |
| F0 | App reachable over HTTPS on plant network; CI runs tests |
| F1 | User logs in with Z + PIN + Teams code; saves signature from phone |
| F2 | DOCX/PDF upload produces sealed v1 with anchors; owner reviews signers |
| F3 | AC-01 to AC-10 pass |
| F4 | AC-11, AC-12 pass with a test app |
| F5 | AC-13 to AC-15 pass |
| F6 | No high-severity findings open; NFR-01/03/04 met |
| F7 | Pilot users sign real documents; feedback logged; go/no-go for wider rollout |

**Total ≈ 15 weeks** for one developer.

---

## 32. Open items and risks

### 32.1 Information needed

| # | Item | Owner | Needed by |
| --- | --- | --- | --- |
| O1 | ZF logos, icons, fonts, brand guide (colours, clear space) and the ZF Tailwind template | Alan / Communications | F0 |
| O2 | Confirm Teams Workflows webhook trigger + Flow bot chat posting allowed in tenant; service account to own flows | IT | F1 |
| O3 | Exact Z format (regex) | HR / IT | F1 |
| O4 | Source of users/positions for initial import (HR export) | HR | F1 |
| O5 | Seal certificate (.p12) from ZF PKI, or approval for an internal CA; RFC 3161 TSA availability | IT | F2 |
| O6 | TLS certificate and DNS name (`esign.<domain>`) | IT | F0 |
| O7 | Phone access to the server (plant Wi-Fi / VPN) | IT | F3 |
| O8 | Off-server backup target (NAS, path, credentials) | IT | F5 |
| O9 | Consent text and privacy notice approval | Legal / HR | F3 |
| O10 | Document types for pilot and their retention rules (IATF where applicable) | Pilot area / Calidad | F2 |
| O11 | Expected monthly document volume (disk sizing) | Pilot area | F0 |
| O12 | Two-admin deletion rule: confirm who the admins are | Management | F5 |
| O13 | SMTP relay for OTP fallback | IT | F1 |

### 32.2 Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| IT blocks the Power Automate webhook flow | Medium | High (no OTP) | Raise in week 1; email OTP fallback; alternative Teams bot registration |
| DOCX layout shifts after LibreOffice conversion | High | Medium | Install metric-compatible fonts; owner reviews v1; recommend PDF export from calling apps |
| Seal shows "unknown" in Acrobat | High | Low | Deploy CA trust via GPO; explain in user guide; verification page is the primary check |
| Users forget PINs | High | Low | Self-service reset via Teams OTP + admin reset |
| Single developer / bus factor | High | High | This spec, ADRs, OpenAPI, runbook, tests; pair with a second Smart Factory member for reviews |
| Server disk fills up | Medium | High | Capacity alert at 80 %; preview cache trimming; quarterly review |
| Legal challenges a signature | Low | Medium | Audit trail, consent text, seal, hashes; Legal-approved consent |

---

## 33. References

- [Código de Comercio, art. 89 — firma electrónica simple y avanzada (Docusign MX overview)](https://www.docusign.com/es-mx/blog/tipos-de-firmas-electronicas)
- [Consentimiento expreso y autenticación, art. 89 (Docusign MX)](https://www.docusign.com/es-mx/blog/validez-firma-electronica)
- [NOM-151-SCFI-2016 — texto oficial (Secretaría de Economía)](https://platiica.economia.gob.mx/wp-content/uploads/sites/2/PDF_Normas_Publicas/151scfi2016.pdf)
- [NOM-151: alcance y aplicación (Runa HR)](https://runahr.com/mx/recursos/hr-management/nom-151/)
- [NOM-151 preservation certificate structure (Veriff docs)](https://devdocs.veriff.com/docs/mexico-nom-151-certification)
- [Microsoft 365 eSignature overview](https://learn.microsoft.com/microsoft-365/syntex/esignature-overview)
- [Open-source e-signature references: DocuSeal vs OpenSign](https://openalternative.co/compare/docuseal/vs/opensign)
- [QR verification with SHA-256 audit trail (PDF Verified)](https://www.producthunt.com/products/pdf-verified)
- Libraries: `pdf-lib`, `pdfjs-dist`, `@signpdf/signpdf`, `qrcode`, `sharp`, `signature_pad`, `agenda`, `argon2`, `helmet`, `zod`, `pino`
