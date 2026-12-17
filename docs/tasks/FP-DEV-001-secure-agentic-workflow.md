# FP-DEV-001 — Secure Agentic Development Workflow

## Objective and current scope

Provide practical, reusable safeguards for human-supervised development of FlowPilot.
This concerns repository tooling, not product functionality or production security.

| Checkpoint | Deliverable                                                                                | Status                               |
| ---------- | ------------------------------------------------------------------------------------------ | ------------------------------------ |
| A1         | Secret scanning, repository hook, independent CI, synthetic tests, and setup documentation | Implemented; activation is manual    |
| A2         | Native Codex permissions, execution rules, and environment filtering                       | Implemented; manual IDE verification |
| A3         | Native lifecycle hooks                                                                     | Deferred pending a concrete need     |
| B          | Reusable agent instructions and skills                                                     | Planned                              |
| C          | Specialized agents and orchestration                                                       | Planned                              |
| D          | MCP integrations                                                                           | Planned                              |
| E          | Workflow evaluation and optimization                                                       | Planned                              |

## Reviewed simplification

The initial A plan aimed at stronger agent containment, including a dedicated account.
The revised A1 addresses accidental secret commits with a small repository template.
The following changes supersede the original A1 acceptance details:

- Pin and checksum-verify Gitleaks 8.30.1 in CI; accept installed local versions
  without exact equality checks. Unsupported interfaces still fail closed.
- Block environment files and clear credential paths. Content-scan ordinary config,
  certificates, and synthetic fixtures without blanket filename bans.
- Provide distinct safe messages for missing tools, timeouts, and findings.
- Install the scanner once in one CI job; test its standalone shell script directly.
- Own lint/type tooling at the root and include it in normal repository checks.
- Maintain one concise setup guide with a reuse checklist; avoid a shared framework.

## Retained acceptance criteria

- Extend upstream detection rules with no blanket exclusions or automatic baseline.
- Use an executable staged-index hook with explicit, idempotent setup. Never install
  hooks through package lifecycle scripts or silently replace another hook manager.
- Support partial staging, temporary indexes, and initial commits. Permit removal of
  sensitive files while rejecting new/modified blocked paths.
- Fail closed on missing tools, invalid policy, scanner failures, errors, or timeouts;
  redact and withhold raw diagnostics. Preserve tests for known upstream quirks.
- Independently scan full fetched history in CI with read-only permissions, immutable
  dependencies, and no application credentials. Use base-revision PR policy, upstream
  defaults for first rollout, and committed HEAD policy for pushes.
- Use `--all --full-history --diff-merges=first-parent` locally and in CI. Prove
  detection of synthetic merge-resolution secrets before and after deletion, with
  both parents clean. Require successful completion of the actual Git patch process,
  independently of scanner exit status or diagnostic output.
- Test clean/secret content, sensitive and legitimate filenames, failures/redaction,
  historical deletions, trusted policy selection, and missing/invalid base policy.
- Test silent Git generation failures with no output and partial clean output for
  staged/history scans and the standalone CI adapter. Enforce bounded patch output
  and execution deadlines without exposing source or subprocess diagnostics.
- On macOS/Linux, terminate the owned POSIX process group after timeouts, output
  overflow, and scanner exit, with bounded TERM/KILL escalation. Await direct
  children before temporary-file cleanup; do not claim to reap grandchildren or
  contain processes that deliberately escape the group. Disable external diff
  and textconv helpers without changing native patch parsing.
- Use Node's entry-point identity rather than noncanonical path comparisons.
  Reject synthetic secrets through canonical paths, directory symlinks, and script
  symlinks, while preserving safe imports and normal macOS temporary directories.
- Restrict all test Git mutations to disposable repositories. Never modify FlowPilot's
  actual index, inspect real credentials, or access production for validation.
- Require manual hook activation and a GitHub required merge check. Human review of
  workflows, scan runners, hooks, `.gitattributes`, scanner policy/extensions, and
  dependency pins remains necessary; repository controls are mutable.

Accepted limitations: staged policy can suppress secrets added in the same commit;
PR base policy protects against that policy-only weakening, but candidate workflow
and runner code remain mutable. Git attributes can suppress binary text diffs.
Only embedded upstream defaults are extended; introducing external configuration
extensions requires defining and testing the trust of all referenced inputs first.
See the development-security guide for the Git supervisor and resource limits.

The threat model includes accidental disclosure, destructive operations, unauthorized
Git writes, production access, prompt injection, and control modification. A1 covers
commit/scanning safeguards only. Instructions, command matching, ignore files, and Git
hooks are not filesystem boundaries. A2 adds native execution boundaries as scoped
below; it does not add more commit-hook logic.

## A2 native configuration and acceptance

The four-file A2 change adds project `.codex/config.toml` and native execution rules,
and updates this specification and the development-security guide. Developer is the
default with human-reviewed escalation; strict Reviewer uses CLI selection plus
`--ask-for-approval never`. No hooks, skills, subagents, MCP, dependencies, custom
scripts, global configuration changes, application changes, commits, or pushes are
included.

The policy restricts source writes by role, denies environment/credential paths,
protects security controls, disables command networking, and filters inherited
credentials while preserving Node/nvm/pnpm access. All workspace `.env*` files,
including `.env.example` and nested environment files, are intentionally denied to
both roles. Native deny precedence is accepted; ineffective example permissions
are removed. Environment-file creation and modification are human-controlled.
Agents discover requirements by reading existing config schemas/validators and
sanitized documentation as text, without accessing env files or executing loaders.

Native parsing and actual sandboxed fixture execution were checked with terminal
CLI 0.172.0 and VS Code's bundled 0.178.0-alpha.5 backend (extension 26.1212.42035).
Source permissions, nested env denial, denied-credential symlink access, control
protection, filtering, tool versions, and network denial passed. Each backend also
passed 13 native execution-rule checks. Actual VS Code session enforcement and live
approval UI behavior are not verified; strict Reviewer is CLI-only.

Finalization repeated only affected native checks: strict parsing, root/nested
env/example denial, and denied-target symlink reads/writes. All 15 checks per
role/backend passed, including the source-read positive control. Other previously
verified restrictions and execution rules were not retested or weakened.

Effective local policy metadata was checked with memory-only authentication and no
credential-store queries: both backends loaded Developer and the project deny, with
no effective `sandbox_mode` or `sandbox_workspace_write` conflict. No global settings
were changed. The example-access blocker is resolved by the approved deny policy;
no native implementation blockers remain. A fresh VS Code session still requires
the manual verification documented in the security guide. Client updates or session
overrides require rechecking the effective policy; no custom workarounds are added.

Approved escalation may bypass filesystem, environment, and network protections;
approval must never be an automatic retry. Infrastructure tests require an isolated,
credential-free copy, synthetic configuration, and specific human review. See the
development-security guide for the expected/actual verification matrix, client
limitations, and remaining manual activation requirements.

See [development security](../development-security.md) for setup, limitations, and reuse.
No account provisioning, native agent hooks, skills, subagents, MCP, commits/pushes,
production changes, credential rotation, or history rewriting are authorized by A1.
