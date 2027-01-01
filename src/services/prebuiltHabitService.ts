import path from 'path';
import { Client, Guild, Message, VoiceChannel } from 'discord.js';
import {
  AudioPlayerStatus,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  joinVoiceChannel,
  type AudioPlayer,
  type VoiceConnection,
} from '@discordjs/voice';
import { getDb } from '../database/db';
import { dbAll, dbGet, dbRun } from '../database/helpers';
import {
  ensurePrebuiltHabit,
  formatMinutesAsHHMM,
  getHabitByKind,
  getTodayCompletion,
  parseHabitConfig,
  recordHabitOutcome,
  updateHabitConfig,
  type HabitRow,
} from './customHabitService';
import { isFeatureEnabled } from '../utils/featureFlags';
import { evaluateEnvironmentPhoto } from './habitDecisionService';
import { sendNotification } from './notificationService';
import { getDateKeyInTimeZone, getMinutesOfDayInTimeZone, getUserTimeZone } from '../utils/timezone';

export const HEART_COHERENCE_KIND = 'heart_coherence';
export const ENVIRONMENT_HABIT_KIND = 'environment_optimization';
export const HEART_COHERENCE_MP3 = path.join(__dirname, '..', '..', 'assets', 'heart-coherence.mp3');
const ENV_PHOTO_WINDOW_MINUTES = 10;
const HEART_REMINDER_WINDOW_MINUTES = 60;

// ---------------------------------------------------------------- heart coherence

export interface HeartCoherenceConfig {
  voiceChannelId?: string;
  playMp3?: boolean;
}

export async function enableHeartCoherenceHabit(
  userId: string,
  guildId: string,
  options: { timeMinutes?: number | null; voiceChannelId?: string | null; playMp3?: boolean } = {}
): Promise<HabitRow> {
  const existing = await getHabitByKind(userId, guildId, HEART_COHERENCE_KIND);
  const existingConfig = existing ? parseHabitConfig(existing) : {};
  const config: HeartCoherenceConfig = {
    voiceChannelId: options.voiceChannelId ?? existingConfig.voiceChannelId,
    playMp3: options.playMp3 ?? existingConfig.playMp3 ?? true,
  };
  const timeMinutes = options.timeMinutes !== undefined
    ? options.timeMinutes
    : existing?.completion_time_minutes ?? null;
  await ensurePrebuiltHabit({
    userId,
    guildId,
    kind: HEART_COHERENCE_KIND,
    name: 'Heart coherence',
    description: 'Join the designated voice channel at the set time for a heart coherence session.',
    completionTimeMinutes: timeMinutes,
    config: config as Record<string, any>,
  });
  return (await getHabitByKind(userId, guildId, HEART_COHERENCE_KIND))!;
}

export async function getHeartCoherenceHabit(userId: string, guildId: string): Promise<HabitRow | undefined> {
  return getHabitByKind(userId, guildId, HEART_COHERENCE_KIND);
}

// -------------------------------------------------------------- environment habit

export type EnvironmentMode = 'every' | 'daily';
export interface EnvironmentConfig {
  mode: EnvironmentMode;
  examples: Array<{ url: string; instructions?: string }>;
}

export async function enableEnvironmentHabit(userId: string, guildId: string): Promise<HabitRow> {
  const existing = await getHabitByKind(userId, guildId, ENVIRONMENT_HABIT_KIND);
  const config: EnvironmentConfig = existing
    ? { ...(parseHabitConfig(existing) as EnvironmentConfig), examples: parseHabitConfig(existing).examples ?? [] }
    : { mode: 'daily', examples: [] };
  if (!config.mode) config.mode = 'daily';
  await ensurePrebuiltHabit({
    userId,
    guildId,
    kind: ENVIRONMENT_HABIT_KIND,
    name: 'Environment optimization',
    description: 'Submit a photo of your optimized workspace before focus sessions.',
    completionTimeMinutes: null,
    config: config as Record<string, any>,
  });
  return (await getHabitByKind(userId, guildId, ENVIRONMENT_HABIT_KIND))!;
}

export async function getEnvironmentHabit(userId: string, guildId: string): Promise<HabitRow | undefined> {
  return getHabitByKind(userId, guildId, ENVIRONMENT_HABIT_KIND);
}

function getEnvConfig(habit: HabitRow): EnvironmentConfig {
  const config = parseHabitConfig(habit) as EnvironmentConfig;
  return {
    mode: config.mode === 'every' ? 'every' : 'daily',
    examples: Array.isArray(config.examples) ? config.examples : [],
  };
}

export async function addEnvironmentExample(
  userId: string,
  guildId: string,
  example: { url: string; instructions?: string }
): Promise<{ habit: HabitRow; count: number } | null> {
  const habit = await getEnvironmentHabit(userId, guildId);
  if (!habit) return null;
  const config = getEnvConfig(habit);
  config.examples.push(example);
  await updateHabitConfig(habit, config as any);
  return { habit, count: config.examples.length };
}

export async function setEnvironmentMode(userId: string, guildId: string, mode: EnvironmentMode): Promise<boolean> {
  const habit = await getEnvironmentHabit(userId, guildId);
  if (!habit) return false;
  const config = getEnvConfig(habit);
  config.mode = mode;
  await updateHabitConfig(habit, config as any);
  return true;
}

export async function clearEnvironmentExamples(userId: string, guildId: string): Promise<boolean> {
  const habit = await getEnvironmentHabit(userId, guildId);
  if (!habit) return false;
  const config = getEnvConfig(habit);
  config.examples = [];
  await updateHabitConfig(habit, config as any);
  return true;
}

// ------------------------------------------------------------------- flag syncing

/**
 * Keep prebuilt habit rows in sync when their feature flag is toggled.
 */
export async function syncPrebuiltHabitFlag(
  userId: string,
  guildId: string,
  flag: string,
  enabled: boolean
): Promise<void> {
  const db = getDb();
  if (flag === 'heartCoherenceEnabled') {
    if (enabled) {
      await enableHeartCoherenceHabit(userId, guildId, {});
    } else {
      await dbRun(
        db,
        "UPDATE habit_definitions SET active = 0, updated_at = datetime('now') WHERE user_id = ? AND guild_id = ? AND kind = ? AND active = 1",
        [userId, guildId, HEART_COHERENCE_KIND]
      );
    }
  } else if (flag === 'environmentHabitEnabled') {
    if (enabled) {
      await enableEnvironmentHabit(userId, guildId);
    } else {
      await dbRun(
        db,
        "UPDATE habit_definitions SET active = 0, updated_at = datetime('now') WHERE user_id = ? AND guild_id = ? AND kind = ? AND active = 1",
        [userId, guildId, ENVIRONMENT_HABIT_KIND]
      );
    }
  }
}

// ------------------------------------------------------------- environment runtime

interface PendingEnvPhoto {
  habitId: number;
  guildId: string;
  dateKey: string;
  timer?: NodeJS.Timeout;
}

const pendingEnvPhotos = new Map<string, PendingEnvPhoto>();

function envRequiredForSession(config: EnvironmentConfig): boolean {
  return config.examples.length > 0;
}

/**
 * Called when a focus session starts. If the environment habit is enabled and a
 * photo is due, ask the user for one and fail the habit if none arrives in time.
 * shortcut: 10-minute window per session; upgrade to a configurable deadline if needed.
 */
export async function requireEnvPhotoOnSessionStart(
  client: Client,
  guildId: string,
  userId: string
): Promise<void> {
  try {
    if (!(await isFeatureEnabled(userId, 'environmentHabitEnabled'))) return;
    const habit = await getEnvironmentHabit(userId, guildId);
    if (!habit) return;
    if (pendingEnvPhotos.has(userId)) return;

    const config = getEnvConfig(habit);
    if (config.examples.length === 0) return;

    const timezone = await getUserTimeZone(userId, guildId);
    const now = new Date();
    const todayKey = getDateKeyInTimeZone(now, timezone);

    if (config.mode === 'daily') {
      const completion = await getTodayCompletion(habit.id, todayKey);
      if (completion) return;
    } else if (!envRequiredForSession(config)) {
      return;
    }

    const pending: PendingEnvPhoto = { habitId: habit.id, guildId, dateKey: todayKey };
    pending.timer = setTimeout(() => {
      void failPendingEnvPhoto(userId, 'No environment photo was submitted in time, so the environment optimization habit failed.');
    }, ENV_PHOTO_WINDOW_MINUTES * 60 * 1000);
    if (typeof pending.timer.unref === 'function') pending.timer.unref();
    pendingEnvPhotos.set(userId, pending);

    await sendNotification(
      client,
      guildId,
      userId,
      'session',
      `📷 Before this session, submit a photo of your optimized working environment (within ${ENV_PHOTO_WINDOW_MINUTES} minutes) or the environment optimization habit fails today.`
    );
  } catch (error) {
    console.error('Error requiring environment photo:', error);
  }
}

async function failPendingEnvPhoto(userId: string, message?: string): Promise<void> {
  const pending = pendingEnvPhotos.get(userId);
  if (!pending) return;
  pendingEnvPhotos.delete(userId);
  if (pending.timer) clearTimeout(pending.timer);

  const habit = await dbGet<HabitRow>(getDb(), 'SELECT * FROM habit_definitions WHERE id = ?', [pending.habitId]);
  if (!habit) return;
  await recordHabitOutcome({ habit, dateKey: pending.dateKey, onTime: false });
  console.log(`❌ Environment habit failed for ${userId} (${message ?? 'missed photo'})`);
}

export function clearPendingEnvPhoto(userId: string): void {
  const pending = pendingEnvPhotos.get(userId);
  if (!pending) return;
  if (pending.timer) clearTimeout(pending.timer);
  pendingEnvPhotos.delete(userId);
}

export function hasPendingEnvPhoto(userId: string): boolean {
  return pendingEnvPhotos.has(userId);
}

/**
 * When a pending environment photo request exists, treat the next message with
 * an image attachment as the submission and judge it.
 */
export async function handleEnvPhotoMessage(message: Message): Promise<boolean> {
  const pending = pendingEnvPhotos.get(message.author.id);
  if (!pending) return false;

  const attachment = message.attachments.find(att => (att.contentType ?? '').startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(att.name ?? att.url));
  if (!attachment) return false;

  pendingEnvPhotos.delete(message.author.id);
  if (pending.timer) clearTimeout(pending.timer);

  const habit = await dbGet<HabitRow>(getDb(), 'SELECT * FROM habit_definitions WHERE id = ?', [pending.habitId]);
  if (!habit) return true;

  const config = getEnvConfig(habit);
  const result = await evaluateEnvironmentPhoto({ examples: config.examples, submittedAttachment: attachment });

  let reply: string;
  if (result.imageError) {
    await recordHabitOutcome({ habit, dateKey: pending.dateKey, onTime: false });
    reply = '❌ Could not read that photo, so the environment optimization habit failed for today.';
  } else if (result.optimized === true) {
    await recordHabitOutcome({ habit, dateKey: pending.dateKey, onTime: true });
    reply = '✅ Environment verified — habit completed for today.';
  } else if (result.optimized === false) {
    await recordHabitOutcome({ habit, dateKey: pending.dateKey, onTime: false });
    reply = '❌ The decision AI judged your environment as not optimized — habit failed for today.';
  } else {
    reply = '⚠️ Could not run the environment check right now (decision AI unavailable). No result recorded.';
  }

  if (message.channel.isSendable()) {
    await message.reply({ content: reply, allowedMentions: { parse: [] } }).catch(() => undefined);
  }
  return true;
}

// ------------------------------------------------------------- heart coherence runtime

interface ActivePlayback {
  connection: VoiceConnection;
  player: AudioPlayer;
  habitId: number;
  dateKey: string;
  guildId: string;
  userId: string;
  finished: boolean;
}

const activePlaybacks = new Map<string, ActivePlayback>(); // userId -> playback
const heartReminded = new Set<string>(); // `${habitId}:${dateKey}`

async function completeHeartHabit(habitId: number, onTime: boolean | null): Promise<void> {
  const habit = await dbGet<HabitRow>(getDb(), 'SELECT * FROM habit_definitions WHERE id = ?', [habitId]);
  if (!habit) return;
  const timezone = await getUserTimeZone(habit.user_id, habit.guild_id);
  const dateKey = getDateKeyInTimeZone(new Date(), timezone);
  await recordHabitOutcome({ habit, dateKey, onTime });
}

function stopPlayback(userId: string, markDone: boolean): void {
  const playback = activePlaybacks.get(userId);
  if (!playback) return;
  activePlaybacks.delete(userId);
  try {
    playback.player.stop();
    playback.connection.destroy();
  } catch (error) {
    console.error('Error stopping heart coherence playback:', error);
  }
  if (markDone && !playback.finished) {
    playback.finished = true;
    void completeHeartHabit(playback.habitId, null);
  }
}

/**
 * Called from voiceStateUpdate when a user joins a voice channel.
 * Returns true when the join was handled by the heart coherence habit.
 */
export async function handleVoiceJoinForHeartCoherence(
  client: Client,
  guildId: string,
  userId: string,
  channelId: string
): Promise<boolean> {
  try {
    if (!(await isFeatureEnabled(userId, 'heartCoherenceEnabled'))) return false;
    const habit = await getHeartCoherenceHabit(userId, guildId);
    if (!habit) return false;
    const config = parseHabitConfig(habit) as HeartCoherenceConfig;
    if (!config.voiceChannelId || config.voiceChannelId !== channelId) return false;

    const timezone = await getUserTimeZone(userId, guildId);
    const now = new Date();
    const todayKey = getDateKeyInTimeZone(now, timezone);
    if (await getTodayCompletion(habit.id, todayKey)) return true;

    const joinMinutes = habit.completion_time_minutes;
    const nowMinutes = getMinutesOfDayInTimeZone(now, timezone);
    if (joinMinutes !== null && joinMinutes !== undefined && nowMinutes < Number(joinMinutes) - 1) {
      return true; // too early for today's session
    }

    if (config.playMp3 === false) {
      const onTime = joinMinutes === null || joinMinutes === undefined || nowMinutes <= Number(joinMinutes) + 5;
      await recordHabitOutcome({ habit, dateKey: todayKey, onTime });
      return true;
    }

    const guild = client.guilds.cache.get(guildId);
    const channel = guild?.channels.cache.get(channelId) as VoiceChannel | undefined;
    if (!guild || !channel) return false;

    const onTime = joinMinutes === null || joinMinutes === undefined || nowMinutes <= Number(joinMinutes) + 5;
    await playHeartCoherence(guild, channel, habit, todayKey, onTime);
    return true;
  } catch (error) {
    console.error('Error handling heart coherence voice join:', error);
    return false;
  }
}

async function playHeartCoherence(
  guild: Guild,
  channel: VoiceChannel,
  habit: HabitRow,
  dateKey: string,
  onTime: boolean
): Promise<void> {
  const userId = habit.user_id;
  stopPlayback(userId, false);

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
  });
  const player = createAudioPlayer();
  let resource;
  try {
    resource = createAudioResource(HEART_COHERENCE_MP3);
  } catch (error) {
    console.error('Could not load heart coherence mp3:', error);
    connection.destroy();
    // Don't fail the habit just because the mp3 file is missing.
    await recordHabitOutcome({ habit, dateKey, onTime });
    return;
  }

  const playback: ActivePlayback = {
    connection,
    player,
    habitId: habit.id,
    dateKey,
    guildId: guild.id,
    userId,
    finished: false,
  };
  activePlaybacks.set(userId, playback);

  connection.subscribe(player);
  player.play(resource);

  player.on(AudioPlayerStatus.Idle, () => {
    if (playback.finished) return;
    playback.finished = true;
    activePlaybacks.delete(userId);
    connection.destroy();
    void recordHabitOutcome({ habit, dateKey, onTime });
  });
  player.on('error', error => {
    console.error('Heart coherence playback error:', error);
    if (playback.finished) return;
    playback.finished = true;
    activePlaybacks.delete(userId);
    connection.destroy();
    void recordHabitOutcome({ habit, dateKey, onTime });
  });
  connection.on(VoiceConnectionStatus.Disconnected, () => {
    if (playback.finished) return;
    playback.finished = true;
    activePlaybacks.delete(userId);
    void recordHabitOutcome({ habit, dateKey, onTime });
  });
  await sendNotification(
    guild.client,
    guild.id,
    userId,
    'session',
    '🎵 Heart coherence started in your voice channel. Leaving the channel or letting the mp3 finish marks the habit done.'
  ).catch(() => undefined);
}

/**
 * Called from voiceStateUpdate when a user leaves a voice channel.
 */
export function handleVoiceLeaveForHeartCoherence(userId: string, channelId: string | null): void {
  const playback = activePlaybacks.get(userId);
  if (!playback) return;
  if (channelId === playback.connection.joinConfig.channelId) {
    stopPlayback(userId, true);
  }
}

// ---------------------------------------------------------------------- scheduler

export function startPrebuiltHabitScheduler(client: Client): void {
  const runCheck = () => {
    checkHeartCoherenceReminders(client).catch(error => {
      console.error('Error in prebuilt habit scheduler:', error);
    });
  };
  const initial = setTimeout(runCheck, 10_000);
  if (typeof initial.unref === 'function') initial.unref();
  const interval = setInterval(runCheck, 60 * 1000);
  if (typeof interval.unref === 'function') interval.unref();
  console.log('✅ Prebuilt habit scheduler started');
}

async function checkHeartCoherenceReminders(client: Client): Promise<void> {
  const habits = await dbAll<HabitRow>(
    getDb(),
    `SELECT hd.* FROM habit_definitions hd
     JOIN user_feature_flags ff
       ON ff.user_id = hd.user_id AND ff.feature = 'heartCoherenceEnabled' AND ff.enabled = 1
     WHERE hd.active = 1 AND hd.kind = ?`,
    [HEART_COHERENCE_KIND]
  );

  for (const habit of habits) {
    try {
      const config = parseHabitConfig(habit) as HeartCoherenceConfig;
      const joinMinutes = habit.completion_time_minutes;
      if (!config.voiceChannelId || joinMinutes === null || joinMinutes === undefined) continue;

      const timezone = await getUserTimeZone(habit.user_id, habit.guild_id);
      const now = new Date();
      const nowMinutes = getMinutesOfDayInTimeZone(now, timezone);
      if (nowMinutes < Number(joinMinutes)) continue;
      if (nowMinutes > Number(joinMinutes) + HEART_REMINDER_WINDOW_MINUTES) continue;

      const dateKey = getDateKeyInTimeZone(now, timezone);
      const key = `${habit.id}:${dateKey}`;
      if (heartReminded.has(key)) continue;
      if (heartReminded.size > 500) heartReminded.clear();
      if (await getTodayCompletion(habit.id, dateKey)) continue;
      if (activePlaybacks.has(habit.user_id)) continue;

      const guild = client.guilds.cache.get(habit.guild_id);
      const member =
        guild?.members.cache.get(habit.user_id) ??
        (await guild?.members.fetch(habit.user_id).catch(() => null));
      if (member?.voice.channelId === config.voiceChannelId) continue;

      heartReminded.add(key);
      await sendNotification(
        client,
        habit.guild_id,
        habit.user_id,
        'session',
        `🫀 Time for heart coherence! Join <#${config.voiceChannelId}> to start the session.`
      );
    } catch (error) {
      console.error(`Error checking heart coherence habit ${habit.id}:`, error);
    }
  }
}

export function describeHeartCoherence(habit: HabitRow): string {
  const config = parseHabitConfig(habit) as HeartCoherenceConfig;
  const time = habit.completion_time_minutes !== null && habit.completion_time_minutes !== undefined
    ? formatMinutesAsHHMM(Number(habit.completion_time_minutes))
    : 'not set';
  return `Join time: ${time} • Channel: ${config.voiceChannelId ? `<#${config.voiceChannelId}>` : 'not set'} • MP3: ${config.playMp3 === false ? 'off' : 'on'}`;
}
