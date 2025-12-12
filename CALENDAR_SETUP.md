# Google Calendar Integration Setup Guide

This guide will help you set up Google Calendar integration for the Pact Discord bot.

## Prerequisites

- Google account with access to Google Calendar
- Access to [Google Cloud Console](https://console.cloud.google.com/)

## Step-by-Step Setup

### 1. Create a Google Cloud Project

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Click **Create Project** or select an existing project
3. Name your project (e.g., "Pact Discord Bot")
4. Click **Create**

### 2. Enable Google Calendar API

1. In your project, go to **APIs & Services** → **Library**
2. Search for "Google Calendar API"
3. Click on it and click **Enable**

### 3. Create OAuth 2.0 Credentials

1. Go to **APIs & Services** → **Credentials**
2. Click **Create Credentials** → **OAuth client ID**
3. If prompted, configure the OAuth consent screen:
   - User Type: **External**
   - App name: "Pact Discord Bot"
   - User support email: Your email
   - Developer contact: Your email
   - Click **Save and Continue** through the scopes and test users
4. Back in Create OAuth client ID:
   - Application type: **Desktop app**
   - Name: "Pact Bot"
   - Click **Create**
5. Click **Download JSON** and save it as `credentials.json` in your project root

### 4. Authorize the Bot

Run the setup script:

```bash
npm run setup:calendar
```

This will:
1. Display an authorization URL
2. Open it in your browser
3. Sign in with your Google account
4. Grant calendar read permissions
5. Copy the authorization code
6. Paste it back into the terminal

A `token.json` file will be created with your access token.

### 5. Configure Calendar in Discord

Once authorized, use Discord commands to link calendars:

```
/calendar add calendar_id:your-calendar@group.calendar.google.com user:@YourDiscordUser label:work
```

#### Finding Your Calendar ID

1. Open [Google Calendar](https://calendar.google.com/)
2. Click the three dots next to your calendar
3. Select **Settings and sharing**
4. Scroll down to **Integrate calendar**
5. Copy the **Calendar ID** (looks like `example@group.calendar.google.com`)

### 6. Test the Integration

1. Create a test event in your Google Calendar
2. Set it to start in a few minutes
3. The bot will:
   - Detect the event
   - Wait 3 minutes after start time
   - Send a reminder if you're not in the voice channel

## Calendar Commands

### `/calendar add`
Link a Google Calendar to a Discord user
```
/calendar add calendar_id:example@group.calendar.google.com user:@User label:personal
```

### `/calendar remove`
Unlink a calendar
```
/calendar remove user:@User label:personal
```

### `/calendar list`
View all configured calendars
```
/calendar list
```

### `/calendar auth`
Get the authorization URL (if you need to re-authorize)
```
/calendar auth
```

## How It Works

1. **Event Detection**: Bot checks calendars every minute
2. **Reminder Scheduling**: When an event is found, a reminder is scheduled for 3-4 minutes after start time
3. **Voice Check**: At reminder time, bot checks if user is in the designated voice channel
4. **Notification**: If user is not in voice channel, bot sends a reminder ping

## Troubleshooting

### "credentials.json not found"
- Make sure you downloaded the OAuth credentials from Google Cloud Console
- Place the file in the project root directory

### "token.json not found"
- Run `npm run setup:calendar` to authorize the bot
- Follow the authorization flow completely

### "Calendar events not detected"
- Verify the Calendar ID is correct
- Make sure events are in the future (today only)
- Check that the bot has been authorized
- Ensure events have specific times (not all-day events)

### "No reminders sent"
- Make sure `/setup` was run to configure the voice channel
- Verify calendar is linked with `/calendar add`
- Check bot permissions in the Discord server

## Privacy & Security

- The bot only requests **read-only** access to calendars
- `credentials.json` and `token.json` are in `.gitignore`
- Never commit these files to version control
- Tokens can be revoked at any time in Google account settings

## Multiple Users

You can link multiple calendars in one server:

```bash
/calendar add calendar_id:user1@gmail.com user:@User1 label:user1_work
/calendar add calendar_id:user2@gmail.com user:@User2 label:user2_personal
```

Each user's calendar will be monitored independently.
