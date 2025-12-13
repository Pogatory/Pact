import { CommandInteraction, SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../database/db';
import { loadConfig } from '../utils/timeUtils';
import { google } from 'googleapis';
import fs from 'fs';
import path from 'path';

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
    const db = getDb();

    // Check for active session
    const session: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL ORDER BY join_time DESC LIMIT 1',
        [userId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (!session) {
      await interaction.reply({
        content: '❌ You don\'t have an active focus session. Join the voice channel first!',
        ephemeral: true,
      });
      return;
    }

    // Load config to get user's calendars
    const config = loadConfig();
    const guildConfig = config.guilds[interaction.guildId];

    if (!guildConfig?.googleCalendar) {
      await interaction.reply({
        content: '❌ No calendars configured. Use `/calendar add` first!',
        ephemeral: true,
      });
      return;
    }

    const userCalendars = Object.entries(guildConfig.googleCalendar)
      .filter(([label, cal]: [string, any]) => cal.userId === userId)
      .map(([label, cal]: [string, any]) => ({ ...cal, label }));

    if (userCalendars.length === 0) {
      await interaction.reply({
        content: '❌ You haven\'t linked any calendars. Use `/calendar add` first!',
        ephemeral: true,
      });
      return;
    }

    // Fetch today's events from user's calendars
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const events: any[] = [];

    for (const userCal of userCalendars) {
      try {
        const { getCalendarClient } = require('../services/googleAuth');
        const calendar = await getCalendarClient();

        const response = await calendar.events.list({
          calendarId: userCal.calendarId,
          timeMin: today.toISOString(),
          timeMax: tomorrow.toISOString(),
          singleEvents: true,
          orderBy: 'startTime',
        });

        if (response.data.items) {
          response.data.items.forEach((event: any) => {
            events.push({
              id: event.id,
              summary: event.summary || 'Untitled',
              start: event.start?.dateTime || event.start?.date,
              calendarLabel: userCal.label,
            });
          });
        }
      } catch (error) {
        console.error(`Error fetching events from ${userCal.label}:`, error);
      }
    }

    if (events.length === 0) {
      await interaction.reply({
        content: '📅 No tasks found on your calendar for today!',
        ephemeral: true,
      });
      return;
    }

    // Create select menu with tasks
    const options = events.slice(0, 25).map((event) => {
      const startTime = new Date(event.start);
      const timeStr = startTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
      
      // Truncate long task IDs and names to fit within Discord limits
      const taskId = event.id.substring(0, 30);
      const taskName = event.summary.substring(0, 40);
      const value = `${taskId}|${taskName}|${event.start}`.substring(0, 100);
      
      return {
        label: event.summary.substring(0, 100),
        description: `${timeStr} - ${event.calendarLabel}`.substring(0, 100),
        value: value,
      };
    });

    const row = new ActionRowBuilder<StringSelectMenuBuilder>()
      .addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('select_task')
          .setPlaceholder('Choose a task from your calendar')
          .addOptions(options)
      );

    await interaction.reply({
      content: '📋 **Select Task**\n\nChoose which calendar task you\'re working on:',
      components: [row],
      ephemeral: false,
    });
  } catch (error) {
    console.error('Error in /task command:', error);
    await interaction.reply({
      content: '❌ An error occurred while fetching your tasks.',
      ephemeral: true,
    });
  }
}
