import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { getDb } from '../database/db';
import { getUserTimeZone } from '../utils/timezone';

function parseTime(timeStr: string): number | null {
  // Parse formats like "9:00", "09:00", "17:30"
  const match = timeStr.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  
  const hours = parseInt(match[1]);
  const minutes = parseInt(match[2]);
  
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  
  return hours * 60 + minutes;
}

function formatTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
}

export const data = new SlashCommandBuilder()
  .setName('habit-config')
  .setDescription('Configure your daily habit submission times')
  .addStringOption(option =>
    option
      .setName('early_time')
      .setDescription('Deadline for early submission with gacha roll (e.g., 09:00)')
      .setRequired(false)
  )
  .addStringOption(option =>
    option
      .setName('late_time')
      .setDescription('Time after which submissions are marked as late (e.g., 23:00)')
      .setRequired(false)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({
        content: '❌ This command can only be used in a server!',
        ephemeral: true,
      });
      return;
    }

    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const earlyTimeStr = interaction.options.getString('early_time');
    const lateTimeStr = interaction.options.getString('late_time');

    const db = getDb();
    const timezone = await getUserTimeZone(userId, guildId);

    // If no options provided, show current settings
    if (!earlyTimeStr && !lateTimeStr) {
      const settings: any = await new Promise((resolve, reject) => {
        db.get(
          'SELECT * FROM habit_settings WHERE user_id = ? AND guild_id = ?',
          [userId, guildId],
          (err, row) => {
            if (err) reject(err);
            else resolve(row);
          }
        );
      });

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('⚙️ Habit Tracker Settings')
        .setDescription('Your current habit submission configuration:');

      if (settings) {
        embed.addFields(
          {
            name: '🌅 Early Submission Time',
            value: settings.early_time_minutes 
              ? `Before ${formatTime(settings.early_time_minutes)} (Gacha roll enabled)`
              : 'Not set',
            inline: false
          },
          {
            name: '🌙 Late Submission Time',
            value: settings.late_time_minutes
              ? `After ${formatTime(settings.late_time_minutes)} (Marked as late)`
              : 'Not set',
            inline: false
          }
        );
      } else {
        embed.setDescription('No habit settings configured yet.\n\nUse the options to set your early and late submission times.');
      }

      embed.addFields(
        { name: '🌐 Timezone', value: `${timezone} (change with \`/timezone set\`)`, inline: false },
        {
          name: 'ℹ️ How it works',
          value:
            '• Submit **before early time** → Get a gacha roll for tokens!\n' +
            '• Submit **after late time** → Submission marked as late\n' +
            '• Submit **between times** → Regular submission (no gacha)',
          inline: false
        }
      );

      await interaction.reply({ embeds: [embed], ephemeral: true });
      return;
    }

    // Parse and validate times
    let earlyMinutes: number | null = null;
    let lateMinutes: number | null = null;

    if (earlyTimeStr) {
      earlyMinutes = parseTime(earlyTimeStr);
      if (earlyMinutes === null) {
        await interaction.reply({
          content: '❌ Invalid early time format. Use HH:MM format (e.g., 09:00)',
          ephemeral: true,
        });
        return;
      }
    }

    if (lateTimeStr) {
      lateMinutes = parseTime(lateTimeStr);
      if (lateMinutes === null) {
        await interaction.reply({
          content: '❌ Invalid late time format. Use HH:MM format (e.g., 23:00)',
          ephemeral: true,
        });
        return;
      }
    }

    // Validate that early time is before late time if both provided
    if (earlyMinutes !== null && lateMinutes !== null && earlyMinutes >= lateMinutes) {
      await interaction.reply({
        content: '❌ Early time must be before late time!',
        ephemeral: true,
      });
      return;
    }

    // Check if settings exist
    const existingSettings: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM habit_settings WHERE user_id = ? AND guild_id = ?',
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (existingSettings) {
      // Update existing settings
      const updateFields: string[] = [];
      const updateValues: any[] = [];

      if (earlyMinutes !== null) {
        updateFields.push('early_time_minutes = ?');
        updateValues.push(earlyMinutes);
      }

      if (lateMinutes !== null) {
        updateFields.push('late_time_minutes = ?');
        updateValues.push(lateMinutes);
      }

      updateValues.push(userId, guildId);

      await new Promise<void>((resolve, reject) => {
        db.run(
          `UPDATE habit_settings SET ${updateFields.join(', ')} WHERE user_id = ? AND guild_id = ?`,
          updateValues,
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });
    } else {
      // Insert new settings
      await new Promise<void>((resolve, reject) => {
        db.run(
          `INSERT INTO habit_settings (user_id, guild_id, early_time_minutes, late_time_minutes)
           VALUES (?, ?, ?, ?)`,
          [userId, guildId, earlyMinutes, lateMinutes],
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });
    }

    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('✅ Habit Settings Updated')
      .setDescription(`Your habit tracker configuration has been saved (times use your timezone: ${timezone}):`);

    const finalEarly = earlyMinutes ?? existingSettings?.early_time_minutes;
    const finalLate = lateMinutes ?? existingSettings?.late_time_minutes;

    if (finalEarly) {
      embed.addFields({
        name: '🌅 Early Submission Time',
        value: `Before ${formatTime(finalEarly)} → Gacha roll enabled!`,
        inline: false
      });
    }

    if (finalLate) {
      embed.addFields({
        name: '🌙 Late Submission Time',
        value: `After ${formatTime(finalLate)} → Marked as late`,
        inline: false
      });
    }

    await interaction.reply({ embeds: [embed], ephemeral: true });
    console.log(`⚙️ ${interaction.user.username} updated habit settings`);

  } catch (error) {
    console.error('Error executing habit-config command:', error);
    await interaction.reply({
      content: '❌ An error occurred while updating your settings.',
      ephemeral: true,
    });
  }
}
