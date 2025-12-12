import { StringSelectMenuInteraction, EmbedBuilder } from 'discord.js';
import { logBreakStart, logSessionEnd } from '../database/queries';

export async function handleBreakSelection(interaction: StringSelectMenuInteraction): Promise<void> {
  try {
    const [breakType, focusDurationStr, breakDurationStr] = interaction.values[0].split('_');
    const focusDuration = parseInt(focusDurationStr);
    let breakDuration: number;

    if (breakType === 'custom') {
      await interaction.reply({
        content: '⏱️ Custom break duration feature coming soon! For now, please select a preset option.',
        ephemeral: true,
      });
      return;
    }

    breakDuration = parseInt(breakDurationStr);
    const userId = interaction.user.id;
    const userName = interaction.user.username;

    // Log the break start
    await logBreakStart(userId, userName, focusDuration, breakDuration, breakType);

    // End the current session
    await logSessionEnd(userId);

    const breakEndTime = new Date();
    breakEndTime.setMinutes(breakEndTime.getMinutes() + breakDuration);

    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('✅ Break Started')
      .setDescription(`Enjoy your ${breakType} break!`)
      .addFields(
        { name: '⏱️ Focus Duration', value: `${focusDuration} minutes`, inline: true },
        { name: '☕ Break Duration', value: `${breakDuration} minutes`, inline: true },
        { name: '⏰ Return By', value: `<t:${Math.floor(breakEndTime.getTime() / 1000)}:t>`, inline: true }
      )
      .setFooter({ text: 'Return to the voice channel before time runs out!' })
      .setTimestamp();

    await interaction.update({
      embeds: [embed],
      components: [],
    });

    // Schedule reminder (implementation would go here)
    scheduleBreakReminder(interaction, userId, breakDuration);
  } catch (error) {
    console.error('Error handling break selection:', error);
    await interaction.reply({
      content: '❌ An error occurred while starting your break.',
      ephemeral: true,
    });
  }
}

function scheduleBreakReminder(
  interaction: StringSelectMenuInteraction,
  userId: string,
  breakDuration: number
): void {
  // Add 4 minutes grace period
  const reminderTime = (breakDuration + 4) * 60 * 1000;

  setTimeout(async () => {
    try {
      if (!interaction.guildId) return;

      // Load config
      const configPath = require('path').join(__dirname, '..', '..', 'config.json');
      let config;
      try {
        config = JSON.parse(require('fs').readFileSync(configPath, 'utf-8'));
      } catch (error) {
        console.error('Error loading config:', error);
        return;
      }

      const guildConfig = config.guilds[interaction.guildId];
      if (!guildConfig || !guildConfig.voiceChannelId) return;

      // Check if user is back in voice channel
      const member = interaction.guild?.members.cache.get(userId);
      const voiceChannel = member?.voice.channel;

      if (!voiceChannel || voiceChannel.id !== guildConfig.voiceChannelId) {
        // User is not back, send reminder
        const channel = interaction.channel;
        if (channel && channel.isTextBased() && 'send' in channel) {
          await channel.send(`⚠️ <@${userId}> Your break time is up! Please return to the focus channel.`);
        }
      }
    } catch (error) {
      console.error('Error sending break reminder:', error);
    }
  }, reminderTime);
}
