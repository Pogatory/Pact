# Pact Discord Bot

A Discord bot for habit contract tracking with voice channel monitoring, Google Calendar integration, and automated reminders using the Flowmodoro framework.

## Key Features

- 🎯 **Habit Contract Tracking**: Monitor daily schedules and task commitments
- 🎤 **Voice Channel Monitoring**: Automatic tracking of focus sessions when joining "Questing time" voice channel
- 📋 **Session Logging**: Dedicated log channel with real-time session tracking and summaries
- ✅ **Task Completion Tracking**: Mark sessions as finished (with proof images), stopped, or on break
- ⏰ **Smart Timeout System**: Auto-ping users who leave without marking session status
- 📅 **Google Calendar Integration**: Read scheduled tasks and send reminders
- 💡 **Automated Reminders**: Ping users 3-4 minutes after scheduled task start if not in voice channel
- ☕ **Flowmodoro Break System**: Smart break calculation (20% or 60% of focus time)
- 📊 **Statistics Tracking**: Comprehensive stats on focus time, sessions, and completion rates
- 🗄️ **Database Logging**: SQLite database for session history and analytics

## Commands

- `/setup` - Configure the bot for your server (Admin only)
  - Sets the voice channel to monitor
  - Sets the log channel for session tracking
- `/break` - Take a break using the Flowmodoro framework
- `/finish` - Mark your current session as completed
  - Optional: Attach an image of your completed work
- `/stop` - Mark your current session as stopped (unfinished task)
  - Optional: Add a reason for stopping
- `/stats [user]` - View focus statistics and session history
- `/calendar` - Manage Google Calendar integration (Admin only)
  - `/calendar add` - Link a calendar to a Discord user
  - `/calendar remove` - Unlink a calendar
  - `/calendar list` - View configured calendars
  - `/calendar auth` - Get authorization URL

## Installation

### Prerequisites

- Node.js 16.x or higher
- npm or yarn
- Discord Bot Token
- Google Calendar API credentials (optional)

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
   
   Fill in your Discord credentials:
   ```env
   DISCORD_TOKEN=your_discord_bot_token
   DISCORD_CLIENT_ID=your_client_id
   
   # Optional: For faster development (instant command deployment)
   # DISCORD_GUILD_ID=your_test_server_guild_id
   ```
   
   **Note:** Setting `DISCORD_GUILD_ID` makes commands deploy instantly to that specific server (great for testing). Without it, commands deploy globally but take up to 1 hour to appear.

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
   ```
   /setup voice_channel:#your-focus-channel log_channel:#your-log-channel
   ```
   
   This configures:
   - **Voice channel** to monitor for focus sessions
   - **Log channel** where session tracking and summaries are posted
   
   The bot supports multiple servers, each with their own configuration!

## How It Works

### Focus Session Workflow

1. **Join Voice Channel** 
   - Bot logs session start in the log channel
   - Creates an embed with your session info
   - Adds buttons: Finished ✅ | Break ☕ | Stop ⏹️

2. **During Session**
   - Bot tracks your time in real-time
   - You can click buttons or use commands anytime

3. **Leaving Without Action**
   - Bot waits 1 minute, then pings you
   - You have 5 minutes to mark your session status
   - If no response → marked as timeout ⚠️

4. **Session Completion**
   - Use `/finish` (optionally with screenshot) for completed tasks
   - Use `/stop` for unfinished tasks
   - Use `/break` to take a Flowmodoro break
   - Bot posts a session summary with stats

### Session Status Types

- **✅ Finished** - Task completed successfully (can include proof image)
- **⏹️ Stopped** - Task unfinished (counts as incomplete)
- **☕ Break** - Taking a break (Flowmodoro timing)
- **⚠️ Timeout** - Left without marking status (automatic after 6 minutes)

## Configuration

### config.json Structure

The bot automatically creates and manages this file when you use `/setup`. Structure:

```json
{
  "reminderDelayMinutes": 3,
  "guilds": {
    "GUILD_ID_1": {
      "voiceChannelId": "VOICE_CHANNEL_ID",
      "googleCalendar": {
        "user1": {
          "calendarId": "calendar@group.calendar.google.com",
          "userId": "DISCORD_USER_ID"
        }
      }
    }
  }
}
```

Each guild (server) can have its own voice channel and calendar configurations.

## Database Schema

The bot uses SQLite with the following tables:

- **sessions** - Voice channel join/leave tracking
- **breaks** - Break duration and return time tracking
- **reminders** - Sent reminder history
- **user_stats** - Cached user statistics

## Project Structure

```
src/
├── commands/          # Slash commands
│   ├── break.ts      # Break command with Flowmodoro
│   └── stats.ts      # Statistics display
├── events/           # Discord event handlers
│   ├── ready.ts
│   ├── interactionCreate.ts
│   └── voiceStateUpdate.ts
├── database/         # Database layer
│   ├── db.ts
│   └── queries.ts
├── services/         # Business logic
│   ├── breakService.ts
│   └── calendarService.ts
├── types/            # TypeScript type definitions
│   └── index.ts
└── index.ts          # Main entry point
```

## Development

### Scripts

- `npm run build` - Compile TypeScript to JavaScript
- `npm run dev` - Run bot in development mode with ts-node
- `npm start` - Run compiled bot
- `npm run deploy` - Deploy slash commands to Discord

### Adding New Commands

1. Create a new file in `src/commands/`
2. Export `data` (SlashCommandBuilder) and `execute` function
3. Rebuild and redeploy commands

## Google Calendar Integration

To enable Google Calendar integration:

1. Create a project in [Google Cloud Console](https://console.cloud.google.com/)
2. Enable the Google Calendar API
3. Create OAuth 2.0 credentials (Desktop app)
4. Download credentials and save as `credentials.json` in project root
5. Run the authorization flow:
   ```bash
   npm run setup:calendar
   ```
6. In Discord, link calendars to users:
   ```
   /calendar add calendar_id:your-calendar@group.calendar.google.com user:@User
   ```

**See [CALENDAR_SETUP.md](CALENDAR_SETUP.md) for detailed instructions.**

The bot will:
- Check calendars every minute for today's events
- Schedule reminders 3-4 minutes after task start time
- Ping users if they're not in the voice channel
- Track which tasks were started on time

## License

ISC

## Contributing

This is a personal project for habit tracking. Feel free to fork and adapt for your own use!

## Support

For issues or questions, please open an issue on the repository.
