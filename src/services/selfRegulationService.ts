import { Client } from 'discord.js';
import { getDb } from '../database/db';
import { dbAll, dbGet, dbRun } from '../database/helpers';
import { isFeatureEnabled } from '../utils/featureFlags';
import {
  addDaysToDateKey,
  getDateKeyInTimeZone,
  getMinutesOfDayInTimeZone,
  getTimeZoneParts,
  normalizeHHMM,
  resolveTimeZone,
} from '../utils/timezone';
import { sendDirectMessage } from './accountabilityService';

export interface WeeklyPlan {
  weekStart: string;
  stop: string[];
  start: string[];
  continue: string[];
}

let selfRegulationRunning = false;

export function parsePlanItems(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\n,;]+/)
        .map(item => item.trim())
        .filter(Boolean)
    )
  );
}

export function getWeekStartKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun..6 Sat
  return addDaysToDateKey(dateKey, -((weekday + 6) % 7)); // Monday
}

function parseStoredItems(value: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string' && item.trim()) : [];
  } catch {
    return [];
  }
}

export function isPlanComplete(plan: WeeklyPlan | null): boolean {
  return Boolean(plan && plan.stop.length > 0 && plan.start.length > 0 && plan.continue.length > 0);
}

export async function getWeeklyPlan(
  userId: string,
  guildId: string,
  weekStart: string
): Promise<WeeklyPlan | null> {
  const row = await dbGet<any>(
    getDb(),
    'SELECT * FROM weekly_self_regulation WHERE user_id = ? AND guild_id = ? AND week_start = ?',
    [userId, guildId, weekStart]
  );
  if (!row) return null;
  return {
    weekStart,
    stop: parseStoredItems(row.stop_items),
    start: parseStoredItems(row.start_items),
    continue: parseStoredItems(row.continue_items),
  };
}

export async function saveWeeklyPlan(
  userId: string,
  guildId: string,
  weekStart: string,
  stop: string[],
  start: string[],
  continueItems: string[]
): Promise<void> {
  if (stop.length === 0 || start.length === 0 || continueItems.length === 0) {
    throw new Error('STOP, START, and CONTINUE each need at least one element.');
  }
  await dbRun(
    getDb(),
    `INSERT INTO weekly_self_regulation
       (user_id, guild_id, week_start, stop_items, start_items, continue_items, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id, guild_id, week_start) DO UPDATE SET
       stop_items = excluded.stop_items,
       start_items = excluded.start_items,
       continue_items = excluded.continue_items,
       updated_at = datetime('now')`,
    [
      userId,
      guildId,
      weekStart,
      JSON.stringify(stop),
      JSON.stringify(start),
      JSON.stringify(continueItems),
    ]
  );
}

export function buildSelfRegulationFeedback(
  plan: WeeklyPlan | null,
  trend: 'improved' | 'unchanged' | 'declined'
): string {
  if (!isPlanComplete(plan)) {
    return 'You have not set a STOP / START / CONTINUE plan for this week yet. Use `/weekly plan` so future reviews can check in on your self-regulation.';
  }
  const planLines =
    `STOP: ${plan!.stop.join('; ')}\n` +
    `START: ${plan!.start.join('; ')}\n` +
    `CONTINUE: ${plan!.continue.join('; ')}`;
  if (trend === 'declined') {
    return (
      `Your plan for this week:\n${planLines}\n\n` +
      'Productivity went down this week. Did you manage to avoid your STOP items? Did you follow through on your START items? Which one was hardest to keep up?'
    );
  }
  if (trend === 'unchanged') {
    return (
      `Your plan for this week:\n${planLines}\n\n` +
      'Productivity stayed steady. Which STOP / START / CONTINUE items helped you stay consistent, and what could you adjust next week?'
    );
  }
  return (
    `Your plan for this week:\n${planLines}\n\n` +
    'Nice improvement. Which of your STOP / START / CONTINUE items do you think contributed the most?'
  );
}

async function sendPing(client: Client, settings: any, userId: string, guildId: string, content: string): Promise<void> {
  const channelId = settings.personal_channel_id || settings.daily_summary_channel_id;
  if (channelId) {
    const guild = client.guilds.cache.get(guildId);
    const channel = guild?.channels.cache.get(channelId) as any;
    if (channel?.isTextBased?.() && typeof channel.send === 'function') {
      await channel.send({ content }).catch(() => undefined);
      return;
    }
  }
  await sendDirectMessage(client, userId, content);
}

export function startSelfRegulationScheduler(client: Client): void {
  const runCheck = () => {
    checkSelfRegulationPrompts(client).catch(error => {
      console.error('Error in self-regulation scheduler:', error);
    });
  };
  setTimeout(runCheck, 10_000);
  setInterval(runCheck, 60 * 1000);
  console.log('📝 Self-regulation scheduler started');
}

async function checkSelfRegulationPrompts(client: Client): Promise<void> {
  if (selfRegulationRunning) return;
  selfRegulationRunning = true;

  try {
    const db = getDb();
    const now = new Date();
    const users = await dbAll<any>(db, 'SELECT * FROM user_settings');

    for (const settings of users) {
      try {
        const userId = settings.user_id as string;
        const guildId = settings.guild_id as string;
        if (!userId || !guildId) continue;
        if (!isFeatureEnabled(guildId, 'selfRegulationEnabled')) continue;

        const timezone = resolveTimeZone(settings.timezone);
        const dateKey = getDateKeyInTimeZone(now, timezone);
        const checkTime = normalizeHHMM(settings.daily_summary_time) ?? '09:00';
        const [h, m] = checkTime.split(':').map(Number);
        if (getMinutesOfDayInTimeZone(now, timezone) < h * 60 + m) continue;

        const weekStart = getWeekStartKey(dateKey);
        const plan = await getWeeklyPlan(userId, guildId, weekStart);
        if (isPlanComplete(plan)) continue;

        const weekday = getTimeZoneParts(now, timezone).weekday;
        const prompt = await dbGet<any>(
          db,
          'SELECT * FROM self_regulation_prompts WHERE user_id = ? AND guild_id = ? AND week_start = ?',
          [userId, guildId, weekStart]
        );

        if (weekday === 1) {
          // Monday: ask for the week's plan once.
          if (!prompt) {
            await sendPing(
              client,
              settings,
              userId,
              guildId,
              `<@${userId}> New week, new plan: set your STOP / START / CONTINUE items with \`/weekly plan\`. Each section needs at least one element.`
            );
            await dbRun(
              db,
              `INSERT OR IGNORE INTO self_regulation_prompts
                 (user_id, guild_id, week_start, prompted_at, pinged)
               VALUES (?, ?, ?, ?, 0)`,
              [userId, guildId, weekStart, dateKey]
            );
          }
        } else if (prompt && !Number(prompt.pinged) && dateKey > String(prompt.prompted_at)) {
          // Next day after the prompt: ping if the plan is still missing.
          await sendPing(
            client,
            settings,
            userId,
            guildId,
            `⏰ <@${userId}> You still haven't set your STOP / START / CONTINUE plan for this week. Use \`/weekly plan\` with at least one element in each section.`
          );
          await dbRun(
            db,
            'UPDATE self_regulation_prompts SET pinged = 1 WHERE user_id = ? AND guild_id = ? AND week_start = ?',
            [userId, guildId, weekStart]
          );
        }
      } catch (error) {
        console.error(`Error checking self-regulation for ${settings.user_id}:`, error);
      }
    }
  } catch (error) {
    console.error('Error in self-regulation scheduler:', error);
  } finally {
    selfRegulationRunning = false;
  }
}
