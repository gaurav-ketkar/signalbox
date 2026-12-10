# App security

Before creating, changing, testing, deploying, maintaining, or retiring this
extension, read and follow
`.github/instructions/app-security.instructions.md`.
Apply the relevant lifecycle gates, including to prototypes and local-only work.
If the baseline is unavailable, report the missing file rather than skipping it.
Instructions do not authorize deployment, access changes, or destructive actions.

# Setting up personal priority rules

Whenever a user asks to set up, customize, or update their Signalbox priority
rules, read and follow `docs/PRIORITY_RULES_AGENT_GUIDE.md`. Keep personal
rules local (via Signalbox Settings or the gitignored
`priority-config.local.json`), and never commit `priority-config.local.json` or
real colleague handles, org charts, or private repository names to tracked
files.
