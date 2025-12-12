import { Events, Interaction } from 'discord.js';
import { handleBreakSelection } from '../services/breakService';
import { completeSession, cancelSessionTimeout } from '../services/sessionService';
import { getDb } from '../database/db';

export const name = Events.InteractionCreate;

export async function execute(interaction: Interaction): Promise<void> {
  if (interaction.isChatInputCommand()) {
    const command = (interaction.client as any).commands.get(interaction.commandName);

    if (!command) {
      console.error(`No command matching ${interaction.commandName} was found.`);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`Error executing ${interaction.commandName}:`, error);
      const errorMessage = {
        content: 'There was an error while executing this command!',
        ephemeral: true,
      };

      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(errorMessage);
      } else {
        await interaction.reply(errorMessage);
      }
    }
  } else if (interaction.isStringSelectMenu()) {
    // Handle break duration selection
    if (interaction.customId === 'break_duration') {
      await handleBreakSelection(interaction);
    }
  } else if (interaction.isButton()) {
    // Handle session completion buttons
    if (interaction.customId.startsWith('session_')) {
      await handleSessionButton(interaction);
    }
  }
}

async function handleSessionButton(interaction: any): Promise<void> {
  try {
    if (!interaction.guildId) return;

    const [, action, sessionIdStr] = interaction.customId.split('_');
    const sessionId = parseInt(sessionIdStr);

    // Get session from database
    const db = getDb();
    const session: any = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM sessions WHERE id = ?', [sessionId], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    if (!session) {
      await interaction.reply({
        content: '❌ Session not found.',
        ephemeral: true,
      });
      return;
    }

    // Verify it's the same user
    if (session.user_id !== interaction.user.id) {
      await interaction.reply({
        content: '❌ This is not your session!',
        ephemeral: true,
      });
      return;
    }

    // Check if already completed
    if (session.leave_time) {
      await interaction.reply({
        content: '❌ This session has already ended.',
        ephemeral: true,
      });
      return;
    }

    // Cancel timeouts
    cancelSessionTimeout(interaction.guildId, interaction.user.id);

    // Handle different actions
    if (action === 'finish') {
      await completeSession(
        interaction.client,
        interaction.guildId,
        interaction.user.id,
        interaction.user.username,
        'finished'
      );
      await interaction.reply({
        content: '✅ Session marked as finished! Great work!',
        ephemeral: false,
      });
    } else if (action === 'stop') {
      await completeSession(
        interaction.client,
        interaction.guildId,
        interaction.user.id,
        interaction.user.username,
        'stopped'
      );
      await interaction.reply({
        content: '⏹️ Session marked as stopped (unfinished).',
        ephemeral: false,
      });
    } else if (action === 'break') {
      // Redirect to /break command
      await interaction.reply({
        content: '☕ Use the `/break` command to start a break and choose duration!',
        ephemeral: true,
      });
    }
  } catch (error) {
    console.error('Error handling session button:', error);
    await interaction.reply({
      content: '❌ An error occurred.',
      ephemeral: true,
    });
  }
}
