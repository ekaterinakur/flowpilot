#!/usr/bin/env bash
set -euo pipefail

# Run from the repository root. An optional base revision selects PR policy;
# no argument selects committed HEAD policy for pushes.
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
if [ -e .gitleaksignore ] || [ -L .gitleaksignore ]; then
  echo 'Secret scan blocked: root .gitleaksignore files are not supported.' >&2
  exit 1
fi
scan_tmp="$(mktemp -d)"
trap 'rm -rf "$scan_tmp"' EXIT
base="${1:-}"
policy="$scan_tmp/policy.toml"
if [ -n "$base" ]; then
  git cat-file -e "${base}^{commit}"
  entry="$(git ls-tree --name-only "$base" -- .gitleaks.toml)"
  if [ -n "$entry" ]; then
    git show "${base}:.gitleaks.toml" > "$policy"
  else
    # First rollout: the base has no policy yet. Never use candidate policy.
    printf '[extend]\nuseDefault = true\n' > "$policy"
  fi
else
  git show HEAD:.gitleaks.toml > "$policy"
fi
# The shared runner supervises the actual Git log process, including silent
# nonzero exits that Gitleaks 8.30.1 may otherwise accept.
node scripts/security/scan-process.mts "$policy"
