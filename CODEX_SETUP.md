# Codex setup — AI Film Assets Platform

This pack is documentation/configuration, not an initialized app or deployed infrastructure. Copy its contents (including hidden `.codex/`) into the Git root. Review and merge existing files rather than blindly overwriting. PROJECT_CONTEXT.md is the latest supplied 973-line specification copied byte-for-byte. It supersedes the older diagrams and PDFs where project scope, storage and variants differ.

## File responsibilities

| File | Purpose |
|---|---|
| AGENTS.md | Persistent repository instructions automatically discovered by Codex |
| PROJECT_CONTEXT.md | Product requirements, architecture, exact contracts, canonical checklists and progress index |
| RULES.md | Engineering/security/financial rules, read explicitly via AGENTS.md |
| PLANS.md | Milestone gates and durable plan format; no duplicate checklist |
| PROMPT.md | Copyable initial/resume/feature/review/closure prompts |
| SESSION_LOG.md | Detailed append-only handoff and verification evidence |
| docs/adr/README.md | Template/process for recording material architecture changes |
| .codex/config.toml | Optional local Codex settings; cautious workspace sandbox and approvals |
| .codex/rules/project.rules | Optional supplemental outside-sandbox command prompts |
| CODEX_SETUP.md | This operator guide |

## Start

1. Extract archive at Git root. If new and not a Git repo, initialize Git yourself (`git init`); don't commit yet if team setup is pending. If existing, inspect diffs and preserve work. Do not install these project files globally in `~/.codex`.
2. Review `.codex/` configuration and trust only your intended repository. Local Codex versions/organization policies may differ. Use your installed Codex CLI, IDE extension or app in the repository root. In CLI run `codex` and first ask: `Read AGENTS.md and list the instruction sources and current task. Do not edit files.`
3. Paste the initial implementation prompt from PROMPT.md. Work in small phases. Start Phase 0 locally, review evidence, then explicitly request Phase 1. Resume using the same files, not the previous conversation alone.
4. For parallel contributors, give separate approved tasks/branches or worktrees. Coordinate schema/API changes and merge checklist/log entries rather than overwriting. No extra agents, skills or MCP connections required for this MVP.

## Instruction discovery and permissions

Codex automatically discovers AGENTS.md along its configured instruction chain. The default total project instruction limit is 32 KiB; the full specification is larger, so AGENTS.md tells Codex to open it explicitly. RULES.md, PROMPT.md, PLANS.md and SESSION_LOG.md are ordinary repository docs, not special automatically loaded filenames. Start in Git root and restart when changing instructions. No need to increase the default limit for this pack.

The included project-local `.codex/config.toml` uses on-request approvals, workspace-write and no sandbox network access; dependency installation or Docker access may require approval depending on your environment. The optional `.rules` file covers selected command prefixes outside the sandbox, not all ways to execute an operation. It is NOT a complete deploy guard and does not replace IAM, cloud account separation, CI approvals, sandboxing or human authorization. Never grant broad command prefixes or disable sandbox merely for convenience. A trusted project config layer is needed for local config/rules discovery; if unsupported, use the same controls manually. No model pinned, no credentials, no external agent profiles, no cloud/MCP integration.

Optional CLI policy check (requires a compatible installed Codex CLI):

```bash
codex execpolicy check --pretty --rules .codex/rules/project.rules -- pnpm cdk deploy
codex execpolicy check --pretty --rules .codex/rules/project.rules -- git reset --hard
```

Expected decisions: prompt, forbidden. These commands evaluate rules; they do not deploy/reset. Check your CLI help if syntax differs. No Codex CLI runtime verification is claimed by this pack.

## Keep documentation consistent

Update §18–19 only with verified evidence, §20 as a compact summary, SESSION_LOG.md for detailed results, and active plan for work in progress. Do not create separate competing task/roadmap status files. If an approved requirement changes, update PROJECT_CONTEXT.md and affected guidance in the same change. For an architecture decision, use docs/adr. Older PDFs are explanatory references only; do not use them to override the new project/artifact contract.

## Official Codex references (consulted 2026-12-07)

- [AGENTS.md discovery](https://developers.openai.com/codex/guides/agents-md)
- [Command rules](https://developers.openai.com/codex/rules)
- [Config basics](https://developers.openai.com/codex/config-basic)
- [Execution plans](https://developers.openai.com/cookbook/articles/codex_exec_plans)
