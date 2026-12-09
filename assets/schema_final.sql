-- =============================================================================
-- AI Film Assets Platform — schema_final.sql
-- PostgreSQL 16+.  14 tables.  The complete schema in ONE file.
--
-- WHAT THIS FILE IS
--   The final schema: 0001_initial_schema with the changes of 0002, 0003 and
--   0004 folded in. Running this one file on an EMPTY database gives the same
--   tables, columns, rules and indexes as running the four migrations in order.
--
-- WHEN TO USE IT
--   * To build a NEW database: run only this file.
--   * A database that already ran 0001-0004 is already in this state.
--     Do NOT run this file on it; it would fail on the first CREATE TABLE.
--   * Once this file has been run against a shared database (Neon), never
--     edit it again; add a new numbered migration for the next change.
--
-- HOW TO READ IT
--   Each table starts with what it is for and why it exists.
--   Each column has a comment above it: what it holds, an example, and why.
--   Each constraint/index says which rule it protects.
--
-- -----------------------------------------------------------------------------
-- THE MODEL IN ONE PARAGRAPH
-- -----------------------------------------------------------------------------
--   An ORGANIZATION owns everything: a credit wallet, projects, jobs and
--   assets. A person has one PERSONAL org; a team is one TEAM org; a user can
--   belong to many orgs. A user submits a JOB (e.g. text-to-speech); an org
--   may have up to 4 jobs active at once. Credits are HELD from the org's
--   wallet, a worker calls the AI provider (one JOB_ATTEMPT), the result is
--   saved as an ASSET (an audio clip or a designed voice), and the job is
--   charged for the real output; anything not used goes back. Every wallet
--   change is written to an append-only CREDIT_LEDGER.
--
--   organizations ─┬─ users (home org) ── memberships (user <-> org, many-to-many)
--                  ├─ credit_accounts (wallet) ── credit_ledger (history)
--                  ├─ projects ── assets (filed under a project)
--                  └─ jobs ── job_attempts ── assets
--   pricing_rules ── pricing_rule_ledger (price versions)      platform_budgets
--
-- -----------------------------------------------------------------------------
-- DESIGN DECISIONS (and why)
-- -----------------------------------------------------------------------------
--   D1  The database is the last line of defence. Rules that protect money or
--       tenant isolation are constraints/triggers here, not only app code,
--       because app checks get skipped by bugs, scripts and admin tools.
--   D2  Money is whole numbers. Credits are bigint; provider cost is bigint
--       micro-USD (1 USD = 1,000,000). Floats round wrongly.
--   D3  Fixed-choice columns are text + CHECK, not Postgres ENUM. Both reject
--       bad values; a CHECK is easier to change while the product is moving.
--   D4  Yes/no states are boolean (is_active, is_archived, enabled).
--   D5  History is append-only (credit_ledger, pricing_rule_ledger,
--       admin_audit): rows can never be edited or deleted, so the past can
--       always be explained. Mistakes are fixed by adding a new row.
--   D6  One fact, one place. A value that can be read through a foreign key is
--       not copied. The few deliberate copies are marked "DELIBERATE COPY" and
--       are kept correct by a foreign key or a maintenance check.
--   D7  (id, org_id) composite foreign keys stop a row in one org pointing at
--       another org's row.
--   D8  Errors and reasons are CODES (UPPER_SNAKE_CASE), not sentences, so
--       they can be counted, filtered and translated. Free text goes to logs.
--   D9  A real column is kept only if it means the same thing for every row.
--       What only some kinds have lives in JSON: jobs.billing_details for the
--       numbers of a service, assets.details for the fields of an asset type.
--   D10 A paid AI call is never repeated automatically. job_attempts.phase
--       records whether a call may have gone out.
--
-- -----------------------------------------------------------------------------
-- CHANGE LOG (decisions made while designing this schema, newest last)
-- -----------------------------------------------------------------------------
--   C1  provider_controls table removed; the on/off switch became
--       pricing_rules.enabled.            Why: one place to price AND enable a model.
--   C2  Customer price is a fixed credit rate (TTS 5/min, Voice Design
--       12/voice, SFX & BGM 22/min) instead of provider cost x markup.
--                                         Why: simple, predictable prices.
--   C3  Per-minute rates are charged on OUTPUT audio length only.
--                                         Why: the user pays for what they receive.
--   C4  Organization model: the org owns the wallet; users.org_id is the
--       user's own PERSONAL org; memberships lets a user join many orgs.
--                                         Why: individuals and teams work the same way.
--   C5  projects table added; every project belongs to exactly one org.
--                                         Why: group work by film.
--   C6  TTS credits are reserved from input tokens x 0.55 s/token, then
--       settled on the real audio length. Voice Design is a flat charge.
--                                         Why: audio length is unknown before generation.
--   C7  effective_from removed from pricing; the highest version is the
--       current price.                    Why: keep it simple, no scheduling.
--   C8  input_tokens / estimated / billed output length moved from columns
--       into jobs.billing_details (jsonb). Why: they only apply to some services (D9).
--   C9  Pricing split into pricing_rules (stable id + switch) and
--       pricing_rule_ledger (versions). Jobs point at rule id + version.
--                                         Why: price history without changing ids.
--   C10 Normalization pass: removed jobs.provider/model/media_type,
--       job_attempts.org_id/provider/model, memberships.org_kind.
--                                         Why: they were copies of other rows (D6).
--   C11 updated_at is set by a trigger; all two-state statuses became booleans.
--                                         Why: consistency; the app cannot forget.
--   C12 assets.project_id added.          Why: assets are organized under projects.
--   C13 failure_reason -> failure_code, internal_error_reason ->
--       internal_error_code, credit_ledger.reason -> reason_code.
--                                         Why: codes, not text (D8).
--   C14 credit_reservations table merged into jobs (reserved_credits,
--       charged_credits); the ledger points at job_id.
--                                         Why: it was strictly one row per job.
--   --- C15 to C20 were first written as migrations 0002, 0003 and 0004 ---
--   C15 assets.details (jsonb) added.     Why: type-specific fields need a home.
--   C16 assets.duration_ms moved into details->'duration_ms'.
--                                         Why: an image has no length, so it is
--                                         not universal (D9).
--   C17 assets.media_type may be 'voice'. Why: a designed voice is an asset too:
--                                         it belongs to an org, is made by a job,
--                                         has one file (its sample) and can be
--                                         deleted.
--   C18 An audio clip stores the voices it used in details->'voices'.
--                                         Why: the library can show and filter
--                                         by voice without opening the job.
--                                         DELIBERATE COPY of the job's input,
--                                         safe because a job's input never
--                                         changes after it is saved.
--   C19 output_ms_per_input_token is required for every per-minute service
--       (tts 550, sfx 800, bgm 800), not for tts only.
--                                         Why: sfx and bgm requests carry no
--                                         duration, so they need an estimate too.
--   C20 An org may have up to 4 active jobs (was 1). The unique index became a
--       trigger that counts.              Why: a team, or one person with
--                                         several clips to make, should not wait
--                                         for each job to end.
--
-- -----------------------------------------------------------------------------
-- STILL OPEN (not decided yet)
-- -----------------------------------------------------------------------------
--   O1  A TEAM's OWNER is only a role label. Nothing here guarantees a team
--       keeps at least one owner; the backend must, or add a trigger later.
--   O2  project_id is optional on jobs and assets (work may sit outside a project).
--   O3  admin_audit.reason and pricing_rule_ledger.reason are still free text.
--   O4  A designed voice has a home (an asset with media_type 'voice', C17),
--       but the Voice Design job flow itself is a later phase.
--   O5  "At most 2 RECONCILING jobs per org" is enforced in the app, not here.
--   O6  A 'designed' voice id inside JSON (a job's input, a clip's details)
--       cannot be a foreign key. Submit job must check that it is an ACTIVE
--       voice asset of the same org.
--
-- -----------------------------------------------------------------------------
-- COLUMN TYPES USED
-- -----------------------------------------------------------------------------
--   uuid         random unique id, e.g. 3f2a9c1e-...   (cannot be guessed)
--   text         short string; fixed-choice ones carry a CHECK list
--   boolean      true / false
--   bigint       whole number for credits and micro-USD
--   integer      smaller whole number (versions, milliseconds)
--   timestamptz  date + time stored in UTC
--   date         calendar day (used for budget months)
--   jsonb        structured JSON, only for data whose shape varies
-- =============================================================================


-- =============================================================================
-- 0. SHARED HELPERS
-- =============================================================================

-- Used by append-only tables (D5): any UPDATE or DELETE raises an error.
CREATE FUNCTION forbid_update_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;


-- Sets updated_at to "now" on every UPDATE (C11), so it is always right even
-- if the app forgets. Attached to tables in section 8.
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


-- =============================================================================
-- 1. IDENTITY & ORGANIZATIONS
-- =============================================================================
--
-- First login runs in ONE transaction, in this order:
--   1. INSERT organizations   (kind = 'PERSONAL')
--   2. INSERT users           (org_id = that org)
--   3. INSERT memberships     (that org, that user, role = 'OWNER')
--   4. INSERT credit_accounts (that org, 0 credits)
-- Step 2 needs the row from step 3; that link is checked at COMMIT (see
-- users_home_membership_fk), so this order works.

-- -----------------------------------------------------------------------------
-- organizations — the owner of everything (wallet, projects, jobs, assets).
-- Why: individuals and teams are handled the same way; only `kind` differs (C4).
-- -----------------------------------------------------------------------------
CREATE TABLE organizations (
  -- Org id. Appears in API routes as /v1/orgs/:orgId/...
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 'PERSONAL' = one person's own org; 'TEAM' = shared by several users.
  -- Fixed for life (trigger below).
  kind        text NOT NULL CHECK (kind IN ('PERSONAL', 'TEAM')),
  -- Display name, 1-200 chars, e.g. 'Ravi personal', 'Studio Team'.
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- true = normal; false = suspended by an admin (no new jobs, no spending).
  is_active   boolean NOT NULL DEFAULT true,
  -- When the org was created / last changed.
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Rule: an org's kind never changes (a personal org cannot become a team).
-- Why a trigger: other rules depend on the kind staying what it was.
CREATE FUNCTION organizations_kind_is_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'organizations.kind cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organizations_kind_fixed
  BEFORE UPDATE OF kind ON organizations
  FOR EACH ROW EXECUTE FUNCTION organizations_kind_is_fixed();

-- -----------------------------------------------------------------------------
-- users — one row per login identity from Cognito.
-- Why no password column: Cognito handles sign-in; we only store who they are.
-- A Google login and an email/password login are two different rows, even
-- with the same email (accounts are never merged by email).
-- -----------------------------------------------------------------------------
CREATE TABLE users (
  -- Our own user id. Every other table refers to this, never to Cognito's id.
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The user's HOME org: their own PERSONAL org (C4). Required, so every user
  -- always belongs to at least one org.
  org_id      uuid NOT NULL REFERENCES organizations(id),
  -- Which Cognito user pool issued the login (a URL).
  issuer      text NOT NULL,
  -- Cognito's permanent id for this person (the "sub" claim). Never changes.
  auth_sub    text NOT NULL,
  -- Email, for display and admin search only. Personal data (PII). NOT unique.
  email       text,
  -- true = normal; false = suspended by an admin.
  is_active   boolean NOT NULL DEFAULT true,
  -- When the user first logged in / last changed.
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  -- One row per Cognito identity (also makes two simultaneous first logins safe).
  CONSTRAINT users_identity_uq UNIQUE (issuer, auth_sub),
  -- A personal org is the home of exactly one user.
  CONSTRAINT users_org_uq UNIQUE (org_id)
  -- (users_home_membership_fk is added after memberships exists)
);

-- Rule: the home org must be PERSONAL, never a TEAM.
-- Why a trigger: the kind lives on organizations and is not copied here (C10).
CREATE FUNCTION users_home_org_must_be_personal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = NEW.org_id AND kind = 'PERSONAL') THEN
    RAISE EXCEPTION 'users.org_id must point to a PERSONAL organization';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_home_org_personal
  BEFORE INSERT OR UPDATE OF org_id ON users
  FOR EACH ROW EXECUTE FUNCTION users_home_org_must_be_personal();

-- -----------------------------------------------------------------------------
-- memberships — which user is in which org, and with what role.
-- Why a table and not a list of user ids on the org: each id is checked
-- against users, each member has a role, and two people joining at the same
-- time cannot overwrite each other.
--   Users in an org:  SELECT user_id FROM memberships WHERE org_id = $1 AND is_active;
-- -----------------------------------------------------------------------------
CREATE TABLE memberships (
  -- The org.
  org_id      uuid NOT NULL REFERENCES organizations(id),
  -- The user who belongs to it.
  user_id     uuid NOT NULL REFERENCES users(id),
  -- 'OWNER' or 'MEMBER'. In a TEAM this is only a label: what an owner may do
  -- is decided by the backend's permission checks (O1).
  role        text NOT NULL CHECK (role IN ('OWNER', 'MEMBER')),
  -- true = has access; false = access revoked (row kept for history).
  is_active   boolean NOT NULL DEFAULT true,
  -- When they joined / last changed.
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  -- A user appears at most once per org.
  PRIMARY KEY (org_id, user_id)
);

-- Rule: a PERSONAL org has exactly one member — the user whose home org it
-- is — and that member is its OWNER. TEAM orgs are not restricted.
CREATE FUNCTION memberships_personal_org_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organizations WHERE id = NEW.org_id AND kind = 'PERSONAL')
     AND (NEW.role <> 'OWNER'
          OR NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND org_id = NEW.org_id))
  THEN
    RAISE EXCEPTION 'a PERSONAL organization has exactly one member: its owner';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER memberships_personal_org_guard
  BEFORE INSERT OR UPDATE OF org_id, user_id, role ON memberships
  FOR EACH ROW EXECUTE FUNCTION memberships_personal_org_guard();

-- Speeds up "which orgs is this user in?" (org switcher, GET /v1/orgs).
CREATE INDEX memberships_user_idx ON memberships (user_id);

-- Rule: a user must be a member of their own home org, and that membership
-- cannot be deleted. DEFERRABLE INITIALLY DEFERRED = checked at COMMIT, so the
-- user row can be inserted before its membership row during first login.
ALTER TABLE users
  ADD CONSTRAINT users_home_membership_fk
  FOREIGN KEY (org_id, id) REFERENCES memberships (org_id, user_id)
  DEFERRABLE INITIALLY DEFERRED;

-- -----------------------------------------------------------------------------
-- platform_admins — people who run the platform (grant credits, set prices).
-- Why separate from memberships: owning an org must never make someone a
-- platform admin. Rows are created by a bootstrap script or another admin,
-- never through a public endpoint.
-- -----------------------------------------------------------------------------
CREATE TABLE platform_admins (
  -- The admin. Primary key, so a user is listed at most once.
  user_id     uuid PRIMARY KEY REFERENCES users(id),
  -- true = admin rights in force; false = revoked (row kept for history).
  is_active   boolean NOT NULL DEFAULT true,
  -- Which admin granted the rights. Empty = created by the bootstrap script.
  granted_by  uuid REFERENCES users(id),
  -- When granted / last changed.
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- projects — a folder inside an org, e.g. one film (C5).
-- A project belongs to exactly ONE org. It has no wallet of its own: jobs in
-- it spend the org's wallet, and the org's members can see it.
-- -----------------------------------------------------------------------------
CREATE TABLE projects (
  -- Project id.
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The one org this project belongs to. Required.
  org_id       uuid NOT NULL REFERENCES organizations(id),
  -- Project name, 1-200 chars, e.g. 'Short Film A'.
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- Optional notes, up to 2000 chars.
  description  text CHECK (description IS NULL OR length(description) <= 2000),
  -- false = in use; true = archived (hidden, name freed, history kept).
  is_archived  boolean NOT NULL DEFAULT false,
  -- The user who created it. Must be a member of the org (constraint below).
  created_by   uuid NOT NULL,
  -- When created / last changed.
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- Lets jobs and assets reference (project, org) together (D7).
  CONSTRAINT projects_id_org_uq UNIQUE (id, org_id),
  -- Only a member of the org can create a project in it.
  CONSTRAINT projects_creator_member_fk
    FOREIGN KEY (org_id, created_by) REFERENCES memberships (org_id, user_id)
);
-- Rule: no two non-archived projects in one org share a name (case ignored).
CREATE UNIQUE INDEX projects_active_name_uq
  ON projects (org_id, lower(name)) WHERE NOT is_archived;
-- Speeds up "list this org's projects, newest first".
CREATE INDEX projects_org_idx ON projects (org_id, created_at DESC);


-- =============================================================================
-- 2. PRICING & PLATFORM BUDGET
-- =============================================================================
--
-- Two different kinds of money:
--   * pricing_rules + pricing_rule_ledger = what the CUSTOMER pays (credits).
--   * platform_budgets                    = what WE pay providers (real USD), capped.
--
-- How credits are calculated (done in app code, whole numbers only):
--
--   TTS — 5 credits per minute of OUTPUT audio (C2, C3, C6)
--     Reserve: estimated_output_ms = input_tokens x output_ms_per_input_token (550 = 0.55 s)
--              reserved_credits    = ceil(estimated_output_ms x 5 / 60000)
--     Settle:  charged_credits     = ceil(billed_output_ms x 5 / 60000), never above reserved
--     e.g. 100 tokens -> 55 s -> reserve 5; real audio 42 s -> charge 4, return 1
--
--   VOICE DESIGN — 12 credits per voice
--     Reserve 12, charge exactly 12. No multiplier.
--
--   SFX / BGM — 22 credits per minute of OUTPUT audio (C19)
--     The user types a description only, never a duration. Same steps as TTS,
--     with its own factor:
--     Reserve: estimated_output_ms = input_tokens x output_ms_per_input_token (800 = 0.8 s)
--              reserved_credits    = ceil(estimated_output_ms x 22 / 60000)
--     Settle:  charged_credits     = ceil(billed_output_ms x 22 / 60000), never above reserved
--     e.g. 13 tokens -> 10.4 s -> reserve 4; real audio 9.8 s -> charge 4
--
--   The charge can never be more than the hold. A short description that
--   produces a long clip is charged for the estimate only, and the platform
--   pays the difference. Raise the factor if that happens often.

-- -----------------------------------------------------------------------------
-- pricing_rules — one row per priced model: WHAT is sold + its on/off switch.
-- Why split from the prices (C9): this row's id never changes, so jobs and
-- everything else can point at it while the price itself gets new versions.
-- Only `enabled` may change after creation (trigger below).
--   Pause a provider:  UPDATE pricing_rules SET enabled = false WHERE provider = 'gemini';
--   A model with no row here cannot be used at all.
-- -----------------------------------------------------------------------------
CREATE TABLE pricing_rules (
  -- Stable rule id. Jobs store this.
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Kind of job being priced: 'tts', 'voice_design', 'sfx' or 'bgm'.
  service       text NOT NULL CHECK (service IN ('tts', 'voice_design', 'sfx', 'bgm')),
  -- AI company that runs it. 'mock' = fake provider for tests (no real cost).
  -- A fixed list catches typos such as 'gemni'.
  provider      text NOT NULL CHECK (provider IN ('mock', 'gemini', 'openrouter')),
  -- Exact model id sent to the provider.
  model         text NOT NULL,
  -- How the customer is charged: 'PER_OUTPUT_MINUTE' (tts, sfx, bgm) or
  -- 'PER_ITEM' (voice_design). Lives here because it never changes per model.
  billing_unit  text NOT NULL CHECK (billing_unit IN ('PER_OUTPUT_MINUTE', 'PER_ITEM')),
  -- The kill switch (C1). false = no new jobs and the worker will not call it.
  -- Starts false so nothing goes live by accident.
  enabled       boolean NOT NULL DEFAULT false,
  -- Admin who added the model. Empty = seed script.
  created_by    uuid REFERENCES users(id),
  -- When added / when `enabled` was last flipped.
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  -- One rule per model per service.
  CONSTRAINT pricing_rules_model_uq UNIQUE (service, model),
  -- Rule: each service uses the billing unit that makes sense for it.
  CONSTRAINT pricing_rules_unit_matches_service_ck CHECK (
       (service IN ('tts', 'sfx', 'bgm') AND billing_unit = 'PER_OUTPUT_MINUTE')
    OR (service = 'voice_design'         AND billing_unit = 'PER_ITEM')
  ),
  -- Lets jobs reference (id, service) so a job's service must match its rule.
  CONSTRAINT pricing_rules_id_service_uq UNIQUE (id, service)
);
-- Speeds up "all rules of this provider" (used when pausing a provider).
CREATE INDEX pricing_rules_provider_idx ON pricing_rules (provider);

-- Rule: rules cannot be deleted, and only `enabled` may change.
-- Why: old jobs must always be able to show what they were priced with.
CREATE FUNCTION pricing_rules_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pricing_rules rows cannot be deleted; disable the rule instead';
  END IF;
  IF (to_jsonb(NEW) - 'enabled' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'enabled' - 'updated_at') THEN
    RAISE EXCEPTION 'pricing_rules: only "enabled" may change; add a version to pricing_rule_ledger to change a price';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER pricing_rules_guard
  BEFORE UPDATE OR DELETE ON pricing_rules
  FOR EACH ROW EXECUTE FUNCTION pricing_rules_guard();

-- -----------------------------------------------------------------------------
-- pricing_rule_ledger — every price version of every rule. Append-only (D5).
-- To change a price, INSERT the next version; it takes effect immediately (C7).
--   Current price:  SELECT * FROM pricing_rule_ledger
--                   WHERE pricing_rule_id = $1 ORDER BY version DESC LIMIT 1;
-- -----------------------------------------------------------------------------
CREATE TABLE pricing_rule_ledger (
  -- The rule this price belongs to.
  pricing_rule_id                   uuid NOT NULL REFERENCES pricing_rules(id),
  -- Version number: 1, 2, 3 ... The highest one is the current price.
  version                           integer NOT NULL CHECK (version > 0),

  -- Customer price in credits per billing unit: 5 (tts), 12 (voice), 22 (sfx/bgm).
  credits_per_unit                  bigint NOT NULL CHECK (credits_per_unit > 0),
  -- Per-minute services (tts, sfx, bgm): milliseconds of audio expected per
  -- input token. 550 for tts, 800 for sfx and bgm (C6, C19). Each model keeps
  -- its own value. Used to work out how many credits to hold. Must be empty
  -- for per-item services (voice_design).
  output_ms_per_input_token         integer CHECK (output_ms_per_input_token > 0),

  -- What one billing unit costs US, in micro-USD (per output minute or per
  -- voice). Used only for the platform budget and margin; never for credits.
  provider_cost_micro_usd_per_unit  bigint NOT NULL CHECK (provider_cost_micro_usd_per_unit >= 0),

  -- Why the price was set or changed, e.g. 'Launch price'. Free text (O3).
  reason                            text,
  -- Admin who added this version. Empty = seed script.
  created_by                        uuid REFERENCES users(id),
  -- When this version was added (= when it took effect).
  created_at                        timestamptz NOT NULL DEFAULT now(),

  -- A rule cannot have the same version number twice.
  PRIMARY KEY (pricing_rule_id, version)
);

-- Rule: price versions can never be edited or deleted.
CREATE TRIGGER pricing_rule_ledger_append_only
  BEFORE UPDATE OR DELETE ON pricing_rule_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();

-- Rule: the token factor is required when the rule is billed PER_OUTPUT_MINUTE
-- (tts, sfx, bgm) and must be empty when it is billed PER_ITEM (voice_design).
-- Why a trigger: the billing unit is on pricing_rules, not on this table.
CREATE FUNCTION pricing_rule_ledger_multiplier_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rule_unit text;
BEGIN
  SELECT billing_unit INTO rule_unit FROM pricing_rules WHERE id = NEW.pricing_rule_id;
  IF (rule_unit = 'PER_OUTPUT_MINUTE') <> (NEW.output_ms_per_input_token IS NOT NULL) THEN
    RAISE EXCEPTION 'output_ms_per_input_token is required for per-minute prices (tts, sfx, bgm) and must be empty for per-item prices (voice_design)';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER pricing_rule_ledger_multiplier_guard
  BEFORE INSERT ON pricing_rule_ledger
  FOR EACH ROW EXECUTE FUNCTION pricing_rule_ledger_multiplier_guard();

-- The same explanation, stored in the database so tools such as psql (\d+) show it.
COMMENT ON COLUMN pricing_rule_ledger.output_ms_per_input_token IS
  'Per-minute services (tts, sfx, bgm): milliseconds of audio expected per input token. 550 for tts, 800 for sfx and bgm. Used to work out how many credits to hold. Empty for per-item services.';

-- -----------------------------------------------------------------------------
-- platform_budgets — OUR monthly spending cap on AI providers. One row per month.
-- Why: a bug, abuse or a retry loop must not run up a large provider bill.
-- Before each provider call the worker checks
--   committed + reserved + this call's estimated cost <= limit.
-- There is deliberately no CHECK enforcing that: a provider can charge more
-- than expected, and that real cost must still be recordable.
-- -----------------------------------------------------------------------------
CREATE TABLE platform_budgets (
  -- First day of the month (UTC), e.g. 2026-12-01. One row per month.
  month                date PRIMARY KEY CHECK (EXTRACT(DAY FROM month) = 1),
  -- Most we allow ourselves to spend that month, in micro-USD (50000000 = $50).
  limit_micro_usd      bigint NOT NULL CHECK (limit_micro_usd >= 0),
  -- Cost confirmed as spent so far.
  committed_micro_usd  bigint NOT NULL DEFAULT 0 CHECK (committed_micro_usd >= 0),
  -- Cost held for calls in progress or whose cost is still unknown.
  -- Why: stops two jobs at the same moment both spending the last dollar.
  reserved_micro_usd   bigint NOT NULL DEFAULT 0 CHECK (reserved_micro_usd >= 0),
  -- When the row was created / when spending last moved.
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);


-- =============================================================================
-- 3. CREDIT WALLET
-- =============================================================================

-- -----------------------------------------------------------------------------
-- credit_accounts — an org's wallet: its current credit balance. One per org.
-- Created with zeros when the org is created. All members of a TEAM share it.
-- DELIBERATE COPY (D6): the balance equals the sum of credit_ledger rows. It
-- is stored so "enough credits?" can be checked and updated on ONE locked row:
--   UPDATE credit_accounts SET available = available - $2, reserved = reserved + $2
--   WHERE org_id = $1 AND available >= $2;      -- no row returned = not enough
-- Maintenance compares it with the ledger and alerts on any difference.
-- -----------------------------------------------------------------------------
CREATE TABLE credit_accounts (
  -- The org that owns this wallet. Primary key, so an org has exactly one.
  org_id      uuid PRIMARY KEY REFERENCES organizations(id),
  -- Credits that can be spent right now. Can never go below 0.
  available   bigint NOT NULL DEFAULT 0 CHECK (available >= 0),
  -- Credits held for jobs still in progress. Can never go below 0.
  reserved    bigint NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  -- When the wallet was created / when the balance last moved.
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);


-- =============================================================================
-- 4. JOBS & ATTEMPTS
-- =============================================================================
--
-- Job life:   ACCEPTED -> PROCESSING -> COMPLETED            (charged)
--                              |-----> FAILED                (refunded)
--                              `-----> RECONCILING -> COMPLETED or FAILED
--             ACCEPTED -> FAILED  (never started before dispatch_deadline)

-- -----------------------------------------------------------------------------
-- jobs — one customer request ("turn this script into speech").
-- Created when the user clicks Generate; updated until COMPLETED or FAILED.
-- The row is also the instruction to run the job: there is no separate queue
-- table, the worker and the 15-minute maintenance run read it from here.
-- It also carries the job's credits (C14): no separate reservations table.
-- -----------------------------------------------------------------------------
CREATE TABLE jobs (
  -- Job id, returned to the user at once so the frontend can poll it.
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The org whose wallet pays and that owns the result.
  org_id                  uuid NOT NULL REFERENCES organizations(id),
  -- Project the job was submitted under. Optional (O2). Same org only.
  project_id              uuid,
  -- The user who clicked Generate. Must be a member of org_id.
  requested_by            uuid NOT NULL,
  -- Kind of job: 'tts', 'voice_design', 'sfx' or 'bgm'. Tells you which fields
  -- to expect in billing_details. DELIBERATE COPY of pricing_rules.service,
  -- kept equal by jobs_pricing_rule_fk. Provider and model are NOT copied:
  -- read them from pricing_rules (C10).
  service                 text NOT NULL,

  -- What the user asked for, cleaned and validated, e.g. for tts
  -- {"speakers":[{"name":"Maya","voice_id":"kore","voice_kind":"builtin"}],
  --  "turns":[{"speaker":"Maya","text":"Welcome to the film."}]}
  -- and for sfx / bgm {"prompt":"Door slams shut"}.
  -- voice_kind is 'builtin' (a catalog name) or 'designed' (the id of a voice
  -- asset of the same org; not a foreign key, see O6).
  -- Why stored: the worker runs the job later, so the request must be saved.
  normalized_input        jsonb NOT NULL,
  -- Fingerprint (hash) of org + service + model + input + max credits.
  -- Why: catches the same idempotency key being reused for a different request.
  request_hash            text NOT NULL,
  -- Random key the frontend creates per click, 1-200 chars.
  -- Why: a double-click or network retry returns the same job, not a second charge.
  idempotency_key         text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),

  -- The price list entry used (C9).
  pricing_rule_id         uuid NOT NULL,
  -- The exact price version charged, so the job keeps its price after changes.
  pricing_version         integer NOT NULL,
  -- Credits held from the wallet when the job is accepted. Also the estimate
  -- shown to the user.
  reserved_credits        bigint NOT NULL CHECK (reserved_credits > 0),
  -- Final charge. Empty until the job COMPLETES; never above reserved_credits.
  -- No separate money status is stored, because it follows `status`:
  --   ACCEPTED / PROCESSING / RECONCILING = held
  --   COMPLETED = charged_credits taken, the rest returned
  --   FAILED    = everything returned
  charged_credits         bigint CHECK (charged_credits >= 0),
  -- The most the user agreed to pay. reserved_credits can never exceed it.
  max_authorized_credits  bigint NOT NULL CHECK (max_authorized_credits > 0),

  -- Service-specific numbers behind the credit maths (C8, D9). Shape depends
  -- on `service`; the app validates it with one schema per service:
  --   tts:          {"input_tokens":200, "estimated_output_ms":110000, "billed_output_ms":90000}
  --   sfx / bgm:    {"input_tokens":13, "estimated_output_ms":10400, "billed_output_ms":9800}
  --   voice_design: {}
  -- billed_output_ms is added when the job completes.
  --   Read a field:  (billing_details->>'billed_output_ms')::int
  billing_details         jsonb NOT NULL DEFAULT '{}'::jsonb
                          CHECK (jsonb_typeof(billing_details) = 'object'),

  -- Where the job is:
  --   ACCEPTED     saved, waiting for a worker
  --   PROCESSING   a worker has it and is calling the provider
  --   RECONCILING  the call broke midway; outcome unknown, being checked
  --   COMPLETED    audio saved, credits charged
  --   FAILED       did not work, credits refunded
  status                  text NOT NULL DEFAULT 'ACCEPTED'
                          CHECK (status IN ('ACCEPTED', 'PROCESSING', 'RECONCILING', 'COMPLETED', 'FAILED')),
  -- The attempt currently working on the job (foreign key added further down).
  current_attempt_id      uuid,
  -- Random ticket given to the worker that claims the job. Every later update
  -- checks it. Why: the queue can deliver a job twice; a duplicate or stale
  -- worker must not overwrite the real one.
  execution_token         uuid,
  -- When that worker's claim runs out (claim + 180 s). After this, maintenance
  -- treats the worker as crashed.
  lease_expires_at        timestamptz,
  -- When the job id was last sent to the queue. Means "we tried", not "it arrived".
  last_dispatch_at        timestamptz,
  -- Acceptance + 30 min. Not started by then = FAILED and refunded.
  -- Why: credits must not stay held forever.
  dispatch_deadline       timestamptz NOT NULL,
  -- Set on entering RECONCILING (+15 min). Unresolved by then = FAILED and refunded.
  resolution_deadline     timestamptz,
  -- Error code shown to the USER, e.g. GENERATION_FAILED. UPPER_SNAKE_CASE (D8).
  -- The app turns it into a message. Required when status is FAILED.
  safe_error_code         text CHECK (safe_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),      -- shown to user, e.g. GENERATION_FAILED
  -- Technical error code for US only, e.g. DLQ_EXHAUSTED. Never shown to users.
  internal_error_code     text CHECK (internal_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),  -- internal only, e.g. DLQ_EXHAUSTED

  -- When submitted / last changed.
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  -- When it became COMPLETED or FAILED. Empty while still running.
  finished_at             timestamptz,

  -- Lets attempts, assets and ledger rows reference (job, org) together (D7).
  CONSTRAINT jobs_id_org_uq UNIQUE (id, org_id),
  -- Rule: same user + same key in one org = one job (no double charge).
  CONSTRAINT jobs_idempotency_uq UNIQUE (org_id, requested_by, idempotency_key),
  -- Rule: only a member of the org can spend its wallet.
  CONSTRAINT jobs_requester_member_fk
    FOREIGN KEY (org_id, requested_by) REFERENCES memberships (org_id, user_id),
  -- Rule: a job's project must belong to the job's org.
  CONSTRAINT jobs_project_fk
    FOREIGN KEY (project_id, org_id) REFERENCES projects (id, org_id),
  -- Rule: the job's service must equal the service of its pricing rule.
  CONSTRAINT jobs_pricing_rule_fk
    FOREIGN KEY (pricing_rule_id, service)
    REFERENCES pricing_rules (id, service),
  -- Rule: the price version charged must really exist for that rule.
  CONSTRAINT jobs_pricing_version_fk
    FOREIGN KEY (pricing_rule_id, pricing_version)
    REFERENCES pricing_rule_ledger (pricing_rule_id, version),
  -- Rule: never hold more than the user authorized.
  CONSTRAINT jobs_reserved_within_auth_ck
    CHECK (reserved_credits <= max_authorized_credits),
  -- Rule: never charge more than was held.
  CONSTRAINT jobs_charge_within_reserved_ck
    CHECK (charged_credits IS NULL OR charged_credits <= reserved_credits),
  -- Rule: a job has a charge exactly when it is COMPLETED.
  CONSTRAINT jobs_charged_iff_completed_ck
    CHECK ((status = 'COMPLETED') = (charged_credits IS NOT NULL)),
  -- Rule: a PROCESSING job always has an owner and a lease.
  CONSTRAINT jobs_processing_has_owner_ck
    CHECK (status <> 'PROCESSING' OR (execution_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  -- Rule: a RECONCILING job always has a deadline, so it cannot hang forever.
  CONSTRAINT jobs_reconciling_has_deadline_ck
    CHECK (status <> 'RECONCILING' OR resolution_deadline IS NOT NULL),
  -- Rule: finished_at is set exactly when the job is COMPLETED or FAILED.
  CONSTRAINT jobs_terminal_finished_ck
    CHECK ((status IN ('COMPLETED', 'FAILED')) = (finished_at IS NOT NULL)),
  -- Rule: a FAILED job always has an error code to show the user.
  CONSTRAINT jobs_failed_has_error_ck
    CHECK (status <> 'FAILED' OR safe_error_code IS NOT NULL)
);

-- Rule: at most 4 jobs per org in ACCEPTED or PROCESSING (C20).
-- Why: limits spend and load per org. RECONCILING is left out on purpose so a
-- stuck job does not block new ones (its own limit is in the app, O5).
--
-- Why a trigger and not an index: a unique index can only say "at most one".
-- "At most four" needs a count, and a count needs a trigger.
--
-- Two requests arriving together: counting and then inserting is unsafe if
-- both count at the same moment (both see 3, both insert, giving 5). So the
-- trigger first takes a lock that belongs to the org. The second request
-- waits until the first commits, then counts correctly. The lock is released
-- automatically when the transaction ends.
--
-- What the backend sees at the limit: error code 23514 (check_violation) with
-- constraint name 'jobs_max_active_per_org'. Submit job turns that into
-- 409 ACTIVE_JOB_LIMIT_REACHED and rolls back, so no credits are taken.
--
-- How many jobs RUN at once is a different setting (the worker's maximum
-- concurrency). To change the 4, replace this function in a new migration.
CREATE FUNCTION jobs_max_active_per_org_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  max_active CONSTANT integer := 4;   -- the limit
  active_now integer;
BEGIN
  -- A job that was already active and stays active (ACCEPTED <-> PROCESSING)
  -- does not use a new slot, so there is nothing to check.
  IF TG_OP = 'UPDATE' AND OLD.status IN ('ACCEPTED', 'PROCESSING') THEN
    RETURN NEW;
  END IF;

  -- One request per org at a time through the count below.
  PERFORM pg_advisory_xact_lock(hashtextextended('jobs_active:' || NEW.org_id::text, 0));

  SELECT count(*) INTO active_now
  FROM jobs
  WHERE org_id = NEW.org_id
    AND status IN ('ACCEPTED', 'PROCESSING')
    AND id <> NEW.id;

  IF active_now >= max_active THEN
    RAISE EXCEPTION 'an organization can have at most % active jobs', max_active
      USING ERRCODE = 'check_violation', CONSTRAINT = 'jobs_max_active_per_org';
  END IF;
  RETURN NEW;
END;
$$;

-- Runs only when a row is, or becomes, active.
CREATE TRIGGER jobs_max_active_per_org
  BEFORE INSERT OR UPDATE OF status ON jobs
  FOR EACH ROW
  WHEN (NEW.status IN ('ACCEPTED', 'PROCESSING'))
  EXECUTE FUNCTION jobs_max_active_per_org_guard();

-- Keeps counting an org's active jobs fast.
CREATE INDEX jobs_active_per_org_idx
  ON jobs (org_id) WHERE status IN ('ACCEPTED', 'PROCESSING');

-- Speeds up the history page (an org's jobs, newest first).
CREATE INDEX jobs_org_history_idx ON jobs (org_id, created_at DESC, id DESC);
-- Speeds up "jobs in this project".
CREATE INDEX jobs_project_idx ON jobs (project_id, created_at DESC) WHERE project_id IS NOT NULL;
-- Let the 15-minute maintenance run find stuck jobs without reading the whole
-- table: one small index per status it scans.
CREATE INDEX jobs_accepted_scan_idx    ON jobs (dispatch_deadline)   WHERE status = 'ACCEPTED';
CREATE INDEX jobs_processing_scan_idx  ON jobs (lease_expires_at)    WHERE status = 'PROCESSING';
CREATE INDEX jobs_reconciling_scan_idx ON jobs (resolution_deadline) WHERE status = 'RECONCILING';

-- -----------------------------------------------------------------------------
-- job_attempts — one try at calling the AI provider for a job.
-- Why separate from jobs: the job is the customer's view (did I get my audio,
-- what did I pay); the attempt is OUR view (did we call the provider, what
-- did it cost us, where is the output). Normally one attempt per job. A second
-- happens only if a worker crashed BEFORE the call, when a retry is free (D10).
-- The org, provider and model are read through the job (C10).
-- -----------------------------------------------------------------------------
CREATE TABLE job_attempts (
  -- Attempt id. Also part of the S3 path, so a retry never overwrites a file.
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The job this try belongs to.
  job_id                    uuid NOT NULL REFERENCES jobs(id),  -- org, provider, model: via the job
  -- How far the try got:
  --   PREPARED    job claimed, provider NOT called yet (safe to retry)
  --   SUBMITTING  the call is going out (from here: never retry automatically)
  --   SUCCEEDED   output received
  --   REJECTED    provider refused it
  --   UNKNOWN     timeout or crash; the call may have run and been billed
  -- Why: saved BEFORE the call, so after a crash we know a call may have gone out.
  phase                     text NOT NULL DEFAULT 'PREPARED'
                            CHECK (phase IN ('PREPARED', 'SUBMITTING', 'SUCCEEDED', 'REJECTED', 'UNKNOWN')),
  -- The provider's own reference for the call, if it returns one (for support
  -- questions and cost checks).
  provider_request_id       text,
  -- Where the audio file was saved in S3.
  -- Why: after a crash the job can be finished from this file without a new call.
  result_s3_key             text,
  -- Where the file's small JSON receipt was saved (checksum, size, length, usage).
  manifest_s3_key           text,
  -- Raw usage the provider reported, e.g. {"input_tokens":200,"output_tokens":2900}.
  -- JSON because every provider reports different things.
  usage                     jsonb,

  -- What we expected this call to cost US, in micro-USD (not customer credits).
  estimated_cost_micro_usd  bigint CHECK (estimated_cost_micro_usd >= 0),
  -- What it really cost us, once known.
  actual_cost_micro_usd     bigint CHECK (actual_cost_micro_usd >= 0),
  -- Where our cost stands:
  --   NONE          not called, no cost
  --   EXPOSED       called; budget held; real cost not confirmed yet
  --   CONFIRMED     real cost known
  --   NOT_BILLABLE  provider refused without charging
  --   UNKNOWN       may have been charged; counted as spent, never as free
  cost_status               text NOT NULL DEFAULT 'NONE'
                            CHECK (cost_status IN ('NONE', 'EXPOSED', 'CONFIRMED', 'NOT_BILLABLE', 'UNKNOWN')),
  -- Which month's budget this cost counts against. Fixed at call time, so a
  -- call just before midnight on the 31st stays in its own month.
  budget_month              date REFERENCES platform_budgets(month),
  -- Amount held in that month's budget for this call, in micro-USD.
  exposure_micro_usd        bigint NOT NULL DEFAULT 0 CHECK (exposure_micro_usd >= 0),

  -- Why the attempt failed, as a code, e.g. PROVIDER_TIMEOUT. UPPER_SNAKE_CASE (D8).
  failure_code              text CHECK (failure_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),  -- error code, e.g. PROVIDER_TIMEOUT
  -- When the call to the provider started.
  submitted_at              timestamptz,
  -- When the attempt ended.
  finished_at               timestamptz,
  -- When the worker claimed the job / last changed.
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),

  -- Lets jobs and assets reference (attempt, job) together.
  CONSTRAINT job_attempts_id_job_uq UNIQUE (id, job_id),
  -- Rule: no provider call without budget. Anything past PREPARED must have a
  -- budget month and a submit time.
  CONSTRAINT job_attempts_budget_before_submit_ck
    CHECK (phase = 'PREPARED' OR (budget_month IS NOT NULL AND submitted_at IS NOT NULL))
);
-- Speeds up "all attempts of this job".
CREATE INDEX job_attempts_job_idx ON job_attempts (job_id);
-- Speeds up "which costs are still unconfirmed?" (admin view, budget check).
CREATE INDEX job_attempts_open_cost_idx
  ON job_attempts (budget_month) WHERE cost_status IN ('EXPOSED', 'UNKNOWN');

-- Rule: a job's current attempt must be one of ITS OWN attempts.
-- (Added here because job_attempts had to exist first.)
ALTER TABLE jobs
  ADD CONSTRAINT jobs_current_attempt_fk
  FOREIGN KEY (current_attempt_id, id) REFERENCES job_attempts (id, job_id);


-- =============================================================================
-- 5. CREDIT LEDGER
-- =============================================================================

-- -----------------------------------------------------------------------------
-- credit_ledger — the wallet's bank statement: one row per balance change.
-- Append-only (D5). Why: credit_accounts says "92 credits"; this says why.
--
-- The five kinds, and how each moves the balance:
--   GRANT    admin gives credits        available +N
--   RESERVE  job accepted               available -N, reserved +N
--   SETTLE   job completed              reserved  -N, available +unused part
--   RELEASE  job failed                 reserved  -N, available +N (full refund)
--   ADJUST   admin correction           available +/-N
--
-- Example (hold 10, real cost 8):  GRANT +100/0, RESERVE -10/+10, SETTLE +2/-10
--                                  -> 92 available, 0 reserved; charge = 10 - 2 = 8
--
-- Must always hold (checked by maintenance):
--   SUM(available_delta) = credit_accounts.available
--   SUM(reserved_delta)  = credit_accounts.reserved
-- -----------------------------------------------------------------------------
CREATE TABLE credit_ledger (
  -- Running number 1, 2, 3 ... gives the exact order of events.
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The wallet that changed.
  org_id           uuid NOT NULL REFERENCES credit_accounts(org_id),
  -- The job that caused it (RESERVE / SETTLE / RELEASE). Empty for GRANT and
  -- ADJUST, which are not tied to a job.
  job_id           uuid,                     -- the job this entry is for (RESERVE / SETTLE / RELEASE)
  -- Type of change: 'GRANT', 'RESERVE', 'SETTLE', 'RELEASE' or 'ADJUST'.
  kind             text NOT NULL CHECK (kind IN ('GRANT', 'RESERVE', 'SETTLE', 'RELEASE', 'ADJUST')),
  -- Change to the spendable balance, plus or minus (e.g. -10). Not the new total.
  available_delta  bigint NOT NULL,
  -- Change to the held balance, plus or minus (e.g. +10).
  reserved_delta   bigint NOT NULL,
  -- Unique name of this exact action, e.g. 'release:<job-id>'.
  -- Why: if the same action is attempted twice, the second insert fails.
  operation_key    text NOT NULL,            -- e.g. 'grant:<idempotency-key>', 'release:<job-id>'
  -- Who caused it: 'ADMIN', 'USER' or 'SYSTEM' (the worker / maintenance).
  actor_type       text NOT NULL CHECK (actor_type IN ('ADMIN', 'USER', 'SYSTEM')),
  -- Which person, when there is one. Required for GRANT and ADJUST.
  actor_user_id    uuid REFERENCES users(id),
  -- Why, as a code, e.g. BETA_GRANT, BILLING_CORRECTION. UPPER_SNAKE_CASE (D8).
  -- Required for GRANT and ADJUST. A free-text note goes in admin_audit.reason.
  reason_code      text CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),  -- a code, e.g. BETA_GRANT, BILLING_CORRECTION
  -- When it happened.
  created_at       timestamptz NOT NULL DEFAULT now(),

  -- Rule: the same action can be recorded only once.
  CONSTRAINT credit_ledger_operation_uq UNIQUE (operation_key),
  -- Rule: a job's entries go against the wallet of that job's org only.
  CONSTRAINT credit_ledger_job_fk
    FOREIGN KEY (job_id, org_id) REFERENCES jobs (id, org_id),
  -- Rule: no empty entries.
  CONSTRAINT credit_ledger_nonzero_ck CHECK (available_delta <> 0 OR reserved_delta <> 0),
  -- Rule: each kind has the right shape (see the table of kinds above).
  CONSTRAINT credit_ledger_shape_ck CHECK (
       (kind = 'GRANT'   AND available_delta > 0 AND reserved_delta = 0 AND job_id IS NULL)
    OR (kind = 'RESERVE' AND available_delta < 0 AND reserved_delta = -available_delta AND job_id IS NOT NULL)
    OR (kind = 'SETTLE'  AND reserved_delta < 0 AND available_delta >= 0
                         AND available_delta <= -reserved_delta AND job_id IS NOT NULL)
    OR (kind = 'RELEASE' AND reserved_delta < 0 AND available_delta = -reserved_delta AND job_id IS NOT NULL)
    OR (kind = 'ADJUST'  AND reserved_delta = 0 AND job_id IS NULL)
  ),
  -- Rule: grants and corrections need a named admin and a reason code.
  CONSTRAINT credit_ledger_admin_actions_ck CHECK (
    kind NOT IN ('GRANT', 'ADJUST')
    OR (actor_type = 'ADMIN' AND actor_user_id IS NOT NULL AND reason_code IS NOT NULL)
  )
);
-- Speeds up the credit history page (an org's entries, newest first).
CREATE INDEX credit_ledger_org_history_idx ON credit_ledger (org_id, id DESC);
-- Rule: a job is reserved for once ...
CREATE UNIQUE INDEX credit_ledger_one_reserve_uq
  ON credit_ledger (job_id) WHERE kind = 'RESERVE';
-- ... and then EITHER charged OR refunded, exactly once. Never both, never twice.
CREATE UNIQUE INDEX credit_ledger_one_terminal_uq
  ON credit_ledger (job_id) WHERE kind IN ('SETTLE', 'RELEASE');

-- Rule: ledger rows can never be edited or deleted.
CREATE TRIGGER credit_ledger_append_only
  BEFORE UPDATE OR DELETE ON credit_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();


-- =============================================================================
-- 6. ASSETS
-- =============================================================================

-- -----------------------------------------------------------------------------
-- assets — one finished result of a job. Created only when a job COMPLETES.
-- Two types today: an audio clip (tts, sfx, bgm) and a designed voice. Images
-- and videos can be added later with no new columns (see "adding a type").
--
-- The file's bytes live in S3; this row is the catalogue card: what the file
-- is, who owns it, where it is stored. Users never get the S3 path: the
-- backend checks membership and hands out a short-lived download link.
--
-- THE RULE FOR COLUMNS (D9, C15)
--   A real column is kept only if it applies to EVERY type of asset.
--   Everything that only some types have goes into the JSON column `details`.
--   `media_type` says which type a row is, and so which keys to expect.
--
-- WHAT GOES IN details, PER TYPE
--   audio (TTS)      {"duration_ms": 90000,
--                     "voices": [{"speaker": "Maya", "voice_id": "kore",
--                                 "voice_kind": "builtin"}]}
--   audio (SFX/BGM)  {"duration_ms": 9800}
--   voice            {"duration_ms": 6000,              -- length of the sample
--                     "provider_voice_id": "voice_ab12", -- the provider's own id
--                     "name": "Warm Narrator",
--                     "language_code": "en-US", "gender": "female"}
--   image (later)    {"width": 1024, "height": 1024}
--   video (later)    {"duration_ms": 8000, "width": 1920, "height": 1080}
--
--   Read a field:   (details->>'duration_ms')::int      details->>'name'
--   Clips that used a voice:  details @> '{"voices":[{"voice_id":"kore"}]}'
--
-- A VOICE AS AN ASSET (C17)
--   * Its id (assets.id) IS the voice id used by the app and by TTS jobs.
--   * Its one file (s3_key ...) is the SAMPLE audio, so the normal download
--     link and the normal delete path work for it unchanged.
--   * The provider's own id stays in details and never goes to the browser.
--     All orgs share one provider account, so only this table knows who owns
--     which voice.
--
-- ADDING A TYPE LATER (image, video)
--   Extend assets_media_type_ck with the new value and add a CHECK for the
--   keys that type must have. No new columns.
--
-- Deleting is two steps (ACTIVE -> DELETION_PENDING -> DELETED) so a crash in
-- the middle cannot leave it half done; the row is kept afterwards so job and
-- credit history stay complete.
-- -----------------------------------------------------------------------------
CREATE TABLE assets (
  -- Asset id, used in /assets/:assetId/url. For a voice, also the voice id.
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The org that owns the file. DELIBERATE COPY of the job's org (kept equal by
  -- assets_job_fk) because the asset library lists by org on every page load.
  org_id                 uuid NOT NULL,
  -- The job that produced it. One asset per job.
  job_id                 uuid NOT NULL,
  -- The attempt that produced it. Must be an attempt of job_id.
  attempt_id             uuid NOT NULL,
  -- The project it is filed under, like a folder (C12). Optional (O2). Starts
  -- as the job's project; the user can move it to another project of the same
  -- org. jobs.project_id stays as "where it was generated".
  project_id             uuid,
  -- Which type of asset this is: 'audio' = a clip (tts, sfx, bgm),
  -- 'voice' = a designed voice. Decides which keys `details` must have.
  -- Later: add 'image', 'video' to this list.
  media_type             text NOT NULL
                         CONSTRAINT assets_media_type_ck CHECK (media_type IN ('audio', 'voice')),
  -- The file's path in S3: org/{org}/jobs/{job}/attempts/{attempt}/audio.wav
  -- (sample.wav for a voice). Every asset is exactly ONE file.
  s3_key                 text NOT NULL,       -- org/{org}/jobs/{job}/attempts/{attempt}/audio.wav
  -- Exact format, e.g. 'audio/wav', so the browser knows how to play it.
  mime_type              text NOT NULL,
  -- File size in bytes.
  bytes                  bigint NOT NULL CHECK (bytes > 0),
  -- SHA-256 fingerprint of the file. Why: proves it is complete and unchanged.
  checksum_sha256        text NOT NULL,
  -- The fields only this TYPE of asset has (C15). Always a JSON object.
  -- Shapes are listed above; the must-have keys are enforced below.
  details                jsonb NOT NULL DEFAULT '{}'::jsonb
                         CONSTRAINT assets_details_object_ck CHECK (jsonb_typeof(details) = 'object'),
  -- 'ACTIVE' = usable; 'DELETION_PENDING' = user asked to delete, no new links
  -- are issued; 'DELETED' = removed from S3 (and, for a voice, from the provider).
  deletion_status        text NOT NULL DEFAULT 'ACTIVE'
                         CHECK (deletion_status IN ('ACTIVE', 'DELETION_PENDING', 'DELETED')),
  -- When the user asked to delete it. Empty while ACTIVE.
  deletion_requested_at  timestamptz,
  -- When the file was actually removed from S3.
  deleted_at             timestamptz,
  -- When created / last changed.
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),

  -- Rule: no two assets point at the same file.
  CONSTRAINT assets_s3_key_uq UNIQUE (s3_key),
  -- Rule: one output per job (MVP).
  CONSTRAINT assets_one_per_job_uq UNIQUE (job_id),        -- MVP: one output per job
  -- Rule: the asset's job belongs to the asset's org.
  CONSTRAINT assets_job_fk FOREIGN KEY (job_id, org_id) REFERENCES jobs (id, org_id),
  -- Rule: an asset can only be filed under a project of its own org.
  CONSTRAINT assets_project_fk FOREIGN KEY (project_id, org_id) REFERENCES projects (id, org_id),
  -- Rule: the attempt belongs to the asset's job.
  CONSTRAINT assets_attempt_fk FOREIGN KEY (attempt_id, job_id) REFERENCES job_attempts (id, job_id),
  -- Rule: an ACTIVE asset has no deletion request; any other status has one.
  CONSTRAINT assets_deletion_requested_ck
    CHECK ((deletion_status = 'ACTIVE') = (deletion_requested_at IS NULL)),
  -- Rule: deleted_at is set exactly when the status is DELETED.
  CONSTRAINT assets_deleted_ck
    CHECK ((deletion_status = 'DELETED') = (deleted_at IS NOT NULL)),

  -- The database cannot see inside JSON unless told to. The three rules below
  -- cover only the keys the app cannot work without; the backend validates
  -- the rest.

  -- Rule: anything that is sound has a length, a whole number of ms above 0 (C16).
  CONSTRAINT assets_details_duration_ck CHECK (
    media_type NOT IN ('audio', 'voice')
    OR CASE WHEN jsonb_typeof(details->'duration_ms') = 'number'
            THEN (details->>'duration_ms')::numeric > 0
             AND (details->>'duration_ms')::numeric = trunc((details->>'duration_ms')::numeric)
            ELSE false END
  ),
  -- Rule: a voice cannot be used without the provider's id, or shown without a name.
  -- "IS TRUE" matters: a missing key makes the test NULL, and a CHECK lets NULL
  -- through. IS TRUE turns that NULL into a refusal.
  CONSTRAINT assets_details_voice_ck CHECK (
    media_type <> 'voice'
    OR (    jsonb_typeof(details->'provider_voice_id') = 'string'
        AND length(details->>'provider_voice_id') > 0
        AND jsonb_typeof(details->'name') = 'string'
        AND length(details->>'name') BETWEEN 1 AND 200) IS TRUE
  ),
  -- Rule: if a clip lists its voices, the list is a JSON array (C18).
  CONSTRAINT assets_details_voices_ck CHECK (
    NOT (details ? 'voices') OR jsonb_typeof(details->'voices') = 'array'
  )
);
-- Speeds up the asset library (an org's usable files, newest first).
CREATE INDEX assets_library_idx
  ON assets (org_id, created_at DESC, id DESC) WHERE deletion_status = 'ACTIVE';
-- Speeds up the project page (usable files in one project).
CREATE INDEX assets_project_idx
  ON assets (project_id, created_at DESC, id DESC)
  WHERE project_id IS NOT NULL AND deletion_status = 'ACTIVE';
-- Lets maintenance find files still waiting to be removed from S3.
CREATE INDEX assets_deletion_pending_idx
  ON assets (deletion_requested_at) WHERE deletion_status = 'DELETION_PENDING';
-- Rule: one provider voice belongs to exactly one asset (so to one org).
CREATE UNIQUE INDEX assets_provider_voice_uq
  ON assets ((details->>'provider_voice_id')) WHERE media_type = 'voice';
-- Speeds up "the voices of this org" (the voice picker).
CREATE INDEX assets_voices_idx
  ON assets (org_id, created_at DESC, id DESC)
  WHERE media_type = 'voice' AND deletion_status = 'ACTIVE';


-- =============================================================================
-- 7. ADMIN AUDIT
-- =============================================================================

-- -----------------------------------------------------------------------------
-- admin_audit — a log of every admin action: credit grants, price changes,
-- switching a model or provider on/off, manual job fixes, suspensions.
-- Append-only (D5). Why: admins can move money and switch things off, so every
-- such action must be traceable to a person. Never store secrets or user
-- scripts here.
-- -----------------------------------------------------------------------------
CREATE TABLE admin_audit (
  -- Running number, gives the order of actions.
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The admin who did it. Empty = bootstrap script or the system.
  actor_user_id   uuid REFERENCES users(id),               -- NULL = bootstrap/system
  -- What was done, e.g. 'CREDIT_GRANT', 'PROVIDER_DISABLE', 'JOB_RESOLVE'.
  action          text NOT NULL,                           -- e.g. 'CREDIT_GRANT', 'PROVIDER_DISABLE'
  -- What kind of thing was affected, e.g. 'organization', 'job', 'pricing_rule'.
  target_type     text NOT NULL,                           -- e.g. 'organization', 'job', 'provider', 'pricing_rule'
  -- Its id. Text because targets have different id types (uuid, provider name).
  target_id       text,
  -- The admin's own explanation. Free text (O3).
  reason          text,                                    -- e.g. why a provider was disabled
  -- The API request_id, to find the matching log lines.
  correlation_id  text,                                    -- request_id
  -- Extra facts about the action, e.g. {"amount":"100"}. No secrets.
  details         jsonb NOT NULL DEFAULT '{}'::jsonb,      -- redacted
  -- When it happened.
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- Speeds up "everything done to this org / job / rule".
CREATE INDEX admin_audit_target_idx ON admin_audit (target_type, target_id, created_at DESC);
-- Speeds up "latest admin actions".
CREATE INDEX admin_audit_time_idx   ON admin_audit (created_at DESC);

-- Rule: audit rows can never be edited or deleted.
CREATE TRIGGER admin_audit_append_only
  BEFORE UPDATE OR DELETE ON admin_audit
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();


-- =============================================================================
-- 8. updated_at TRIGGERS
-- =============================================================================
-- Attaches set_updated_at() to every table that has an updated_at column (C11).
-- The three append-only tables are not listed: their rows never change.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'organizations', 'users', 'memberships', 'platform_admins', 'projects',
    'pricing_rules', 'platform_budgets', 'credit_accounts',
    'jobs', 'job_attempts', 'assets'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      t || '_set_updated_at', t);
  END LOOP;
END;
$$;
