import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  SlashCommandBuilder,
} from 'discord.js';
import {
  addHabit,
  completeHabit,
  findActiveHabit,
  formatMinutesAsHHMM,
  getActiveHabits,
  getTodayCompletion,
  isHabitSystemEnabled,
  parseHHMMToMinutes,
  removeHabit,
  setHabitSystemEnabled,
  updateHabit,
} from '../services/customHabitService';
import { getDateKeyInTimeZone, getUserTimeZone } from '../utils/timezone';

function isImageAttachment(attachment: { contentType?: string | null; name?: string | null; url: string }): boolean {
  if (attachment.contentType?.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|bmp)(\?|$)/i.test(attachment.name ?? attachment.url);
}

export const data = new SlashCommandBuilder()
  .setName('habits')
  .setDescription('Your custom habit tracker with streaks, deadlines, and optional proof')
  .addSubcommand(sub =>
    sub
      .setName('toggle')
      .setDescription('Enable or disable your custom habit tracker')
      .addBooleanOption(opt =>
        opt.setName('enabled').setDescription('Enable or disable custom habit tracking').setRequired(true)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('add')
      .setDescription('Add a habit to track')
      .addStringOption(opt =>
        opt.setName('name').setDescription('Habit name').setRequired(true).setMaxLength(100)
      )
      .addStringOption(opt =>
        opt
          .setName('completion_time')
          .setDescription('Optional deadline in your timezone (HH:MM, e.g. 09:00)')
          .setRequired(false)
      )
      .addStringOption(opt =>
        opt.setName('description').setDescription('Optional description').setRequired(false).setMaxLength(500)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('edit')
      .setDescription('Edit a habit name, description, or deadline')
      .addIntegerOption(opt =>
        opt.setName('id').setDescription('Habit ID (type to search)').setRequired(true).setMinValue(1).setAutocomplete(true)
      )
      .addStringOption(opt => opt.setName('name').setDescription('New habit name').setRequired(false).setMaxLength(100))
      .addStringOption(opt => opt.setName('description').setDescription('New description').setRequired(false).setMaxLength(500))
      .addStringOption(opt =>
        opt
          .setName('completion_time')
          .setDescription('New deadline HH:MM, or "none" to clear it')
          .setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub.setName('list').setDescription("List your habits, streaks, and today's status")
  )
  .addSubcommand(sub =>
    sub
      .setName('complete')
      .setDescription('Mark a habit complete for today')
      .addIntegerOption(opt =>
        opt.setName('id').setDescription('Habit ID (type to search)').setRequired(false).setMinValue(1).setAutocomplete(true)
      )
      .addStringOption(opt =>
        opt.setName('name').setDescription('Habit name (alternative to ID)').setRequired(false).setMaxLength(100)
      )
      .addAttachmentOption(opt =>
        opt.setName('proof').setDescription('Optional proof image (checked by the decision model)').setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('remove')
      .setDescription('Remove a habit by ID or name')
      .addIntegerOption(opt =>
        opt.setName('id').setDescription('Habit ID (type to search)').setRequired(false).setMinValue(1).setAutocomplete(true)
      )
      .addStringOption(opt =>
        opt.setName('name').setDescription('Habit name (alternative to ID)').setRequired(false).setMaxLength(100)
      )
  );

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.respond([]);
      return;
    }
    const focused = interaction.options.getFocused(true);
    if (focused.name !== 'id') {
      await interaction.respond([]);
      return;
    }
    const query = String(focused.value ?? '').trim().toLowerCase();
    const habits = await getActiveHabits(interaction.user.id, interaction.guildId);
    const choices = habits
      .filter(
        habit =>
          !query ||
          String(habit.id) === query ||
          habit.name.toLowerCase().includes(query) ||
          `#${habit.id} ${habit.name}`.toLowerCase().includes(query)
      )
      .slice(0, 25)
      .map(habit => ({ name: `#${habit.id} • ${habit.name}`.slice(0, 100), value: habit.id }));
    await interaction.respond(choices);
  } catch (error) {
    console.error('Error in /habits autocomplete:', error);
    await interaction.respond([]).catch(() => undefined);
  }
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;
    const guildId = interaction.guildId;

    if (sub === 'toggle') {
      const enabled = interaction.options.getBoolean('enabled', true);
      await setHabitSystemEnabled(userId, guildId, enabled);
      await interaction.reply({
        content: `Custom habit tracker is now ${enabled ? 'enabled' : 'disabled'}.`,
        ephemeral: true,
      });
      return;
    }

    if (sub === 'add') {
      if (!(await isHabitSystemEnabled(userId, guildId))) {
        await interaction.reply({
          content: 'Custom habit tracker is disabled. Enable it with `/habits toggle enabled:true`.',
          ephemeral: true,
        });
        return;
      }
      const name = interaction.options.getString('name', true).trim();
      if (!name) {
        await interaction.reply({ content: 'Habit name cannot be empty.', ephemeral: true });
        return;
      }
      if (await findActiveHabit(userId, guildId, { name })) {
        await interaction.reply({ content: `You already have a habit named "${name}".`, ephemeral: true });
        return;
      }
      const description = interaction.options.getString('description')?.trim() || null;
      const timeRaw = interaction.options.getString('completion_time');
      let completionTimeMinutes: number | null = null;
      if (timeRaw) {
        completionTimeMinutes = parseHHMMToMinutes(timeRaw);
        if (completionTimeMinutes === null) {
          await interaction.reply({ content: 'Invalid completion time. Use 24-hour HH:MM, e.g. 09:00.', ephemeral: true });
          return;
        }
      }

      const habitId = await addHabit({ userId, guildId, name, description, completionTimeMinutes });
      const timezone = await getUserTimeZone(userId, guildId);
      const lines = [`Added habit #${habitId}: ${name}`];
      if (completionTimeMinutes !== null) {
        lines.push(
          `Completion time: ${formatMinutesAsHHMM(completionTimeMinutes)} (${timezone}); 5-minute grace time included.`
        );
      } else {
        lines.push('No completion time set — complete it anytime during the day.');
      }
      await interaction.reply({ content: lines.join('\n'), ephemeral: true });
      return;
    }

    if (sub === 'edit') {
      const habitId = interaction.options.getInteger('id', true);
      const habit = await findActiveHabit(userId, guildId, { id: habitId });
      if (!habit) {
        await interaction.reply({ content: `Habit #${habitId} was not found.`, ephemeral: true });
        return;
      }
      const newNameRaw = interaction.options.getString('name');
      const newDescriptionRaw = interaction.options.getString('description');
      const timeRaw = interaction.options.getString('completion_time');
      if (newNameRaw === null && newDescriptionRaw === null && timeRaw === null) {
        await interaction.reply({ content: 'No changes were provided.', ephemeral: true });
        return;
      }
      const newName = newNameRaw?.trim();
      if (newName !== undefined && !newName) {
        await interaction.reply({ content: 'Habit name cannot be empty.', ephemeral: true });
        return;
      }
      if (newName && newName.toLowerCase() !== habit.name.toLowerCase()) {
        const duplicate = await findActiveHabit(userId, guildId, { name: newName });
        if (duplicate) {
          await interaction.reply({ content: `You already have a habit named "${newName}".`, ephemeral: true });
          return;
        }
      }
      let completionTimeMinutes: number | null | undefined;
      if (timeRaw !== null) {
        if (timeRaw.trim().toLowerCase() === 'none') {
          completionTimeMinutes = null;
        } else {
          const parsed = parseHHMMToMinutes(timeRaw);
          if (parsed === null) {
            await interaction.reply({ content: 'Invalid completion time. Use 24-hour HH:MM, e.g. 09:00, or "none".', ephemeral: true });
            return;
          }
          completionTimeMinutes = parsed;
        }
      }
      await updateHabit(habit, {
        name: newName ?? undefined,
        description: newDescriptionRaw !== null ? newDescriptionRaw.trim() || null : undefined,
        completionTimeMinutes,
      });
      await interaction.reply({ content: `Updated habit #${habitId}.`, ephemeral: true });
      return;
    }

    if (sub === 'list') {
      const enabled = await isHabitSystemEnabled(userId, guildId);
      const timezone = await getUserTimeZone(userId, guildId);
      const todayKey = getDateKeyInTimeZone(new Date(), timezone);
      const habits = await getActiveHabits(userId, guildId);

      const embed = new EmbedBuilder()
        .setColor(enabled ? 0x5865f2 : 0x747f8d)
        .setTitle('Custom Habits')
        .setDescription(
          habits.length === 0
            ? `No habits yet. Use \`/habits add\` to create one. (${enabled ? 'enabled' : 'disabled'})`
            : `Tracker: ${enabled ? 'enabled' : 'disabled'} • Timezone: ${timezone}`
        )
        .setTimestamp();

      for (const habit of habits) {
        const completion = await getTodayCompletion(habit.id, todayKey);
        let today = 'not done';
        if (completion) {
          if (completion.on_time === null || completion.on_time === undefined) today = 'completed';
          else today = Number(completion.on_time) === 1 ? 'completed on time' : 'completed late';
        }
        const deadline =
          habit.completion_time_minutes !== null && habit.completion_time_minutes !== undefined
            ? ` • due ${formatMinutesAsHHMM(Number(habit.completion_time_minutes))} (+5m grace)`
            : '';
        const lines = [
          `Streak: ${habit.current_streak} • consecutive misses: ${habit.consecutive_misses}${deadline}`,
          `Today: ${today}`,
        ];
        if (habit.description) lines.unshift(habit.description);
        embed.addFields({ name: `#${habit.id} • ${habit.name}`, value: lines.join('\n').slice(0, 1024) });
      }

      await interaction.reply({ embeds: [embed], ephemeral: true });
      return;
    }

    if (sub === 'complete') {
      const habitId = interaction.options.getInteger('id');
      const name = interaction.options.getString('name');
      if (habitId === null && !name?.trim()) {
        await interaction.reply({ content: 'Provide a habit ID or name.', ephemeral: true });
        return;
      }
      const proof = interaction.options.getAttachment('proof');
      if (proof && !isImageAttachment(proof)) {
        await interaction.reply({ content: 'Proof must be an image file.', ephemeral: true });
        return;
      }
      const habit = await findActiveHabit(userId, guildId, { id: habitId, name });
      if (!habit) {
        await interaction.reply({ content: `Habit not found.`, ephemeral: true });
        return;
      }

      await interaction.deferReply({ ephemeral: true });
      const result = await completeHabit({
        userId,
        guildId,
        habitId: habit.id,
        attachment: proof ?? null,
      });
      await interaction.editReply({ content: result.message });
      return;
    }

    if (sub === 'remove') {
      const habitId = interaction.options.getInteger('id');
      const name = interaction.options.getString('name');
      if (habitId === null && !name?.trim()) {
        await interaction.reply({ content: 'Provide a habit ID or name.', ephemeral: true });
        return;
      }
      const habit = await findActiveHabit(userId, guildId, { id: habitId, name });
      if (!habit) {
        await interaction.reply({ content: 'Habit not found.', ephemeral: true });
        return;
      }
      await removeHabit(userId, guildId, habit.id);
      await interaction.reply({ content: `Removed habit #${habit.id}: ${habit.name}.`, ephemeral: true });
      return;
    }

    await interaction.reply({ content: 'Unknown subcommand.', ephemeral: true });
  } catch (error) {
    console.error('Error in /habits command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply({ content: 'An error occurred while handling habits.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while handling habits.', ephemeral: true }).catch(() => undefined);
    }
  }
}
