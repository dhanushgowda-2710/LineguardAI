# LienGuard v2

> **LienGuard organises evidence. It does not decide innocence and cannot release money.**

## What It Is

LienGuard v2 is a case-evidence organiser and hold-size checker for account holders (merchants) and human reviewers (bank nodal officers or investigating officers) dealing with bank account freezes or lien markings after a cyber-fraud complaint. For a disputed transaction, it:

- Collects the freeze/lien notice, bank statement CSV, and optional supporting bills.
- Runs deterministic Python checks (never AI) to tag every claim as **VERIFIED**, **CLAIMED**, or **CONFLICTING** with a one-line explanation of what exactly is verified.
- Compares the held/frozen amount against the disputed amount (`Hold Check`), checks post-credit minimum balance (`Coverage Check` with fungibility caveats), computes descriptive-only account observations, and lists calendar-day timelines marked `UNVERIFIED` until confirmed against official SOPs.
- Seals every action in an append-only SHA-256 hash-chain audit log and exports a 12-section review report PDF plus two draft request letters (`hold_details` and `hold_review`).

## What It Is Not

- **Not a guilt or innocence judge** — assigns zero innocence scores, risk scores, or good/bad rankings.
- **Not legal advice** — letters are drafts marked `DRAFT - review before sending` and use request wording (`"we request"`), never demand wording.
- **Not an automatic unfreeze tool** — never orders or executes release of funds.

## Non-Goals (Deliberately Excluded)

- No innocence, risk, or "bona-fide" score, and no blocking based on one.
- No automatic unfreezing or 90-day automatic release engine.
- No live bank, police, CFCFRMS, GST, or Account Aggregator connections.
- No tracing of physical rupees across mixed funds (`money is fungible`).
- No AI in matching, totals, hold checks, coverage, observations, deadlines, or report text (AI is optional and restricted to reading uploaded documents into human-confirmed JSON proposals).

## Architecture

```mermaid
flowchart LR
  UI["React + Vite Frontend (:5173)\nWizard · Recharts · React Flow"] -->|"JSON / Multipart / PDF"| API["FastAPI Backend (:8000)"]
  API -->|"LIENGUARD_AI_MODE=mock|live"| AI["AI Extractor (extract.py)\nMock Fixtures / Gemini Structured Output"]
  API -->|"Deterministic Python (No AI)"| ENG["Engine\nreconcile · hold_check · coverage\nobservations · deadlines · graph"]
  ENG -->|"Rules & Timelines"| CFG["rules_config.json\n(verified=false)"]
  API -->|"SQLAlchemy ORM + SHA-256 Chain"| DB["SQLite + backend/data/<case_id>/"]
  API -->|"ReportLab + DejaVuSans TTF"| PDF["12-Section Report PDF\n& 2 Draft Request Letters"]
```

## What Is Simulated

| Component | Status | Notes |
| --- | --- | --- |
| Sample scenarios (`S1`–`S8`) | **Simulated** | Synthetic merchants, fictional names, synthetic `SIMUTR*` references, and fictional balances (`BANK_FEED_SIMULATED`). |
| Upstream account trails (`S7`) | **Simulated** | Victim → Layer A → Layer B → gap (`?`) → merchant records exist only in simulated demo presets. |
| AI document reader (`LIENGUARD_AI_MODE=mock`) | **Simulated (Offline)** | Returns deterministic fixtures matching `S1` and `S3` with zero internet calls; switch to `live` with `GEMINI_API_KEY` + `GEMINI_MODEL`. |
| Deterministic checks, audit chain & PDFs | **Real** | Pure Python matching (`rapidfuzz`), integer-paise arithmetic, SHA-256 hash chain, SQLite persistence, and ReportLab PDF generation. |
| Bank / CFCFRMS / GST / AA APIs | **Not included** | No external government or banking integrations exist. |

## Quick Start

1. **Environment**: Copy `.env.example` to `.env` (default `LIENGUARD_AI_MODE=mock` works completely offline).
2. **Backend**:
   ```bash
   cd backend
   python -m venv .venv
   .venv\Scripts\activate      # Windows (or source .venv/bin/activate on Linux/macOS)
   pip install -r requirements.txt
   uvicorn app.main:app --reload --port 8000
   ```
   Startup automatically initializes SQLite and pre-loads `demo-s1` through `demo-s8`.
3. **Frontend**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
4. **Open**:
   - Main app (Case Intake & Workspace): `http://localhost:5173/`
   - Guided Demo Tour (`S1 -> S3 -> S4`): `http://localhost:5173/demo`
   - API docs: `http://127.0.0.1:8000/docs`
5. **Reset Demo State**: Run `bash scripts/reset_demo.sh` to wipe `backend/data/`, regenerate `S1`–`S8`, and re-seed SQLite.
