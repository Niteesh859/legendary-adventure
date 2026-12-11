# Running the backend test suite

This guide is for running every backend test of `legendary-adventure` on your own machine: unit, integration, phase 2, phase 3 (with the AWS Emulator), the Lambda bundle check and the local smoke test. Expected results and the reason for every failing test are in the test report `FAILURES.md`. That file is shared separately and is not part of this repository.

## What you are running

The backend has an **API Lambda** (answers app requests), a **Worker Lambda** (generates audio and settles credits in the background) and a **Postgres** database. In AWS they talk through SQS (queue), S3 (files) and SSM / Secrets Manager (settings).

| Suite | Folder | What it checks | Needs the stack? |
|---|---|---|---|
| Unit | `backend/tests/unit` | One function at a time. Database and AWS are fakes. | No |
| Integration | `backend/tests/integration` | Real Postgres: constraints, triggers, locks, rollback, concurrency | Yes |
| Phase 2 | `backend/tests/phase2` | Foundation checks from build phase 2 (accounts, projects, recycle bin) | Yes |
| Phase 3 | `backend/tests/phase3` | Admission and dispatch; 29 tests send real messages through the emulator's SQS and S3 | Yes |
| Lambda bundle | `backend/tests/lambda.test.mjs` | The built Lambda files load and answer | No (after a build) |
| Smoke | `scripts/local test` | The whole local stack works end to end | Yes |

"Phase" names the build phase that added those tests, not a test level.

**The stack** (`scripts/local up`) is a small AWS on your machine, Compose project `filmassets1b`:

| Container | Stands in for | Reached at |
|---|---|---|
| `postgres` (Postgres 17.7) | The production database | `127.0.0.1:55433` |
| `emulator` (official AWS Emulator) | S3, SQS, SSM, SNS, Secrets Manager | `https://127.0.0.1:9297` |
| `api` (Node 26) | API Gateway + Cognito login | `http://127.0.0.1:5001` |
| `loopback` (HAProxy) | The network edge; publishes the three ports above on localhost only | — |

The `emulator` container shows the image `postgres:17.7`. That image is only a Linux base; the container runs the emulator binary, not a database.

## 1. Prerequisites

- Linux x86-64 (the emulator package is amd64 only)
- Docker Engine with Compose v2, and your user able to run `docker` (see Troubleshooting)
- Node **26.14.0** and pnpm **11.25.0** (pinned in `.nvmrc` and `backend/package.json`)
- `curl`, `sha256sum`, and `dpkg-deb` (Debian/Ubuntu have it; on Fedora run `sudo dnf install dpkg`, or see Troubleshooting)
- FFmpeg with `libmp3lame`, and `ffprobe` (only for the smoke test)
- About 3 GB free disk (1.3 GB emulator, about 1 GB images, dependencies) and about 3 GB free RAM while the stack runs (the emulator is capped at 2 GB)
- Free ports 5001, 9297, 55433, and 55432 for the optional Phase 0 check
- Internet access for the first setup (packages, images, emulator download)

## 2. One-time setup

```bash
git clone <repo-url> legendary-adventure
cd legendary-adventure

# Node 26.14.0 (reads .nvmrc)
nvm install
nvm use

# Backend dependencies. Run this inside backend/ so corepack picks pnpm 11.25.0.
cd backend
pnpm --version                     # must print 11.25.0
pnpm install --frozen-lockfile
cd ..
```

The first `scripts/local up` downloads the pinned AWS Emulator package, checks its SHA-256, and extracts it into `.phase1b/` (gitignored).

## 3. Run the tests

Run the commands from the repository root unless a step says otherwise.

```bash
# 3.1 Unit tests: no Docker needed. Expect 751 tests: 704 pass, 47 fail.
cd backend && npx vitest run tests/unit && cd ..

# 3.2 Start the stack. This builds the Lambda bundles, starts 4 containers,
#     migrates and seeds the database, and creates queues and a bucket.
scripts/local up

# 3.3 Integration tests against real Postgres. --no-file-parallelism is REQUIRED:
#     worker tests scan every row, so files running at once see each other's
#     data. Expect 192 tests: 190 pass, 2 fail (with 3.4 running).
cd backend && npx vitest run tests/integration --no-file-parallelism && cd ..

# 3.4 Optional: the Phase 0 connection check in tests/integration/postgres.test.ts
#     needs a separate database on port 55432. Start it, run the test, then
#     remove it with its volume.
docker compose -p phase0-check -f docker-compose.yml up -d --wait
(cd backend && npx vitest run tests/integration/postgres.test.ts)
docker compose -p phase0-check -f docker-compose.yml down -v

# 3.5 Phase 3: admission, dispatch, dialogue and the migration rehearsal.
#     Expect 82/82.
cd backend && npx vitest run tests/phase3 --no-file-parallelism && cd ..

# 3.6 Phase 2 and the built Lambda handlers. Expect 2/2 and 2/2.
cd backend && npx vitest run tests/phase2 && node tests/lambda.test.mjs && cd ..

# 3.7 End-to-end smoke test. Expect "Phase 1B local integration passed".
scripts/local test

# 3.8 Stop the stack (frees the RAM; the database volume is kept).
scripts/local down
```

**Handy variants**

```bash
npx vitest run tests/unit/api/check-org-access.test.ts -t "OA-34"   # one case by spec id
npx vitest run tests/unit/worker                                    # one folder
docker compose -p filmassets1b -f local/compose.yml ps              # see the stack
scripts/local reset                                                 # wipe the stack database and start fresh (asks nothing)
```

Without `scripts/local`, `docker compose … ps` warns that `LOCAL_UID`/`LOCAL_GID` are unset. For `ps` this is harmless. Prefix the command with `LOCAL_UID=$(id -u) LOCAL_GID=$(id -g)` to silence it.

## 4. Reading the results

- Each test name starts with its case id from `Unit Test Specifications.docx` or `Integration Test Specifications.docx` (for example `OA-34`).
- A failing test means the code disagrees with the spec. The tests are written to the spec and must not be changed to pass. `FAILURES.md` lists every failing id and why it fails: code defect, stale test from the old 9 December spec, spec question, test defect, or a feature not built yet.
- If your numbers match the ones above, your setup behaves like the reference run. Any difference is new information: compare the failing ids against `FAILURES.md`.

## 5. Keeping your clone clean (optional)

Everything the stack writes (`.phase1b/`, `backend/build/`, `node_modules/`) is gitignored. If you also want to break code on purpose to check that a test catches it (a mutation check), work in a copy:

```bash
rsync -a --exclude node_modules --exclude .git --exclude frontend ./ ~/la-test-copy/
cd ~/la-test-copy/backend && pnpm install --frozen-lockfile
# run the commands from section 3 inside ~/la-test-copy
```

A mutation check, for example on OA-34:

```bash
sed -i 's/ AND o.is_active//' src/phase2/api.ts               # break the rule the test guards
npx vitest run tests/unit/api/check-org-access.test.ts -t "OA-34"   # must FAIL
git checkout src/phase2/api.ts      # or copy the file back from your clone
```

A test that still passes after its rule is broken is too weak.

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `permission denied … /var/run/docker.sock` | Your user is not in the `docker` group | `sudo usermod -aG docker $USER`, then log out and back in. Until then, wrap Docker commands: `sg docker -c "PATH=$PATH scripts/local up"` (`sg` runs one command with the new group active). |
| `dpkg-deb: command not found` during `scripts/local up` | Non-Debian distro | Install it (`sudo dnf install dpkg`), or extract by hand, then re-run `up`: `curl -fLO https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/aws-emulator_1.0.1111-1_amd64.deb`, check `sha256sum` equals `11245dd2a55de99f19fae28e340f3c33086681998eaf314685110ffb392f85cd`, then `mkdir x && cd x && ar x ../aws-emulator_*.deb && tar xf data.tar.xz ./opt && mkdir -p ../.phase1b/package && mv opt ../.phase1b/package/`. |
| `ERR_PNPM_BAD_PM_VERSION … current pnpm is v12` | Corepack picks the pnpm version from the current folder; the repo root has no `packageManager`, and `scripts/local` calls `pnpm --dir backend` from the root | Install pnpm 11.25.0 directly (`npm i -g pnpm@11.25.0`), or put a wrapper first on PATH that runs `node ~/.cache/node/corepack/v1/pnpm/11.25.0/bin/pnpm.cjs "$@"`. |
| `nvm use` says your `.npmrc` has a `prefix` | nvm refuses a global npm prefix | Use `export PATH=~/.nvm/versions/node/v26.14.0/bin:$PATH` instead. Avoid `--delete-prefix` if your global tools live under that prefix. |
| Port already in use on `up` | Another service on 5001, 9297 or 55433 | Stop that service (`ss -ltnp \| grep -E ':(5001\|9297\|55433) '`). |
| Integration tests fail randomly | Files ran in parallel | Always pass `--no-file-parallelism`. |
| `ECONNREFUSED 127.0.0.1:55432` in `postgres.test.ts` | The Phase 0 database is not running | Do step 3.4, or ignore this one test. |
| `ECONNREFUSED 127.0.0.1:55433` or `Disposable database marker missing` | The stack is not up, or the database is not the local one | Run `scripts/local up`. The tests refuse any database without the local marker, so they can't touch real data. |
| Phase 3 dispatch tests can't find `emulator_credentials` | The emulator hasn't started or seeded | Run `scripts/local up` and check `docker logs filmassets1b-emulator-1`. |
| Gemini integration tests fail with "rate card has expired" | The local Gemini rate card in `backend/scripts/local-gemini-pricing.ts` is valid until 2027-01-01 | Move the `validUntil` date forward. |
| `DeprecationWarning: module.register()` | The `tsx` loader on Node 26 | Harmless. |

## 7. Cleaning up

```bash
scripts/local down                                   # stop containers (keeps data)
docker volume rm filmassets1b_database               # delete the stack database
docker image rm postgres:17.7 node:26.14.0-bookworm-slim haproxy:3.2.6-alpine
rm -rf .phase1b                                      # delete the emulator package (1.3 GB)
```
