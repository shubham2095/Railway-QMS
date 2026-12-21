# Git rules for this repo

- Every commit must be authored and committed as `shubham2095 <shubham2095@users.noreply.github.com>` — never "Claude" / `noreply@anthropic.com`.
  Before the first commit of a session run:
  `git config user.name shubham2095 && git config user.email shubham2095@users.noreply.github.com`
- No `Co-Authored-By` or `Claude-Session` lines in commit messages, and no "Generated with Claude Code" lines in PRs.
- After every change: run backend tests and the frontend build, and push to `origin main` only if both pass.
