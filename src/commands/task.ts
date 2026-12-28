import { CommandInteraction, SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../database/db';
import { dbGet } from '../database/helpers';
import { loadConfig } from '../utils/config';
import { formatTimeInTimeZone, getDayBoundsInTimeZone, getUserTimeZone } from '../utils/timezone';

export const data = new SlashCommandBuilder()
  .setName('task')
  .setDescription('Link your current session to a calendar task');

export async function execute(interaction: CommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }

    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const db = getDb();

    const session = await dbGet<any>(
      db,
      'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL ORDER BY join_time DESC LIMIT 1',
      [userId]
    );

    if (!session) {
      await interaction.reply({
        content: '❌ You don\'t have an active focus session. Join the voice channel first!',
        ephemeral: true,
      });
      return;
    }

    const guildConfig = loadConfig().guilds[guildId];
    if (!guildConfig?.googleCalendar) {
      await interaction.reply({
        content: '❌ No calendars configured. Use `/calendar add` first!',
        ephemeral: true,
      });
      return;
    }

    const userCalendars = Object.entries(guildConfig.googleCalendar)
      .filter(([, cal]: [string, any]) => cal.userId === userId)
      .map(([label, cal]: [string, any]) => ({ ...cal, label }));

    if (userCalendars.length === 0) {
      await interaction.reply({
        content: '❌ You haven\'t linked any calendars. Use `/calendar add` first!',
        ephemeral: true,
      });
      return;
    }

    const timezone = await getUserTimeZone(userId, guildId);
    const { start: today, end: tomorrow } = getDayBoundsInTimeZone(new Date(), timezone);

    const events: any[] = [];
    const { getCalendarClient } = require('../services/googleAuth');
    const calendar = await getCalendarClient();

    for (const userCal of userCalendars) {
      try {
        const response = await calendar.events.list({
          calendarId: userCal.calendarId,
          timeMin: today.toISOString(),
          timeMax: tomorrow.toISOString(),
          singleEvents: true,
          orderBy: 'startTime',
        });

        if (response.data.items) {
          for (const event of response.data.items) {
            // Only timed events (all-day events have no start.dateTime)
            if (!event.start?.dateTime) continue;
            events.push({
              id: event.id,
              summary: event.summary || 'Untitled',
              start: event.start.dateTime,
              calendarLabel: userCal.label,
            });
          }
        }
      } catch (error) {
        console.error(`Error fetching events from ${userCal.label}:`, error);
      }
    }

    if (events.length === 0) {
      await interaction.reply({
        content: '📅 No timed tasks found on your calendar for today!',
        ephemeral: true,
      });
      return;
    }

    const options = events.slice(0, 25).map((event) => {
      const startTime = new Date(event.start);
      const timeStr = formatTimeInTimeZone(startTime, timezone);

      // Value format: "<eventId>|<epochMs>|<name>", capped at Discord's 100 chars.
      // Name is sanitized so "|" cannot corrupt parsing.
      const idPart = String(event.id).slice(0, 36);
      const startMs = startTime.getTime();
      const cleanName = String(event.summary).replace(/\|/g, '/');
      const fixedLen = idPart.length + String(startMs).length + 2;
      const namePart = cleanName.slice(0, Math.max(0, 100 - fixedLen));
      const value = `${idPart}|${startMs}|${namePart}`;

      return {
        label: String(event.summary).slice(0, 100),
        description: `${timeStr} - ${event.calendarLabel}`.slice(0, 100),
        value,
      };
    });

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('select_task')
        .setPlaceholder('Choose a task from your calendar')
        .addOptions(options)
    );

    await interaction.reply({
      content: `📋 **Select Task** (${timezone})\n\nChoose which calendar task you're working on:`,
      components: [row],
      ephemeral: false,
    });
  } catch (error) {
    console.error('Error in /task command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: '❌ An error occurred while fetching your tasks.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({
        content: '❌ An error occurred while fetching your tasks.',
        ephemeral: true,
      });
    }
  }
}
