# App security

Read and follow `.github/instructions/app-security.instructions.md` before any
extension work, including dependency changes, tests, prototypes, releases, and
maintenance. If unavailable, report the missing baseline rather than skipping it.
Apply relevant gates without expanding small tasks into unrelated rewrites.
These instructions do not authorize deployment, access changes, or destruction.

# Setting up personal priority rules

Whenever a user asks to set up, customize, or update their Signalbox priority
rules, read and follow `docs/PRIORITY_RULES_AGENT_GUIDE.md`. Keep personal
rules local (via Signalbox Settings or the gitignored
`priority-config.local.json`), and never commit `priority-config.local.json` or
real colleague handles, org charts, or private repository names to tracked
files.
