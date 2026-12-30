# Pact Discord Bot

**Version:** 3.6.0

A Discord bot for habit contract tracking with voice channel focus monitoring, Google Calendar / Notion task linking, daily summaries, automated reminders, fleeting notes, accountability partners, lockdown mode, weekly productivity reviews, and an AI chatbot using the Flowmodoro framework.

## Key Features

- 🎯 **Habit Contract Tracking**: Monitor daily schedules and task commitments
- 🎤 **Voice Channel Monitoring**: Automatically track focus sessions when joining the configured focus voice channel
- 📋 **Session Logging**: Dedicated log channel with real-time session tracking, buttons, and summaries
- ✅ **Session Outcomes**: Mark sessions as finished (with optional proof image), stopped, or on break via slash commands or buttons
- ⏰ **Smart Timeout System**: Pings users who leave without marking a session; auto-marks as timeout after 5 more minutes
- 🔗 **Task Linking**: Auto-links a session to the current/upcoming task, or link manually with `/link`
- 📅 **Google Calendar Integration**: Read-only calendar access; schedules reminders and detects same-day task changes
- 🗓️ **Notion Calendar Integration**: Connect a read-only Notion database per user; when connected, Notion replaces Google Calendar as the tracked task source
- 💡 **Voice Reminders**: Pings users 3–4 minutes after a scheduled task start (configurable) if they are not in the focus voice channel
- ⚖️ **Calendar Change Justifications**: Detects deleted/renamed/rescheduled Google tasks and asks users to explain changes with `/justify`
- 📊 **Daily Focus Summaries**: Per-user daily summary in a personal channel or private DMs with completed, unfinished, and missed tasks plus calendar changes
- 🗒️ **Fleeting Notes**: Personal notes with optional reminder dates; reminders are sent in DMs with clear/delay buttons; ID options support autocomplete/search
- 🧑‍🤝‍🧑 **Server Names & Threads**: Uses server display names/nicknames with REST fallback, supports AI member lookup, and supports threads for summaries, notifications, AI chat, and session log channels
- 🎯 **Custom Habit Tracker**: Per-user feature flag (`habitTrackingEnabled`) habit list with deadlines, streaks, optional proof-image verification, deterministic 5-minute grace, editing, and completion/removal by ID or name
- 📈 **Weekly Productivity Reviews**: Once per week (not daily), delivered in the same place as the daily summary, classifies productivity as improved / relatively unchanged / declined using configurable percentage or standard-deviation thresholds, with a graph for improvements
- 📝 **Weekly STOP / START / CONTINUE**: Included directly in the weekly productivity review with a button + form; requires at least one item per section, pings the next day if missing, and feeds back into the next review
- ⚙️ **Config Command**: `/config` combines bot configuration, server setup, and Google Calendar management for admins
- 🚩 **Feature Flags**: `/settings flags` lists and toggles **personal** features (habit tracker, voice reminders, justifications, weekly productivity reviews, self-regulation). Everything is **disabled by default**; each user opts in.
- 🤝 **Accountability Partners**: Managed from `/status` with mutual partner links approved in DMs, configurable completion-rate, not-started, and habit-missed alerts
- 🔒 **Lockdown Mode**: Emergency productivity mode with stricter accountability thresholds for a set duration
- 🧑‍💼 **Server Info**: `/server-info` reports server details and the bot's permissions
- ☕ **Flowmodoro Break System**: Short (20%) or long (60%) breaks based on focus time, plus custom durations and break-end pings
- 📈 **Progress & Statistics**: Today's task progress, paginated personal stats (streaks, averages, records, activity) and global daily stats
- 🌐 **Per-User Timezones**: IANA timezone support for summaries, daily stats, habit cutoffs, calendar days, and `/session modify`
- 🗄️ **Database Logging**: SQLite database for sessions, breaks, reminders, calendar changes, habits, and settings
- 🤖 **AI Chatbot**: Ping the bot in any channel or thread and it replies using recent chat context and image attachments via OpenRouter; tools cover notes, productivity insights, daily summaries, progress, habits, accountability status, calendar tasks, and clearing focus session data
- 🔐 **Admin Tools**: Server setup, calendar/Notion management, graceful shutdown, and centralized error logging

> **Removed features:** The token/gacha system and daily `/habits submit` tracker were removed; the custom habit tracker is the active habit system. Their code is preserved in [`archive/`](archive/README.md) for future reuse.

## Commands

Pact keeps its command surface compact by grouping related actions:

### Focus Sessions

- `/finish [image]` - Mark your current session as completed, optionally attaching a proof screenshot
- `/upload image:<file>` - Add/replace a screenshot for your most recent completed session
- `/link` - Link your current session to a task from today (Notion if connected, otherwise Google Calendar)
- `/justify reason:<text>` - Explain recent calendar task changes

The old `/session stop`, `/session break`, and `/session modify` subcommands are archived in [`archive/commands/session.ts`](archive/commands/session.ts).

### Status

Everything status-related lives under one command:

- `/status today [user]` - Today's task progress, completed/unfinished/missed tasks, and late status
- `/status stats [user] [days]` - Focus statistics, session history, and global daily stats (paginated)
- `/status partners` - Show accountability partners and pending requests
- `/status invite user:<@user>` - Invite an accountability partner (via DM)
- `/status remove user:<@user>` - Remove an accountability partner
- `/status accountability [options]` - Configure accountability conditions
- `/status accountability-status` - Show accountability settings, partners, and lockdown state
- `/status lockdown action:<start|stop|status> [duration]` - Manage emergency lockdown mode
- `/status server` - Show server information and the bot's permissions

### Habits & Weekly Self-Regulation

- `/habits add name:<text> [completion_time:<HH:MM>] [description:<text>]` - Add a habit with an optional deadline (5-minute grace)
- `/habits edit id:<n> [name] [description] [completion_time:<HH:MM|none>]` - Edit a habit
- `/habits list` - View habits, streaks, consecutive misses, and today's status
- `/habits complete [id:<n>] [name:<text>] [proof:<image>]` - Complete a habit today; optional proof can be checked by the decision model
- `/habits remove [id:<n>] [name:<text>]` - Remove a habit by ID or name

The habit tracker is a per-user feature flag (`habitTrackingEnabled`), disabled by default. Enable it with `/settings flags feature:habitTrackingEnabled enabled:true`.

Weekly productivity reviews include a **Set STOP / START / CONTINUE** button that opens a form. Each section needs at least one element (separate multiple items with commas, semicolons, or newlines); missing plans trigger a next-day ping in the same place as the daily summary. There is no separate `/weekly` command.

Habit ID options support Discord autocomplete search (`#id • name`). Late completions use deterministic local time (deadline + 5 minutes). Missing a day subtracts 1 from the streak on the first failure; a second consecutive failure resets the streak to 0.

### Notes

- `/notes add|list|edit|complete|delete|clear-completed` - Manage fleeting notes
  - `/notes add content:<text> [reminder:<time>] [priority:<low|medium|high>]` - Add a note with an optional reminder date (e.g. `in 2h`, `tomorrow 09:00`, `2026-01-02 18:30`)
  - `/notes list [include_cleared:<true|false>]` - Post a visible compiled list of your notes
  - `/notes edit id:<n> [content] [reminder] [priority]` - Edit a note; use `none` to clear the reminder
  - `/notes complete id:<n>` / `/notes delete id:<n>` - Clear or delete a note (ID options support autocomplete/search by content)
  - `/notes clear-completed` - Delete all cleared notes

### Personal Settings

- `/settings timezone [timezone:<IANA>] [reset:<true|false>]` - Show or set your timezone (defaults to UTC)
- `/settings channel [channel:#channel-or-thread]` - Set the text channel **or thread** for personal reminders, summaries, and notifications (leave empty to use the current channel/thread). Session reminders can also be delivered in DMs when summary DMs are enabled.
- `/settings summary [time:<HH:MM>] [timezone:<IANA>] [dm:<true|false>] [channel:#channel-or-thread]` - Show or configure your daily summary time, delivery, and channel/thread
- `/settings productivity [mode:<percent|stdev>] [percent:<n>] [stdev_multiplier:<n>]` - Configure weekly productivity thresholds (default ±10%)
- `/settings flags [feature:<name>] [enabled:<true|false>]` - List or toggle your personal features (habit tracker, voice reminder, justifications, weekly productivity review, self-regulation)
- `/settings notion-connect|notion-disconnect|notion-list` - Connect/list/remove a read-only Notion database as your task source

### Setup & Administration (Admin only)

- `/config show|ai|reminder|admin|debug-summary|shutdown` - View/edit bot configuration (session-policy is archived in `archive/commands/config.ts`)
- `/config setup voice_channel:#voice [log_channel:#channel-or-thread]` - Configure the focus voice channel and session log channel/thread
- `/config calendar-add|calendar-remove|calendar-list|calendar-auth` - Manage Google Calendar integration
- `/help` - Show a categorized list of commands and features

## Installation

### Prerequisites

- Node.js 18.x or higher
- npm
- Discord Bot Token
- OpenRouter API key (required for the AI chatbot and optional habit proof verification)
- Google Calendar API credentials and/or a Notion integration token (optional, for task tracking)

### Setup Steps

1. **Clone and install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**

   Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```

   ```env
   DISCORD_TOKEN=your_discord_bot_token
   DISCORD_CLIENT_ID=your_client_id
   DATABASE_PATH=./database.sqlite

   # Required for the AI chatbot
   OPENROUTER_API_KEY=your_openrouter_api_key

   # Optional: Notion read-only calendar (database must be shared with the integration)
   NOTION_API_TOKEN=your_notion_integration_token

   # Optional: deploy commands instantly to one server
   # DISCORD_GUILD_ID=your_test_server_guild_id
   ```

3. **Build the TypeScript code:**
   ```bash
   npm run build
   ```

4. **Deploy slash commands:**
   ```bash
   npm run deploy
   ```

5. **Start the bot:**
   ```bash
   npm start
   ```

   For development: `npm run dev`.

6. **Configure in Discord:**
   ```text
   /setup voice_channel:#your-focus-channel log_channel:#your-log-channel
   ```

   The bot supports multiple servers. Users should set `/settings timezone` and `/settings channel` so reminders, summaries, and justifications go to the right place.

## How It Works

### Focus Session Workflow

1. **Join Voice Channel** - Bot logs session start in the log channel with buttons: Finished ✅ | Break ☕ | Stop ⏹️
2. **Task Linking** - Auto-links the current, upcoming (within 15 minutes), or most recent unfinished task from Notion (if connected) or Google Calendar
3. **Break Timer** - Flowmodoro breaks (20% or 60% of focus time, or custom) with return tracking
4. **Timeout** - Leaving the focus channel without finishing triggers a warning, then a timeout after 5 more minutes
5. **Completion** - Finish/stop via buttons or `/session finish|stop`; optional proof can be uploaded

Sessions shorter than **10 minutes** or longer than **5 hours** are deleted and excluded from stats (configurable via `sessionPolicy`).

### Daily Summaries & Notifications

- Daily summary at the configured time with focus time, breaks, completed/unfinished/missed tasks, and calendar changes
- Page 2 includes a 7-day tracking chart
- Sent to the user's personal channel or private DMs

### Fleeting Notes

- `/notes add` accepts optional reminders (`in 2h`, `tomorrow 09:00`, `2026-01-02 18:30`, ISO timestamps)
- Reminders arrive as a private DM with Clear and Delay (1h/1d/3d/1w) buttons
- `/notes list` posts a visible compiled list sorted by priority
- Note ID options use autocomplete so you can pick a note by content without checking IDs

### Custom Habit Tracker

- Per-user, per-server toggle with `/habits toggle`
- Optional per-habit deadline in the user's timezone with a deterministic 5-minute grace window
- Optional proof image sent to the decision model for validation (fails open if the model is unavailable)
- Duplicate active names are rejected; `/habits edit` updates name, description, or deadline (`none` clears it)
- Complete or remove by ID (with autocomplete) or exact name
- The habit scheduler processes missed days at day rollover in each user's timezone

### Weekly Productivity Reviews & Self-Regulation

Once every 7 days at the user's summary time (or 20:00 local), the bot compares the last 7 days with the previous 7 days and delivers the review in the **same place as the daily summary** (private DMs when enabled, otherwise the configured channel or thread):

- Metrics include total focus minutes, average session length, session count, and active days
- Classification uses total focus-minute change vs. a neutral band:
  - **Percent mode (default):** ±10% of the average weekly total focus minutes, configurable with `/settings productivity`
  - **Stdev mode:** `stdev_multiplier × standard deviation` of daily focus minutes across the 14-day window
- **Improved** → green review with a 14-day graph
- **Relatively unchanged** → amber review for changes within the neutral band
- **Declined** → red review with focus reminder/lockdown suggestion for the user, plus a focus reminder to accountability partners
- Previous STOP / START / CONTINUE plans are reviewed with reflection questions, especially after a decline

**STOP / START / CONTINUE (inside the weekly review):**
- The weekly review contains a **Set STOP / START / CONTINUE** button that opens a form pre-filled with the previous plan
- Each of STOP, START, and CONTINUE requires at least one element; incomplete submissions are rejected
- If no plan is submitted by the next day, the bot pings the user in the same place as the daily summary, with the same button
- Off by default; enable it for yourself with `/feature-flags feature:STOP/START/CONTINUE enabled:true`
- No separate `/weekly` command is needed

### Accountability & Lockdown

- Accountability links are mutual and require DM approval
- Checks use the user's timezone and Notion/Google Calendar tasks:
  - **Not started** after the scheduled start + grace period
  - **Completion rate** below threshold at the daily check time
  - **Habit missed** (optional) when active custom habits with deadlines are not completed after deadline + 5 minutes
- Alerts go to the user and all accepted accountability partners, deduplicated per task/day
- Lockdown forces 100% completion, 1-minute grace, and `[LOCKDOWN]` alerts; expires automatically

### AI Chatbot

Ping the bot in any channel or thread. It reads recent channel history and image attachments from the trigger message.

**AI task tools:** `add_fleeting_note`, `list_fleeting_notes`, `clear_fleeting_notes`, `update_fleeting_note`, `get_productivity_insights`, `get_focus_progress`, `get_today_calendar_tasks`, `get_upcoming_calendar_tasks`, `get_daily_summary`, `get_habit_insights`, `find_server_members` (look up server display names/usernames/IDs), `get_accountability_status` (includes partner display names), `clear_session_data` (deletes the user's sessions/breaks/reminders, optionally within a date range; full clears also reset weekly review state), `add_habit`, `list_habits`, `complete_habit`, `remove_habit`. All tools are user-scoped.

- The bot reads this README as documentation context
- Chat history is read on demand from Discord, not stored
- Replies split at 2000 characters; mentions in AI output are disabled

### Google Calendar Integration

1. Create a project in the [Google Cloud Console](https://console.cloud.google.com/)
2. Enable the Google Calendar API
3. Create OAuth 2.0 credentials (Desktop app)
4. Download credentials and save as `credentials.json` in the project root (or set `GOOGLE_CREDENTIALS_PATH`)
5. Run `npm run setup:calendar` (or `npm run setup:calendar -- <code>`) and save `token.json` (or set `GOOGLE_TOKEN_PATH`)
6. In Discord: `/calendar add calendar_id:<id> user:@User [label]`

For each linked calendar the bot checks today's events every minute (user timezone), schedules voice reminders, pings users not in the focus channel, detects same-day deletions/renames/reschedules for justifications, and tracks task outcomes. Tasks from Notion replace Google Calendar tasks for users who connect Notion.

### Notion Calendar Integration (read-only)

1. Create a Notion integration with read content capability and copy its token
2. Add `NOTION_API_TOKEN=<token>` to `.env`
3. Share your Notion database with the integration
4. In Discord: `/notion connect database_id:<id-or-url> [label]`

The bot auto-detects the title and date properties (override with `date_property` / `title_property`), queries pages read-only, and uses them as the user's tracked tasks for session linking, `/session task`, `/progress`, daily summaries, accountability, heatmaps, and AI calendar tools. Use `/notion disconnect` to fall back to Google Calendar.

### Server Names & Threads

- Pact resolves Discord **server display names / nicknames** (with REST fallback when a member is not cached) for session logs, session commands, `/stats`, mentions in AI chat, and accountability partner names. The AI can also search server members by name or ID with `find_server_members`.
- If names show as global usernames or "Unknown", enable **Server Members Intent** in the Discord Developer Portal (and make sure the bot has View Channels/Read Message History where needed).
- **Threads:**
  - The AI chatbot works in threads (it joins the thread when pinged).
  - Daily summaries, personal reminders, and session log channels can be configured to a thread via `/settings channel`, `/settings summary channel`, or `/setup log_channel`; leaving the channel option empty uses the current channel/thread (run the command inside the thread).
  - `/session` commands work in threads, but the **focus voice channel** must be a voice channel — Discord threads are text-only, so a voice channel cannot be a thread.

### Feature Flags (Per User)

All optional features are **off by default**. Each user chooses what to enable; the flags follow the user across servers and are not server-wide. Check your current flags with `/feature-flags`, then enable only what you want:

```text
/feature-flags feature:Voice reminder enabled:true
/feature-flags feature:Task change justifications enabled:true
/feature-flags feature:Weekly productivity review enabled:true
/feature-flags feature:STOP/START/CONTINUE enabled:true
```

- **Voice reminder** — ping when a calendar/Notion task starts and you are not in the focus channel
- **Task change justifications** — ask you to explain same-day calendar changes with `/justify`
- **Weekly productivity review** — improved/unchanged/declined weekly report with STOP / START / CONTINUE
- **STOP/START/CONTINUE** — show the self-regulation section/button in weekly reviews and ping you the next day if it is missing

Disable any feature with `enabled:false`. The flags are stored per Discord user in `user_feature_flags`; old server-wide flag entries in `config.json` are ignored.

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_TOKEN` | Yes | Discord bot token |
| `DISCORD_CLIENT_ID` | Yes (deploy) | Discord application/client ID |
| `DATABASE_PATH` | No | SQLite file path (default `./database.sqlite`) |
| `OPENROUTER_API_KEY` | No (required for AI chat) | OpenRouter API key |
| `NOTION_API_TOKEN` | No | Notion integration token (read-only calendar) |
| `GOOGLE_CREDENTIALS_PATH` / `GOOGLE_TOKEN_PATH` | No | Override Google OAuth file locations |
| `DISCORD_GUILD_ID` | No | Deploy commands to one guild for instant updates |

### config.json Structure

```json
{
  "reminderDelayMinutes": 3,
  "adminUserId": "YOUR_DISCORD_USER_ID",
  "sessionPolicy": { "minMinutes": 10, "maxMinutes": 300 },
  "ai": {
    "enabled": true,
    "model": "nvidia/nemotron-3.5-super-vl:free",
    "decisionModel": "perplexity/pplx-decider-v1.3:free",
    "historyLimit": 10,
    "followUpMessages": 10,
    "reasoning": "medium"
  },
  "guilds": {
    "GUILD_ID": {
      "voiceChannelId": "VOICE_CHANNEL_ID",
      "logChannelId": "LOG_CHANNEL_ID",
      "googleCalendar": {
        "default": { "calendarId": "calendar@group.calendar.google.com", "userId": "DISCORD_USER_ID" }
      },
      "notionCalendar": {
        "default": { "databaseId": "32-hex-notion-db-id", "userId": "DISCORD_USER_ID" }
      }
    }
  }
}
```

## Database Schema

SQLite tables include: `sessions`, `breaks`, `reminders`, `user_stats`, `user_settings` (summary time/channel, timezone, `last_productivity_review_date`, productivity threshold mode/percent/stdev multiplier), `calendar_changes`, `fleeting_notes`, `accountability_settings`, `accountability_links`, `accountability_alerts`, `habit_system_settings`, `habit_definitions`, `habit_completions`, `weekly_self_regulation`, `self_regulation_prompts`, and `user_feature_flags`.

Legacy token/gacha/submission tables are no longer created by new installs; existing databases may still contain them. Their schema is archived in [`archive/db/legacy_habit_tables.sql`](archive/db/legacy_habit_tables.sql).

## Project Structure

```text
src/
├── commands/
│   ├── config.ts, finish.ts, habits.ts, help.ts, justify.ts, link.ts,
│   ├── notes.ts, settings.ts, status.ts, upload.ts
├── events/                # interactionCreate, messageCreate, ready, voiceStateUpdate
├── database/              # db.ts, queries.ts, helpers.ts
├── services/
│   ├── accountabilityService.ts, aiService.ts, aiTools.ts, breakService.ts,
│   ├── calendarService.ts, chartService.ts, customHabitService.ts,
│   ├── decisionService.ts, googleAuth.ts, habitDecisionService.ts,
│   ├── noteService.ts, notionService.ts, productivityReviewService.ts,
│   ├── selfRegulationService.ts, sessionService.ts, statsService.ts,
│   ├── summaryService.ts, taskService.ts
├── types/                 # index.ts, calendar.ts
├── utils/                 # config, errorLogger, featureFlags, lateDetection,
│                          # setupCalendar, taskUtils, timeParsing, timeUtils,
│                          # timezone, userNames
├── deploy-commands.ts
└── index.ts
archive/                   # Preserved legacy commands (session stop/break/modify, session-policy, etc.)
```

## Development

- `npm run build` — Compile TypeScript
- `npm run dev` — Run with ts-node
- `npm start` — Run compiled bot
- `npm run deploy` — Deploy slash commands
- `npm run setup:calendar` — Google OAuth helper
- `npm run typecheck` / `npm test` — Typecheck

Unhandled errors are written to `logs/errors.json`; if `adminUserId` is set, the admin also gets rate-limited DMs.

## License

ISC

## Contributing

Personal project for habit tracking. Feel free to fork and adapt.
