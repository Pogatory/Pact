# Pact Discord Bot

**Version:** 2.0.1

A Discord bot for habit contract tracking with voice channel focus monitoring, Google Calendar integration, daily summaries, automated reminders, fleeting notes, accountability partners, lockdown mode, and an AI chatbot using the Flowmodoro framework.

## Key Features

- 🎯 **Habit Contract Tracking**: Monitor daily schedules and task commitments
- 🎤 **Voice Channel Monitoring**: Automatically track focus sessions when joining the configured "Questing time" voice channel
- 📋 **Session Logging**: Dedicated log channel with real-time session tracking, buttons, and summaries
- ✅ **Session Outcomes**: Mark sessions as finished (with optional proof image), stopped, or on break via slash commands or buttons
- ⏰ **Smart Timeout System**: Pings users who leave without marking a session; auto-marks as timeout after 5 more minutes
- 🔗 **Calendar Task Linking**: Auto-links a session to the current/upcoming calendar task, or link manually with `/task`
- 📅 **Google Calendar Integration**: Reads scheduled tasks, schedules reminders, and detects same-day task changes
- 💡 **Voice Reminders**: Pings users 3–4 minutes after a scheduled task start (configurable) if they are not in the focus voice channel
- ⚖️ **Calendar Change Justifications**: Detects deleted/renamed/rescheduled tasks and asks users to explain changes with `/justify`
- 📊 **Daily Focus Summaries**: Per-user daily summary in a personal channel or private DMs with completed, unfinished, and missed tasks plus calendar changes
- 🗒️ **Fleeting Notes**: Personal notes with optional reminder and update check-in dates; reminders ping you in DMs and update check-ins include clear/delay buttons
- 🤝 **Accountability Partners**: Mutual partner links approved in DMs, with configurable completion-rate, not-started, and habit-missed alerts
- 🔒 **Lockdown Mode**: Emergency productivity mode with stricter accountability thresholds for a set duration
- 🧑‍💼 **Server Info**: `/server-info` reports server details and the bot's permissions
- ☕ **Flowmodoro Break System**: Short (20%) or long (60%) breaks based on focus time, plus custom durations and break-end pings
- 📈 **Progress & Statistics**: Today's task progress, paginated personal stats (streaks, averages, records, activity) and global daily stats
- 🌐 **Per-User Timezones**: IANA timezone support for summaries, daily stats, habit cutoffs, calendar days, and `/modify-session`
- 🗂️ **Habit Tracker & Tokens**: Daily habit image submissions with early/late windows, a token gacha, token balance, and reward spending
- 🗄️ **Database Logging**: SQLite database for sessions, breaks, reminders, calendar changes, habit submissions, tokens, and settings
- 🤖 **AI Chatbot**: Ping the bot in any channel or thread and it replies using recent chat context and image attachments via OpenRouter
- 🔐 **Admin Tools**: Server setup, calendar management, feature flags, graceful shutdown, and centralized error logging

## Commands

### Setup & Administration

- `/setup voice_channel:#channel log_channel:#channel` - Configure the bot for this server (Admin only)
  - Sets the voice channel to monitor and the text channel for session logs
- `/feature-flags feature:<voice reminder|task change justifications> enabled:<true|false>` - Toggle server features (Admin only)
- `/calendar add|remove|list|auth` - Manage Google Calendar integration (Admin only)
  - `/calendar add calendar_id:<id> user:@User [label:<label>]` - Link a calendar to a Discord user
  - `/calendar remove user:@User label:<label>` - Unlink a calendar
  - `/calendar list` - View configured calendars
  - `/calendar auth` - Get the Google authorization URL
- `/shutdown` - Gracefully shut down the bot (Admin only)

### Focus Sessions

- `/break` - Take a Flowmodoro break (short 20%, long 60%, or custom duration)
- `/finish [image]` - Mark your current session as completed, optionally attaching a proof screenshot
- `/stop [reason]` - Mark your current session as stopped (unfinished)
- `/upload image:<file>` - Add/replace a screenshot for your most recent completed session
- `/task` - Link your current session to a calendar task from today
- `/modify-session time:<HH:MM>` - Adjust the end time of your most recent completed session (within 24 hours, in your timezone)
- `/progress [user]` - View today's task progress, completed/unfinished/missed tasks, and late status
- `/stats [user] [days]` - View focus statistics, session history, and global daily stats (paginated with Previous/Next buttons)

### Summaries & Personal Settings

- `/timezone set|get|reset` - Manage your personal timezone (IANA name, e.g. `America/New_York`; defaults to UTC)
- `/personal-channel channel:#channel` - Set the text channel for personal reminders, summaries, and notifications
- `/summary-config time:<HH:MM> [timezone:<IANA>] [dm:<true|false>]` - Configure your daily summary time and delivery (personal channel or private DMs)
- `/notes add|list|edit|complete|delete|clear-completed` - Manage fleeting notes
  - `/notes add content:<text> [reminder:<time>] [update:<time>] [priority:<low|medium|high>]` - Add a note with optional reminder and update check-in dates (e.g. `in 2h`, `tomorrow 09:00`, `2026-01-02 18:30`)
  - `/notes list [include_cleared:<true|false>]` - Post a visible compiled list of your notes
  - `/notes edit id:<n> [content] [reminder] [update] [priority]` - Edit a note; use `none` to clear a reminder or update date
  - `/notes complete id:<n>` / `/notes delete id:<n>` - Clear or delete a note
  - `/notes clear-completed` - Delete all cleared notes
- `/accountability invite|partners|remove|config|status` - Manage accountability partners and conditions
  - `/accountability invite user:@User` - Ask a user to be your accountability partner (they accept/decline in DMs)
  - `/accountability config [enabled] [completion_threshold] [start_grace_minutes] [daily_check_time] [notify_not_started] [notify_completion_rate] [notify_habit_missed]` - Configure/toggle accountability conditions
  - `/accountability status` - Show your settings, partners, and lockdown status
- `/lockdown start duration:<e.g. 2h>|stop|status` - Toggle stricter emergency accountability for a set time
- `/server-info` - Show server information and the bot's permissions in the current channel
- `/help` - Show a categorized list of commands and features
- `/justify reason:<text>` - Explain recent calendar task changes
- `/habit-config [early_time:<HH:MM>] [late_time:<HH:MM>]` - Configure habit submission windows (uses your timezone)

### Habit Tracker & Tokens

- `/submit image:<file>` - Submit your daily habit tracker picture for a token reward
  - Submitting before your early time (plus a 5-minute grace period) triggers a gacha roll
  - Submitting after your late time (plus a 5-minute grace period) marks the submission late
  - One submission per day per server, using your timezone
- `/tokens` - View your token balance, submission history, and gacha rates
- `/spend-tokens amount:<n> [reason:<text>]` - Spend tokens on rewards

**Gacha rates:** 65% → 0 tokens, 25% → 1 token, 9.4% → 2 tokens, 0.6% → 10 tokens.

### Debug Commands

- `/debug-summary [user]` - Manually generate a daily summary (debug mode)
- `/debug-gacha [rolls]` - Test gacha roll distribution without animation

## Installation

### Prerequisites

- Node.js 18.x or higher (recommended)
- npm or yarn
- Discord Bot Token
- Google Calendar API credentials (optional, required for calendar features)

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

   Fill in your Discord credentials and optional settings:
   ```env
   DISCORD_TOKEN=your_discord_bot_token
   DISCORD_CLIENT_ID=your_client_id
   DATABASE_PATH=./database.sqlite

   # Required for the AI chatbot
   OPENROUTER_API_KEY=your_openrouter_api_key

   # Optional: For faster development (instant command deployment)
   # DISCORD_GUILD_ID=your_test_server_guild_id
   ```

   - `DISCORD_TOKEN` — Bot token (required)
   - `DISCORD_CLIENT_ID` — Application/client ID (required for command deployment)
   - `DATABASE_PATH` — SQLite database file path (defaults to `./database.sqlite`)
   - `OPENROUTER_API_KEY` — OpenRouter API key used by the AI chatbot
   - `DISCORD_GUILD_ID` — Optional; deploys commands instantly to one server instead of globally (global commands can take up to 1 hour to propagate)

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

   For development with auto-reload:
   ```bash
   npm run dev
   ```

6. **Configure in Discord:**

   In any server where you've added the bot, run:
   ```text
   /setup voice_channel:#your-focus-channel log_channel:#your-log-channel
   ```

   This configures:
   - **Voice channel** to monitor for focus sessions
   - **Log channel** where session tracking and summaries are posted

   The bot supports multiple servers, each with its own configuration. Users may also want to set `/timezone` and `/personal-channel` so reminders, summaries, and justifications go to the right place.

## How It Works

### Focus Session Workflow

1. **Join Voice Channel**
   - Bot logs session start in the log channel
   - Creates an embed with session info and buttons: Finished ✅ | Break ☕ | Stop ⏹️
   - Auto-links the session to the current or upcoming (within 15 minutes) calendar task, if available

2. **During Session**
   - Bot tracks your time in real time
   - You can click buttons or use slash commands anytime
   - A reminder suggests a break after 2 continuous hours without a break
   - A break-end ping is sent when your Flowmodoro break finishes

3. **Leaving Without Action**
   - Bot waits 1 minute, then pings you in the log channel
   - You have 5 minutes to mark your session status
   - If no response → marked as timeout ⚠️

4. **Session Completion**
   - Use `/finish` (optionally with a screenshot) for completed tasks
   - Use `/stop` for unfinished tasks
   - Use `/break` to take a Flowmodoro break
   - Use `/upload` later to attach or replace proof for the latest completed session
   - Bot posts a session summary with stats and updates task progress

### Session Status Types

- **✅ Finished** — Task completed successfully (can include proof image)
- **⏹️ Stopped** — Task unfinished (counts as incomplete)
- **☕ Break** — Taking a break (Flowmodoro timing)
- **⚠️ Timeout** — Left without marking status (automatic after 6 minutes total)

### Late Detection

Sessions are marked as late if the first join for a task occurs more than 5 minutes after the relevant calendar event start time. Late status appears in `/progress` and daily summaries.

### Daily Summaries & Notifications

Once configured with `/summary-config` (plus `/personal-channel` unless you enable the `dm:true` option), the bot sends a daily summary at your chosen time (in your timezone) either to your personal channel or as a private DM. It contains:

- Total focus time, break time, and session count
- Completed, unfinished, and completely missed calendar tasks (including late markers)
- Calendar changes detected that day and any justification provided

Additional personal notifications include:

- Task-start voice reminders (if not already in the focus channel)
- Calendar change justification requests
- A congratulations message when all of today's calendar tasks are finished

## Configuration

### Session Validity Window

Focus sessions shorter than **10 minutes** (accidental-channel-join noise) or longer than **5 hours** (AFK / forgotten sessions) are automatically deleted and excluded from statistics. Sessions are purged at startup and every 15 minutes. The thresholds are configurable in `config.json`:

```json
{
  "sessionPolicy": { "minMinutes": 10, "maxMinutes": 300 }
}
```

### config.json Structure

The bot automatically creates and manages this file when you use `/setup` and `/calendar`. A full example:

```json
{
  "reminderDelayMinutes": 3,
  "adminUserId": "YOUR_DISCORD_USER_ID",
  "sessionPolicy": { "minMinutes": 10, "maxMinutes": 300 },
  "ai": {
    "enabled": true,
    "model": "nvidia/nemotron-3.5-super-vl:free",
    "historyLimit": 10,
    "followUpMessages": 10,
    "reasoning": "medium"
  },
  "guilds": {
    "GUILD_ID_1": {
      "voiceChannelId": "VOICE_CHANNEL_ID",
      "logChannelId": "LOG_CHANNEL_ID",
      "calendarJustificationsEnabled": true,
      "voiceReminderEnabled": true,
      "googleCalendar": {
        "default": {
          "calendarId": "calendar@group.calendar.google.com",
          "userId": "DISCORD_USER_ID"
        }
      }
    }
  }
}
```

- `reminderDelayMinutes` — Minutes after a task's scheduled start to send a voice reminder (default `3`)
- `adminUserId` — Optional Discord user ID that receives error DMs from the centralized error logger
- `sessionPolicy` — Min/max valid session durations in minutes
- `ai` — AI chatbot settings (model, history limit, reasoning effort, etc. — see [AI Chatbot](#ai-chatbot))
- `guilds.<id>` — Per-server configuration:
  - `voiceChannelId` / `logChannelId` — Set via `/setup`
  - `googleCalendar` — Labeled calendar mappings set via `/calendar add`
  - `calendarJustificationsEnabled` / `voiceReminderEnabled` — Set via `/feature-flags`

Each guild (server) can have its own voice channel, log channel, feature flags, and calendar configurations.

### AI Chatbot

The bot responds to messages that mention it (ping it) in any channel or thread it can read. When pinged, it:

1. Joins the thread if the ping happened in one (so it stays part of the thread)
2. Reads the last `historyLimit` messages (default 10) from that channel or thread
3. Reads any image/screenshot attachments on the ping/trigger message only (older history images, such as generated charts, are not sent)
4. Replies in a casual Discord chat style with common abbreviations (btw, idk, tbh, etc.), while staying calm, neutral, concise, and free of emojis and exclamation points
5. Uses this README as documentation context so it can answer questions about Pact's commands, setup, permissions, and features
6. Stays in the conversation for the next `followUpMessages` messages (default 10) so users do not need to ping it for every follow-up

After a ping, the bot continues to respond to the next `followUpMessages` human messages in the same channel or thread without needing another ping. Each direct ping resets the counter. The follow-up window expires after 10 minutes of inactivity, or immediately if `followUpMessages` is `0`. It ignores its own messages and other bots.

AI replies may span multiple lines or short paragraphs when useful. Exclamation points are also stripped from model output in code as a fallback.

**Setup:**

1. Get an API key from [OpenRouter](https://openrouter.ai/keys) and add it to `.env`:
   ```env
   OPENROUTER_API_KEY=sk-or-v1-your-key-here
   ```
2. Make sure the bot has **Read Message History**, **Send Messages**, and **Send Messages in Threads** permissions in the channels where you want it to answer (it already has the `MessageContent` gateway intent in `src/index.ts`).
3. Optional: adjust the AI settings in `config.json`:
   ```json
   {
     "ai": {
       "enabled": true,
       "model": "nvidia/nemotron-3.5-super-vl:free",
       "historyLimit": 10,
       "followUpMessages": 10,
       "reasoning": "medium",
       "maxTokens": 2048
     }
   }
   ```

   - `enabled` — Turn the AI chatbot on/off (default `true`)
   - `model` — OpenRouter model ID (default `nvidia/nemotron-3.5-super-vl:free`, which supports text and images)
   - `historyLimit` — Number of recent messages read before the trigger message (default `10`, max `100`)
   - `followUpMessages` — Number of messages after a ping that the bot will answer without another ping (default `10`, max `100`; set `0` to require a ping every time)
   - `reasoning` — Reasoning effort: `off`, `low`, `medium`, or `high` (default `medium`)
   - `maxTokens` — Maximum completion tokens (default `2048`)
   - `systemPrompt` — Optional custom system prompt (omit to use the built-in casual Discord-style prompt; README documentation is still appended as context)

**Image input:** There are no image-specific settings in `config.json` — image attachments are handled automatically. Discord attachments on the trigger message are downloaded by the bot and sent to OpenRouter inline as base64 data URLs (the free Nvidia endpoint rejects remote image URLs). Up to four images are included per request; each image must be 10 MB or smaller, with a 20 MB total cap. Images attached to older chat history are not sent to the model, which avoids requests failing when channels contain chart images or old screenshots.

**Free tier notes:** The default model uses OpenRouter's free tier. If the free request limit is reached (HTTP 429) or credits run out (HTTP 402), the bot replies with a short message saying requests are unavailable instead of staying silent. Other API failures also produce a short plain error message.

**Notes:**

- The bot reads `README.md` from the project root (cached by file modification time) and includes it in the AI system prompt so it can answer questions about its own features and setup.
- Chat history is read on demand from Discord — it is not stored in the database or sent anywhere except the OpenRouter request.
- Only messages in the current channel/thread are read; the bot also filters out other bots' messages.
- Replies are capped at Discord's 2000-character limit by splitting long answers across multiple messages, and mentions in AI output are disabled to prevent accidental `@everyone` pings.

### Fleeting Notes

Fleeting notes are personal notes stored in SQLite and managed with `/notes`.

- `/notes add` accepts optional `reminder` and `update` dates in your timezone. Supported formats include `in 2h`, `30m`, `tomorrow 09:00`, `2026-01-02 18:30`, `18:30`, and ISO timestamps.
- **Reminder notifications** are sent as a private DM ping only (no buttons).
- **Update notifications** are sent as a private DM with a note embed and buttons to **Clear** the note or delay the update check-in by **1 hour, 1 day, 3 days, or 1 week**.
- `/notes list` posts a visible compiled list of your active notes in the channel, sorted by priority, with each note's reminder and update dates.
- Notes are personal; note IDs are shown in `/notes list` and can be passed to `/notes edit`, `/notes complete`, or `/notes delete`.

### Accountability & Lockdown

Accountability links are mutual and require DM approval:

1. Run `/accountability invite user:@Partner` in a server.
2. The invited user receives a private DM with **Accept** and **Decline** buttons.
3. Once accepted, both users are accountability partners and each becomes an accountability partner for the other.

For each linked user, the accountability scheduler checks conditions every minute using the user's timezone and Google Calendar tasks:

- **Not started**: a scheduled task has not been started within `start_grace_minutes` after its scheduled start time (default 15 minutes).
- **Completion rate**: at `daily_check_time` (default 20:00 local time), today's completed task percentage is below `completion_threshold` (default 80%).
- **Habit missed** (optional): the daily habit tracker was not submitted by the configured late time plus the 5-minute grace period.

When a condition triggers, both the user and all of their accepted accountability partners receive a private DM notification. Alerts are deduplicated per user and per task/day so users are not spammed. Use `/accountability config` to toggle conditions and adjust thresholds/grace times.

**Lockdown** is an emergency mode started with `/lockdown start duration:<e.g. 2h>` and stopped with `/lockdown stop`. While active:

- The completion target is forced to **100%**.
- The not-started grace period is reduced to **1 minute**.
- Not-started and completion-rate alerts are forced on even if they were toggled off, and notifications to partners are tagged `[LOCKDOWN]`.
- Lockdown expires automatically after the configured duration (up to 30 days).

### Discord Permissions & Intents

The bot requests these gateway intents in `src/index.ts`:

- `Guilds`
- `GuildMembers` (server member/server information; enable **Server Members Intent** in the Discord Developer Portal)
- `GuildMessages`
- `MessageContent` (enable **Message Content Intent** in the Discord Developer Portal)
- `GuildVoiceStates`
- `DirectMessages` (for DM notifications and DM button interactions)

In the Discord Developer Portal, enable both privileged intents (**Server Members Intent** and **Message Content Intent**). The bot also needs these permissions in your server/channels:

- View Channels, Send Messages, Read Message History, Send Messages in Threads, Use Application Commands
- Connect (for focus voice channel monitoring)
- Users must allow direct messages from server members in the server's privacy settings to receive note reminders, accountability requests, accountability alerts, and DM summaries.

Use `/server-info` to inspect the server and the bot's current channel permissions.

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_TOKEN` | Yes | Discord bot token |
| `DISCORD_CLIENT_ID` | Yes (for deploy) | Discord application/client ID |
| `DATABASE_PATH` | No | SQLite file path (default `./database.sqlite`) |
| `OPENROUTER_API_KEY` | No (required for AI chat) | OpenRouter API key for the AI chatbot |
| `DISCORD_GUILD_ID` | No | Deploy commands to a single guild for instant updates |

## Database Schema

The bot uses SQLite (`database.sqlite` by default) with the following tables:

- **sessions** — Voice channel join/leave tracking, task linkage, completion type, proof image
- **breaks** — Break duration, type, and return tracking
- **reminders** — Sent reminder history
- **user_stats** — Cached user statistics (total focus, sessions, breaks, strikes)
- **user_settings** — Per-user daily summary time/channel, personal channel, timezone, last summary date
- **calendar_changes** — Detected calendar modifications, change groups, and justifications
- **habit_submissions** — Daily habit image submissions, tokens earned, late flag
- **habit_settings** — Per-user early/late submission times
- **user_tokens** — Token balance per user and guild
- **token_spending** — Token expenditure history
- **fleeting_notes** — Personal notes, priority, status, reminder/update timestamps
- **accountability_settings** — Per-user accountability thresholds, toggles, and lockdown window
- **accountability_links** — Pending/accepted mutual accountability partner links
- **accountability_alerts** — Deduplication log for accountability notifications
- **user_settings** — Now also stores `dm_summary_enabled` for private-DM daily summaries

## Project Structure

```text
src/
├── commands/              # Slash commands
│   ├── accountability.ts  # Accountability partners, settings, status
│   ├── break.ts           # Flowmodoro break selection
│   ├── calendar.ts        # Calendar management (add/remove/list/auth)
│   ├── feature-flags.ts   # Server feature toggles
│   ├── lockdown.ts        # Emergency stricter accountability mode
│   ├── notes.ts           # Fleeting notes commands
│   ├── finish.ts          # Complete active session
│   ├── habit-config.ts    # Habit submission windows
│   ├── help.ts            # Categorized command help
│   ├── justify.ts         # Justify calendar changes
│   ├── modify-session.ts  # Adjust latest session end time
│   ├── personal-channel.ts# Set personal notification channel
│   ├── progress.ts        # Today's task progress
│   ├── server-info.ts     # Server information + bot permissions
│   ├── setup.ts           # Server setup
│   ├── shutdown.ts        # Graceful shutdown
│   ├── spend-tokens.ts    # Spend token balance
│   ├── stats.ts           # Paginated stats + global stats
│   ├── stop.ts            # Stop active session
│   ├── submit.ts          # Daily habit submission + gacha
│   ├── summary-config.ts  # Daily summary configuration
│   ├── task.ts            # Link session to calendar task
│   ├── timezone.ts        # Personal timezone management
│   ├── tokens.ts          # Token balance and history
│   ├── upload.ts          # Add proof image to latest session
│   └── debug-*.ts         # Debug helpers
├── events/                # Discord event handlers
│   ├── ready.ts
│   ├── interactionCreate.ts
│   ├── messageCreate.ts   # AI chatbot ping handler
│   └── voiceStateUpdate.ts
├── database/              # Database layer
│   ├── db.ts              # Schema, migrations, indexes
│   ├── queries.ts
│   └── helpers.ts
├── services/              # Business logic
│   ├── accountabilityService.ts # Accountability checks, notifications, partner DM buttons
│   ├── aiService.ts       # OpenRouter chat completions + prompt building
│   ├── breakService.ts
│   ├── calendarService.ts # Calendar polling, reminders, change detection
│   ├── googleAuth.ts
│   ├── noteService.ts     # Fleeting note scheduler + DM update buttons
│   ├── sessionService.ts  # Session lifecycle, embeds, timeouts
│   ├── statsService.ts    # Statistics aggregation
│   └── summaryService.ts  # Daily summary scheduler and builder
├── types/                 # TypeScript type definitions
│   ├── index.ts
│   └── calendar.ts
├── utils/                 # Shared utilities
│   ├── config.ts          # config.json load/save and session policy
│   ├── errorLogger.ts     # Error file logging + admin DMs
│   ├── featureFlags.ts    # Per-guild feature flags
│   ├── lateDetection.ts   # Late-arrival detection
│   ├── setupCalendar.ts   # One-time Google OAuth helper
│   ├── taskUtils.ts       # Current/upcoming task lookup
│   ├── timeParsing.ts     # User date/time and duration parsing
│   ├── timeUtils.ts
│   └── timezone.ts        # Timezone conversion helpers
├── deploy-commands.ts     # Slash command deployment
└── index.ts               # Main entry point
```

## Development

### Scripts

- `npm run build` — Compile TypeScript to JavaScript
- `npm run dev` — Run bot in development mode with ts-node
- `npm start` — Run compiled bot from `dist/`
- `npm run deploy` — Deploy slash commands to Discord
- `npm run setup:calendar` — Run the Google Calendar OAuth setup helper

### Adding New Commands

1. Create a new file in `src/commands/`
2. Export `data` (a `SlashCommandBuilder`) and an `execute` function
3. Rebuild and redeploy commands with `npm run build && npm run deploy`

### Error Logging

Unhandled errors and command failures are written to `logs/errors.json` (last 1000 entries). If `adminUserId` is set in `config.json`, the bot also DMs the admin about new errors (rate-limited to avoid spam).

## Google Calendar Integration

To enable Google Calendar integration:

1. Create a project in the [Google Cloud Console](https://console.cloud.google.com/)
2. Enable the Google Calendar API
3. Create OAuth 2.0 credentials (Desktop app)
4. Download credentials and save them as `credentials.json` in the project root
5. Run the authorization flow:
   ```bash
   npm run setup:calendar
   ```
6. In Discord, link calendars to users:
   ```text
   /calendar add calendar_id:your-calendar@group.calendar.google.com user:@User
   ```

**See [CALENDAR_SETUP.md](CALENDAR_SETUP.md) for detailed instructions.**

The bot will:

- Check calendars every minute for today's events (in each user's timezone)
- Schedule voice reminders 3–4 minutes after task start
- Ping users in their personal channel if they are not in the focus voice channel
- Detect same-day task deletions, renames, and reschedules and request justifications
- Track which tasks were started, completed, finished late, or missed

## License

ISC

## Contributing

This is a personal project for habit tracking. Feel free to fork and adapt for your own use!

## Support

For issues or questions, please open an issue on the repository.
