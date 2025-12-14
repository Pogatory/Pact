import { SlashCommandBuilder, ChatInputCommandInteraction, AttachmentBuilder } from 'discord.js';
import { getDb } from '../database/db';

export const data = new SlashCommandBuilder()
  .setName('submit')
  .setDescription('Submit a screenshot for your latest completed session')
  .addAttachmentOption(option =>
    option
      .setName('image')
      .setDescription('Screenshot of your completed work')
      .setRequired(true)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply();

    const userId = interaction.user.id;
    const attachment = interaction.options.getAttachment('image', true);

    // Validate it's an image
    if (!attachment.contentType?.startsWith('image/')) {
      await interaction.editReply({
        content: '❌ Please upload an image file (PNG, JPG, GIF, etc.).',
      });
      return;
    }

    // Get the most recent completed session
    const db = getDb();
    const session: any = await new Promise((resolve, reject) => {
      db.get(
        `SELECT * FROM sessions 
         WHERE user_id = ? AND leave_time IS NOT NULL 
         ORDER BY leave_time DESC 
         LIMIT 1`,
        [userId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (!session) {
      await interaction.editReply({
        content: '❌ No completed sessions found!',
      });
      return;
    }

    // Update the session with the image URL
    await new Promise((resolve, reject) => {
      db.run(
        'UPDATE sessions SET completion_image_url = ? WHERE id = ?',
        [attachment.url, session.id],
        (err) => {
          if (err) reject(err);
          else resolve(null);
        }
      );
    });

    // Update the log message if it exists
    if (session.log_message_id) {
      try {
        const config = require('../utils/timeUtils').loadConfig();
        const guildConfig = config.guilds[interaction.guildId!];
        
        if (guildConfig?.logChannelId) {
          const guild = interaction.guild;
          if (guild) {
            const logChannel = guild.channels.cache.get(guildConfig.logChannelId);
            if (logChannel?.isTextBased() && 'messages' in logChannel) {
              const message = await logChannel.messages.fetch(session.log_message_id);
              
              if (message.embeds.length > 0) {
                const embed = message.embeds[0];
                const { EmbedBuilder } = require('discord.js');
                const updatedEmbed = EmbedBuilder.from(embed).setImage(attachment.url);
                
                await message.edit({ embeds: [updatedEmbed] });
              }
            }
          }
        }
      } catch (error) {
        console.error('Error updating log message with image:', error);
      }
    }

    const duration = Math.floor((new Date(session.leave_time).getTime() - new Date(session.join_time).getTime()) / (1000 * 60));
    const hours = Math.floor(duration / 60);
    const minutes = duration % 60;
    const durationText = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;

    await interaction.editReply({
      content: `📸 Screenshot submitted for session #${session.id} (${durationText})!${
        session.completion_image_url && session.completion_image_url !== attachment.url
          ? '\n_Previous image has been replaced._'
          : ''
      }`,
    });

    console.log(`📸 Image submitted for session #${session.id} by ${interaction.user.username}`);
  } catch (error) {
    console.error('Error executing submit command:', error);
    
    if (interaction.deferred) {
      await interaction.editReply({
        content: '❌ An error occurred while submitting your screenshot.',
      });
    } else {
      await interaction.reply({
        content: '❌ An error occurred while submitting your screenshot.',
        ephemeral: true,
      });
    }
  }
}
