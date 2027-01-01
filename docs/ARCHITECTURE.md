# RepairLoop — System Architecture

RepairLoop is a full-stack sustainable repair marketplace built with a decoupled React/Vite frontend, a modular Express 5 REST API backend, and Supabase (PostgreSQL, Auth, Storage, Realtime).

## High-Level Architecture

```mermaid
flowchart LR
    User["Customer / Repairer Browser"]
    Vercel["React + Vite SPA (Vercel)"]
    API["Express 5 REST API (Render / Docker)"]
    Auth["Supabase Auth"]
    DB["Supabase PostgreSQL + RLS + Atomic RPC"]
    Storage["Supabase Storage (repair-images)"]
    RT["Supabase Realtime"]
    OSM["OpenStreetMap / Leaflet Tiles"]
    RZP["Razorpay Test Mode"]
    AI["Gemini API (Optional)"]

    User --> Vercel
    Vercel -->|"Bearer JWT"| API
    Vercel --> Auth
    Vercel --> Storage
    Vercel --> RT
    Vercel --> OSM
    API --> Auth
    API --> DB
    API --> RZP
    API --> AI
```

## User Workflow

```mermaid
flowchart TD
    A["Customer registers / logs in"] --> B["Adds damaged item + photos"]
    B --> C["Publishes repair request"]
    C --> D["Repairers discover request & submit quotations"]
    D --> E["Customer compares quotations & accepts one (Atomic RPC)"]
    E --> F["Job assigned · Other quotes rejected · Chat & notifications created"]
    F --> G["Repairer progresses status: in_progress → ready_for_delivery → completed"]
    G --> H["Customer confirms completion"]
    H --> I["Test-mode payment (optional) + Review & rating"]
    I --> J["Sustainability analytics updated from real DB records"]
```

## Key Engineering Decisions

1. **Controlled Repair State Machine (`server/src/utils/constants.js`):** Every status transition is validated server-side (`assigned → in_progress → ready_for_delivery → completed`) with full audit logging in `repair_status_history`.
2. **Atomic Quotation Acceptance (`public.accept_estimate`):** Uses row-level `FOR UPDATE` locks inside a PostgreSQL transaction so concurrent accepts can never assign two repairers to one request.
3. **Graceful Migration Compatibility:** When optional new tables or columns from `001_repairloop_schema.sql` have not yet been applied to Supabase, backend routes degrade gracefully with explicit `MIGRATION_REQUIRED` notices instead of crashing existing functionality.
4. **Honest Sustainability Methodology:**
   - **Money saved** is computed ONLY when the owner provides an explicit replacement value: `max(0, estimated_value - agreed_repair_cost)`.
   - **Waste avoided (estimated)** combines explicit owner-supplied weights with conservative lower-bound category reference masses (Electronics 1.5 kg, Appliances 6.5 kg, Bicycle 13 kg, Furniture 12 kg, Camera 0.7 kg, Clothing 0.6 kg, Other 1.5 kg). Clearly labeled as estimated.
   - **CO₂e claims** are intentionally omitted rather than invented without brand/region-specific lifecycle factors.
5. **Security-by-Default:** Helmet headers, strict CORS allowlist, rate limiting, Zod validation, server-side RBAC, least-privilege RLS policies, HMAC-SHA256 `timingSafeEqual` payment verification, and zero secrets in frontend code.
