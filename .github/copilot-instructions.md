# Pact Discord Bot - Project Setup Instructions

## Project Overview
Discord bot for habit contract tracking with voice channel monitoring, Google Calendar integration, and automated reminders.

## Setup Checklist

- [x] Verify that the copilot-instructions.md file in the .github directory is created.
- [x] Clarify Project Requirements
- [x] Scaffold the Project
- [x] Customize the Project
- [x] Install Required Extensions
- [x] Compile the Project
- [ ] Create and Run Task
- [ ] Launch the Project
- [ ] Ensure Documentation is Complete

## Project Requirements
- **Type**: Discord bot with Node.js
- **Language**: JavaScript/TypeScript
- **Key Features**:
  - Google Calendar integration for task scheduling
  - Voice channel join/leave tracking
  - Automated reminders (3-4 min after scheduled time)
  - Break management with Flowmodoro framework
  - Database for logging sessions and statistics
  - User statistics and profile summaries

## Development Guidelines
- Use Discord.js for bot functionality
- Implement slash commands for `/break` and other interactions
- Store session data in database (SQLite/MongoDB)
- Integrate Google Calendar API for schedule reading
- Track voice state changes for monitoring
- Generate user statistics and summaries
