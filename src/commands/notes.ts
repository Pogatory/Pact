import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { getDb } from '../database/db';
import { dbAll, dbGet, dbRun } from '../database/helpers';
import { getUserTimeZone } from '../utils/timezone';
import { formatNoteDateTime, parseUserDateTime } from '../utils/timeParsing';

const DATE_HELP =
  'Use a date/time like `in 2h`, `tomorrow 09:00`, `2026-01-02 18:30`, `18:30`, or an ISO timestamp. Use `none` to clear.';

function parseDateInput(
  value: string,
  timezone: string
): { ok: true; iso: string | null } | { ok: false } {
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === 'none') return { ok: true, iso: null };
  const parsed = parseUserDateTime(trimmed, timezone);
  if (!parsed) return { ok: false };
  return { ok: true, iso: parsed.toISOString() };
}

export const data = new SlashCommandBuilder()
  .setName('notes')
  .setDescription('Manage your fleeting notes and their reminders')
  .addSubcommand(sub =>
    sub
      .setName('add')
      .setDescription('Add a fleeting note')
      .addStringOption(opt =>
        opt.setName('content').setDescription('The note text').setRequired(true).setMaxLength(1000)
      )
      .addStringOption(opt =>
        opt
          .setName('reminder')
          .setDescription('When to ping you in DMs, e.g. "in 2h", "tomorrow 09:00", "2026-01-02 18:30"')
          .setRequired(false)
      )
      .addStringOption(opt =>
        opt
          .setName('update')
          .setDescription('When to DM you an update check-in with clear/delay options')
          .setRequired(false)
      )
      .addStringOption(opt =>
        opt
          .setName('priority')
          .setDescription('Note priority')
          .setRequired(false)
          .addChoices(
            { name: 'Low', value: 'low' },
            { name: 'Medium', value: 'medium' },
            { name: 'High', value: 'high' }
          )
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('list')
      .setDescription('Show your notes as a visible list')
      .addBooleanOption(opt =>
        opt.setName('include_cleared').setDescription('Also show cleared notes').setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('edit')
      .setDescription('Edit a note and its dates')
      .addIntegerOption(opt =>
        opt.setName('id').setDescription('Note ID from /notes list').setRequired(true).setMinValue(1)
      )
      .addStringOption(opt => opt.setName('content').setDescription('New note text').setRequired(false).setMaxLength(1000))
      .addStringOption(opt => opt.setName('reminder').setDescription('New reminder time, or "none"').setRequired(false))
      .addStringOption(opt => opt.setName('update').setDescription('New update check-in time, or "none"').setRequired(false))
      .addStringOption(opt =>
        opt
          .setName('priority')
          .setDescription('New priority')
          .setRequired(false)
          .addChoices(
            { name: 'Low', value: 'low' },
            { name: 'Medium', value: 'medium' },
            { name: 'High', value: 'high' }
          )
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('complete')
      .setDescription('Mark a note as cleared')
      .addIntegerOption(opt =>
        opt.setName('id').setDescription('Note ID from /notes list').setRequired(true).setMinValue(1)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('delete')
      .setDescription('Delete a note')
      .addIntegerOption(opt =>
        opt.setName('id').setDescription('Note ID from /notes list').setRequired(true).setMinValue(1)
      )
  )
  .addSubcommand(sub =>
    sub.setName('clear-completed').setDescription('Delete all cleared notes')
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const db = getDb();
    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const timezone = await getUserTimeZone(userId, guildId);

    if (sub === 'add') {
      const content = interaction.options.getString('content', true).trim();
      if (!content) {
        await interaction.reply({ content: 'Note content cannot be empty.', ephemeral: true });
        return;
      }
      const reminderRaw = interaction.options.getString('reminder');
      const updateRaw = interaction.options.getString('update');
      const priority = interaction.options.getString('priority') ?? 'medium';

      let reminderIso: string | null = null;
      let updateIso: string | null = null;

      if (reminderRaw) {
        const parsed = parseDateInput(reminderRaw, timezone);
        if (!parsed.ok) {
          await interaction.reply({ content: `Invalid reminder date/time. ${DATE_HELP}`, ephemeral: true });
          return;
        }
        reminderIso = parsed.iso;
      }
      if (updateRaw) {
        const parsed = parseDateInput(updateRaw, timezone);
        if (!parsed.ok) {
          await interaction.reply({ content: `Invalid update date/time. ${DATE_HELP}`, ephemeral: true });
          return;
        }
        updateIso = parsed.iso;
      }

      const nowIso = new Date().toISOString();
      const result = await dbRun(
        db,
        `INSERT INTO fleeting_notes
         (user_id, guild_id, content, priority, status, reminder_at, update_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        [userId, guildId, content, priority, reminderIso, updateIso, nowIso, nowIso]
      );

      const lines = [`Created note #${result.lastID}: ${content}`];
      lines.push(`Priority: ${priority}`);
      if (reminderIso) lines.push(`Reminder: ${formatNoteDateTime(reminderIso, timezone)} (DM ping)`);
      if (updateIso) lines.push(`Update check-in: ${formatNoteDateTime(updateIso, timezone)} (DM with clear/delay buttons)`);
      await interaction.reply({ content: lines.join('\n'), ephemeral: true });
      return;
    }

    if (sub === 'list') {
      const includeCleared = interaction.options.getBoolean('include_cleared') ?? false;
      const rows = await dbAll<any>(
        db,
        `SELECT * FROM fleeting_notes
         WHERE user_id = ? ${includeCleared ? '' : "AND status = 'active'"}
         ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END,
                  CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                  created_at DESC
         LIMIT 20`,
        [userId]
      );

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('Fleeting Notes')
        .setDescription(
          rows.length === 0
            ? 'No notes yet. Use `/notes add` to create one.'
            : `Notes for <@${userId}> (${timezone})`
        )
        .setTimestamp();

      for (const note of rows) {
        const parts: string[] = [note.content];
        if (note.status !== 'active') parts.push(`Status: ${note.status}`);
        if (note.reminder_at) parts.push(`Reminder: ${formatNoteDateTime(note.reminder_at, timezone)}`);
        if (note.update_at) parts.push(`Update check-in: ${formatNoteDateTime(note.update_at, timezone)}`);
        embed.addFields({
          name: `#${note.id} • ${String(note.priority || 'medium').toUpperCase()}`,
          value: parts.join('\n').slice(0, 1024),
          inline: false,
        });
      }

      const count = await dbGet<{ count: number }>(
        db,
        `SELECT COUNT(*) as count FROM fleeting_notes
         WHERE user_id = ? ${includeCleared ? '' : "AND status = 'active'"}`,
        [userId]
      );
      if (count && count.count > rows.length) {
        embed.setFooter({ text: `Showing ${rows.length} of ${count.count} notes` });
      }

      // Public reply so the compiled list is visible in the channel.
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (sub === 'edit') {
      const noteId = interaction.options.getInteger('id', true);
      const note = await dbGet<any>(
        db,
        'SELECT * FROM fleeting_notes WHERE id = ? AND user_id = ?',
        [noteId, userId]
      );
      if (!note) {
        await interaction.reply({ content: `Note #${noteId} was not found.`, ephemeral: true });
        return;
      }

      const newContentRaw = interaction.options.getString('content');
      if (newContentRaw !== null && !newContentRaw.trim()) {
        await interaction.reply({ content: 'Note content cannot be empty.', ephemeral: true });
        return;
      }
      const newContent = newContentRaw !== null ? newContentRaw.trim() : null;
      const reminderRaw = interaction.options.getString('reminder');
      const updateRaw = interaction.options.getString('update');
      const newPriority = interaction.options.getString('priority');

      if (
        newContent === null &&
        reminderRaw === null &&
        updateRaw === null &&
        newPriority === null
      ) {
        await interaction.reply({ content: 'No changes were provided.', ephemeral: true });
        return;
      }

      let reminderIso = note.reminder_at ?? null;
      let updateIso = note.update_at ?? null;
      if (reminderRaw !== null) {
        const parsed = parseDateInput(reminderRaw, timezone);
        if (!parsed.ok) {
          await interaction.reply({ content: `Invalid reminder date/time. ${DATE_HELP}`, ephemeral: true });
          return;
        }
        reminderIso = parsed.iso;
      }
      if (updateRaw !== null) {
        const parsed = parseDateInput(updateRaw, timezone);
        if (!parsed.ok) {
          await interaction.reply({ content: `Invalid update date/time. ${DATE_HELP}`, ephemeral: true });
          return;
        }
        updateIso = parsed.iso;
      }

      await dbRun(
        db,
        `UPDATE fleeting_notes
         SET content = ?, priority = ?, reminder_at = ?, update_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [
          newContent !== null ? newContent : note.content,
          newPriority ?? note.priority,
          reminderIso,
          updateIso,
          new Date().toISOString(),
          noteId,
          userId,
        ]
      );

      await interaction.reply({ content: `Updated note #${noteId}.`, ephemeral: true });
      return;
    }

    if (sub === 'complete') {
      const noteId = interaction.options.getInteger('id', true);
      const result = await dbRun(
        db,
        `UPDATE fleeting_notes
         SET status = 'cleared', reminder_at = NULL, update_at = NULL, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [new Date().toISOString(), noteId, userId]
      );
      await interaction.reply({
        content: result.changes > 0 ? `Cleared note #${noteId}.` : `Note #${noteId} was not found.`,
        ephemeral: true,
      });
      return;
    }

    if (sub === 'delete') {
      const noteId = interaction.options.getInteger('id', true);
      const result = await dbRun(
        db,
        'DELETE FROM fleeting_notes WHERE id = ? AND user_id = ?',
        [noteId, userId]
      );
      await interaction.reply({
        content: result.changes > 0 ? `Deleted note #${noteId}.` : `Note #${noteId} was not found.`,
        ephemeral: true,
      });
      return;
    }

    if (sub === 'clear-completed') {
      const result = await dbRun(
        db,
        "DELETE FROM fleeting_notes WHERE user_id = ? AND status = 'cleared'",
        [userId]
      );
      await interaction.reply({
        content: `Deleted ${result.changes} cleared note(s).`,
        ephemeral: true,
      });
      return;
    }

    await interaction.reply({ content: 'Unknown subcommand.', ephemeral: true });
  } catch (error) {
    console.error('Error in /notes command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'An error occurred while handling notes.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while handling notes.', ephemeral: true });
    }
  }
}
