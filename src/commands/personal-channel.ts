import { SlashCommandBuilder, ChatInputCommandInteraction, ChannelType } from 'discord.js';
import { getDb } from '../database/db';

export const data = new SlashCommandBuilder()
  .setName('personal-channel')
  .setDescription('Configure your personal channel for reminders and notifications')
  .addChannelOption(option =>
    option
      .setName('channel')
      .setDescription('The channel where you want to receive personal reminders')
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(true)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ ephemeral: true });

    const userId = interaction.user.id;
    const guildId = interaction.guildId!;
    const channel = interaction.options.getChannel('channel', true);

    const db = getDb();

    // Check if user settings exist
    const existingSettings: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM user_settings WHERE user_id = ? AND guild_id = ?',
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (existingSettings) {
      // Update existing settings
      await new Promise<void>((resolve, reject) => {
        db.run(
          'UPDATE user_settings SET personal_channel_id = ?, updated_at = ? WHERE user_id = ? AND guild_id = ?',
          [channel.id, new Date().toISOString(), userId, guildId],
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });
    } else {
      // Create new settings
      await new Promise<void>((resolve, reject) => {
        db.run(
          'INSERT INTO user_settings (user_id, guild_id, personal_channel_id) VALUES (?, ?, ?)',
          [userId, guildId, channel.id],
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });
    }

    await interaction.editReply({
      content: `✅ Your personal channel has been set to <#${channel.id}>.\n\nYou will receive reminders and notifications there.`,
    });

    console.log(`📱 User ${userId} set personal channel to ${channel.id}`);
  } catch (error) {
    console.error('Error executing personal-channel command:', error);
    
    if (interaction.deferred) {
      await interaction.editReply({
        content: '❌ An error occurred while setting your personal channel.',
      });
    } else {
      await interaction.reply({
        content: '❌ An error occurred while setting your personal channel.',
        ephemeral: true,
      });
    }
  }
}
