# Archived Features

These files are kept for recycling, but are not compiled or loaded by the bot (`tsconfig.json` only includes `src/`).

## Daily habit tracker submission + tokens/gacha
- `commands/habits-with-submit.ts` — the old `/habits` command including the `submit` and `config` subcommands (daily image proof, early/late windows, gacha roll, token balance embed).
- `commands/tokens.ts` — the old `/tokens view|spend|simulate` command.
- `services/gachaService.ts` — gacha rates, `rollTokens()`, and the animated roll.
- `services/habitDecisionService-with-proof.ts` — includes `verifyHabitTrackerProof` and the time-check decision prompt removed from the active habit system.
- `db/legacy_habit_tables.sql` — SQLite tables for submissions, tokens, spending, and submission windows. Existing databases may still contain these tables.

To restore: copy the files back into `src/`, re-add the SQL tables/index in `src/database/db.ts`, re-add the `handleSubmit`/`handleConfig` subcommands to `src/commands/habits.ts`, and register `tokens` naturally via the command loader.
