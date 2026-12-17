# Repository secret protection

This setup prevents common accidental credential commits. It is a reusable starting
point for a human-supervised Node.js project. It does not prevent an agent from
reading files, changing controls, or accessing services. A2/A3 are deferred until
there is a concrete need for stronger isolation or lifecycle hooks.

## Setup and everyday use

Use Node 24 and pnpm 10.34.7 for FlowPilot. Install Gitleaks separately from its
[official releases](https://github.com/gitleaks/gitleaks/releases). CI tests against
**8.30.1** with a verified archive checksum. Local scans use the installed release;
there is no exact-version rejection. Other releases are not automatically verified,
and unsupported CLI flags or scanner errors block the scan.

```sh
pnpm install --frozen-lockfile
pnpm security:setup
pnpm security:scan:staged
pnpm security:scan:history
pnpm security:test
```

Setup explicitly configures this clone's `core.hooksPath` to `.githooks`, refuses to
replace another local hook manager, and never downloads tools. Repeat it per clone.
Install Gitleaks before committing; setup itself does not require the scanner.
For the CI reference release, archive hashes for macOS/Linux ARM64/x64 are in
[`gitleaks-checksums.txt`](../scripts/security/gitleaks-checksums.txt). Verify the
archive against the matching entry before extracting or running it.

`pnpm lint` and `pnpm typecheck` include the security scripts. Oxlint, TypeScript,
and Node types are root development dependencies; the scripts have no runtime npm
dependencies. The small security `tsconfig` checks scripts executed directly by Node.

## What is protected

The executable pre-commit hook invokes `scripts/security/scan.mts staged`. It reads
policy and content from Git's active index, preserving partial staging, initial
commits, and temporary indexes used by path-limited commits. It never stages files.

The default filename policy blocks `.env`/`.env.*` except exact `.env.example`
basenames, conventional private-key names such as `id_rsa`/`id_ed25519`,
`.git-credentials`, `.netrc`, `.ssh/`, `.aws/credentials`, and `.kube/config`.
Opaque credential containers (`.p12`, `.pfx`, `.jks`, `.keystore`) remain blocked
because native Git content scanning can skip binary data.
Credential directories take precedence over the example exception. Deletions are
allowed. The policy lives in the small `isSensitivePath` function for review when
adapting another project.

Other names, including `.npmrc`, `.pem`, `.key`, and `credentials.json`, are allowed
and still content-scanned. Public certificates and synthetic fixtures need no
filename exception. Real credentials remain prohibited regardless of filename.

Gitleaks extends all upstream default rules. There are no blanket test/example
exclusions or historical baselines. Root `.gitleaksignore` files are rejected because
8.30.1 loads them even with an explicit ignore path; inline `gitleaks:allow` comments
are ignored. Narrow content exceptions require a reviewed `.gitleaks.toml` change.

The sole exception in `.gitleaks.toml` covers the reviewed NestJS badge placeholder
in its original commit. Rule, commit, exact path, and full value must all match
(`AND`). Removing the starter README content does not remove that historical finding.

Missing tools, invalid policy, nonzero exits, error diagnostics, and timeouts block
commits. Gitleaks receives full redaction, a distinct findings exit code, and a
30-second timeout; subprocesses also have a 35-second outer limit. Raw diagnostics
are withheld, including on unexpected failures. Useful local failure categories are:

| Message                   | Action                                                                       |
| ------------------------- | ---------------------------------------------------------------------------- |
| `TOOL_MISSING`            | Make Git and Gitleaks available on PATH, including in GUI clients.           |
| `SECRETS_FOUND`           | Review staged changes or history locally; never paste credentials into chat. |
| `TIMEOUT`                 | Investigate the size/runtime of the scan; CI allows a longer history scan.   |
| `SCANNER_FAILED`          | Check scanner compatibility and staged policy.                               |
| `GIT_FAILED`              | Check repository/index/policy, Git completion, and the patch size limit.     |
| `SENSITIVE_FILENAME`      | Unstage the credential file or use an appropriate non-sensitive fixture.     |
| `UNSUPPORTED_IGNORE_FILE` | Remove root `.gitleaksignore`; review narrow policy exceptions instead.      |

Gitleaks 8.30.1 can return success after its Git subprocess fails, including silent
failures: its [Git source](https://github.com/gitleaks/gitleaks/blob/v8.30.1/sources/git.go)
logs some wait errors without returning them, and the
[detector](https://github.com/gitleaks/gitleaks/blob/v8.30.1/detect/detect.go)
does not propagate every source error. The latest published release was checked
during this correction; an upgrade was not assumed to fix that behavior.
`scripts/security/scan-process.mts` inserts a
private Git supervisor into the scanner's PATH. It runs the original Git executable
with the active index and requires successful completion of every actual `diff` or
`log` invocation before accepting a scan. Missing or incomplete completion records
block acceptance. This checks the operation used by Gitleaks, not a preliminary Git
command or a parsed error log. Native patch parsing, removed-line handling, and
filename context are preserved.

The supervisor buffers at most **16 MiB per Git patch stream**; overflow fails closed.
Git has a 25-second local deadline, ahead of the scanner/outer limits. CI uses
295/300/305 seconds respectively. Scanner diagnostics are bounded to 1 MiB. Large
histories may hit these limits; review resource limits explicitly rather than
bypassing a failed scan. The generated shim and completion records are private,
temporary files and are removed after scanning.

On macOS and Linux, each outer command starts a new POSIX process group. The Git
shim and Git's descendants inherit the scanner's group. Timeout/output-limit failure
terminates the command; group cleanup sends TERM, allows 250 ms, then sends KILL
to remaining group members before removing temporary scan files. The runner also
cleans the group when the scanner exits early, so descendants cannot survive just
by keeping an inherited pipe open. Signals target only the group created for that
command, never group zero or the caller's group. Direct children are awaited through
exit/stdio closure. Node does not directly reap arbitrary grandchildren; their parent
or the operating system's adopter reaps them.

This supervision supports macOS/Linux, not Windows. A descendant that deliberately
escapes its group/session is outside this process-group guarantee; this is not an
OS sandbox. Pipe draining has a bounded deadline. External diff drivers and textconv
are disabled with `--no-ext-diff --no-textconv` for staged and history patches:
Gitleaks scans the native patch for original content, without executing those Git
helpers. Binary content can still be skipped as described below.

Both TypeScript CLI entry points use Node's `import.meta.main` (supported by the
required Node 24 runtime). This avoids path-string comparisons and works through
directory/file symlinks, including macOS's normal temporary-directory aliases.
Node's loader rejects unresolved entry points; imports do not execute the CLI.
The regression suite preserves the inherited normal `TMPDIR`, with no `/private/tmp`
workaround.

## CI and verification

The `Secret scan` job in `.github/workflows/security.yml` installs checksum-verified
Gitleaks once, scans full fetched history, then runs synthetic regression tests.
It uses read-only permissions, no application credentials, no persisted checkout
credentials, and actions pinned to commit SHAs.

The workflow calls the standalone `scripts/security/ci-scan.sh`, tested directly
without parsing workflow YAML. For pull requests its argument is the base revision:
policy comes from that commit, with upstream defaults only when the base has no
policy yet. An invalid existing base policy fails. Pushes use committed HEAD policy.
New exceptions take effect in PR CI only after maintainer review and an approved
rollout into the trusted base branch. A policy-only PR can also fail until that
rollout; candidate policy never substitutes for base policy. Update the PR and rerun
against the new base revision afterward.

Both local and CI scans use `--all --full-history --diff-merges=first-parent`.
This traverses every fetched ref and emits ordinary patches for merge resolutions,
which Gitleaks can parse. Synthetic tests prove detection of secrets introduced only
in a merge resolution, including after subsequent deletion. Unfetched or unreachable
objects are outside this history traversal.

The workflow **and CI script are repository-controlled**. Base-policy selection
prevents a policy-only weakening; it cannot prevent someone changing the workflow
or script/runner. Require human review of these files and configure `Secret scan` as a
required merge check through GitHub settings. Setup does not change GitHub settings.

Local hooks deliberately use staged policy. **A staged `.gitleaks.toml` change can
suppress a secret introduced in that same commit.** Regression tests demonstrate
that the hook accepts such a commit while CI rejects it using the unchanged PR base
policy. Push scans use HEAD policy and therefore also depend on policy review.
Selecting base policy does not make candidate-controlled workflow or runner code
trusted.

Git attributes are another suppression surface: `.gitattributes` can mark text as
binary (for example `path -diff`), suppressing the text patch that Gitleaks sees in
both staged and history scans. This is an accepted limitation, not prevented by
base-policy selection. Review `.gitattributes`, scanner configuration and any
configuration extensions, `.githooks/`, `scripts/security/`, CI workflows, and
version/checksum pins as security-sensitive changes. Local Git configuration and
attributes also remain under developer control.

The shipped policy extends only Gitleaks's embedded defaults (`useDefault = true`).
It introduces no external policy extensions. Adding `[extend].path` or other
external policy inputs requires an explicit trust boundary: CI must obtain every
referenced input from the trusted base revision (or another reviewed immutable
source), not the candidate worktree. The current base-policy selection alone does
not establish that guarantee for extensions.

Security tests use generated, unregistered canaries and disposable repositories.
All test Git writes stay in those fixtures. Run application checks in a copy without
real environment files, inherited credentials, or credential-bearing artifacts.
Never use production resources to validate development tooling.

## Reusing this setup

Copy `.gitleaks.toml`, `.githooks/`, `scripts/security/`, and the security workflow.
Keep their relative layout or update hook/workflow paths and commands. Then:

- Adapt the filename policy and test legitimate files for the target repository.
- Choose a Node runtime supporting direct TypeScript execution; FlowPilot uses 24.
- Declare the tooling at the owning repository root and adapt package commands.
- Review CI versions, checksums, permissions, branch protection, and documentation.
- Run the synthetic regression suite before activation.

This is a template, not a centrally managed security package. Keep controls local
until multiple projects demonstrate a concrete need for shared maintenance.

Hooks can be bypassed or edited. Scanners can miss unknown formats, arbitrary
passwords, binary diffs, and encodings beyond the configured two decoding levels.
A clean scan is not proof that secrets are absent. Exposed credentials require human
assessment and rotation; deletion alone does not remove history. Real credential
isolation needs an operating-system/process boundary and remains outside A1.
