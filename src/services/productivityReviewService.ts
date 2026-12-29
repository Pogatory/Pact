import { AttachmentBuilder, Client, EmbedBuilder } from 'discord.js';
import { getDb } from '../database/db';
import { dbAll, dbRun } from '../database/helpers';
import { getAiConfig } from '../utils/config';
import {
  addDaysToDateKey,
  getDateKeyInTimeZone,
  getMinutesOfDayInTimeZone,
  normalizeHHMM,
  resolveTimeZone,
} from '../utils/timezone';
import { getUserStatsData } from './statsService';
import { renderDailyActivityChart } from './chartService';
import { askDecisions, getChoiceAnswer, getNoulBoolean } from './decisionService';
import { sendDirectMessage } from './accountabilityService';

let reviewRunning = false;
let cachedClient: Client | null = null;

function daysBetweenDateKeys(olderKey: string, newerKey: string): number {
  const [oy, om, od] = olderKey.split('-').map(Number);
  const [ny, nm, nd] = newerKey.split('-').map(Number);
  const older = Date.UTC(oy, om - 1, od);
  const newer = Date.UTC(ny, nm - 1, nd);
  return Math.round((newer - older) / (24 * 60 * 60 * 1000));
}

export function startProductivityReviewScheduler(client: Client): void {
  cachedClient = client;
  const runCheck = () => {
    checkAndSendProductivityReviews(client).catch(error => {
      console.error('Error in productivity review scheduler:', error);
    });
  };
  setTimeout(runCheck, 8_000);
  setInterval(runCheck, 60 * 1000);
  console.log('📈 Productivity review scheduler started');
}

async function checkAndSendProductivityReviews(client: Client): Promise<void> {
  if (reviewRunning) return;
  reviewRunning = true;

  try {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) return;
    const aiConfig = getAiConfig();
    const db = getDb();
    const now = new Date();
    const users = await dbAll<any>(db, 'SELECT * FROM user_settings');

    for (const settings of users) {
      try {
        const timezone = resolveTimeZone(settings.timezone);
        const todayKey = getDateKeyInTimeZone(now, timezone);
        const currentMinutes = getMinutesOfDayInTimeZone(now, timezone);
        const reviewTime = normalizeHHMM(settings.daily_summary_time) ?? '20:00';
        const [rh, rm] = reviewTime.split(':').map(Number);
        if (currentMinutes < rh * 60 + rm) continue;

        const lastReview = settings.last_productivity_review_date as string | undefined;
        if (lastReview && daysBetweenDateKeys(lastReview, todayKey) < 7) continue;

        const stats = await getUserStatsData(settings.user_id, settings.guild_id);
        if (stats.sessionCount === 0) continue;

        const last7 = stats.dailySeries.slice(-7);
        const prev7 = stats.dailySeries.slice(0, 7);
        const sum = (key: 'minutes' | 'sessions') =>
          last7.reduce((acc, entry) => acc + entry[key], 0);
        const sumPrev = (key: 'minutes' | 'sessions') =>
          prev7.reduce((acc, entry) => acc + entry[key], 0);

        const last7Minutes = sum('minutes');
        const prev7Minutes = sumPrev('minutes');
        const last7Sessions = sum('sessions');
        const prev7Sessions = sumPrev('sessions');
        const last7ActiveDays = last7.filter(entry => entry.minutes > 0).length;
        const prev7ActiveDays = prev7.filter(entry => entry.minutes > 0).length;

        const state =
          `User: <@${settings.user_id}> (${timezone})\n` +
          `Last 7 days: focus ${last7Minutes} minutes, ${last7Sessions} sessions, ${last7ActiveDays} active days.\n` +
          `Previous 7 days: focus ${prev7Minutes} minutes, ${prev7Sessions} sessions, ${prev7ActiveDays} active days.\n` +
          `Overall completion rate: ${Math.round(stats.completionRate)}%.\n` +
          `Daily focus minutes (oldest to newest): ${stats.dailySeries
            .map(entry => `${entry.dateKey}:${entry.minutes}`)
            .join(', ')}.\n` +
          `Top tasks: ${stats.topTasks.map(t => `${t.name} (${t.minutes}m)`).join(', ') || 'none'}.`;

        const answers = await askDecisions({
          apiKey,
          model: aiConfig.decisionModel,
          state,
          questions: {
            productivity_trend: {
              type: 'choice',
              instructions:
                'Evaluate whether the user\'s productivity has improved, declined, or stayed stable over the last 7 days compared with the previous 7 days.',
              criteria: {
                improved:
                  'Focus time, sessions, active days, or task completion show a notable improvement over the previous 7 days.',
                declined:
                  'Focus time, sessions, active days, or task completion show a notable decline over the previous 7 days.',
                stable: 'Changes are small, mixed, or not notable either way.',
              },
            },
            notable_improvement: {
              type: 'noul',
              instructions: 'The user showed a notable productivity improvement over the last 7 days.',
              criteria: {
                true: 'There is a clear, notable improvement in focus or task completion compared with the previous 7 days.',
                false: 'There is no notable improvement.',
              },
            },
          },
        });

        if (!answers) {
          // Decision model temporarily unavailable; retry on the next check.
          continue;
        }

        const trend = getChoiceAnswer(answers, 'productivity_trend');
        const notable = getNoulBoolean(answers, 'notable_improvement');

        if (trend === 'improved' && notable !== false) {
          const chart = renderDailyActivityChart(stats.dailySeries);
          const filename = 'productivity-improvement.png';
          const embed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('Productivity improved')
            .setDescription(
              `<@${settings.user_id}> you showed a notable productivity improvement over the last 7 days. Keep it up.`
            )
            .addFields(
              {
                name: 'Focus minutes',
                value: `Last 7 days: ${last7Minutes} • Previous 7 days: ${prev7Minutes}`,
                inline: false,
              },
              {
                name: 'Sessions',
                value: `Last 7 days: ${last7Sessions} • Previous 7 days: ${prev7Sessions}`,
                inline: false,
              },
              {
                name: 'Active days',
                value: `Last 7 days: ${last7ActiveDays} • Previous 7 days: ${prev7ActiveDays}`,
                inline: false,
              }
            )
            .setImage(`attachment://${filename}`)
            .setTimestamp();

          try {
            const user = await client.users.fetch(settings.user_id);
            await user.send({
              embeds: [embed],
              files: [new AttachmentBuilder(chart, { name: filename })],
            });
          } catch (dmError) {
            console.error(`Failed to DM productivity improvement to ${settings.user_id}:`, dmError);
          }
        } else if (trend === 'declined') {
          const partners = await dbAll<{ partner_user_id: string }>(
            db,
            `SELECT DISTINCT partner_user_id FROM accountability_links
             WHERE user_id = ? AND status = 'accepted'`,
            [settings.user_id]
          );
          const recipients = Array.from(new Set([settings.user_id, ...partners.map(p => p.partner_user_id)]));
          const content =
            `⚠️ Focus reminder for <@${settings.user_id}>: recent productivity has declined compared with the previous week.\n` +
            `Focus minutes: ${prev7Minutes} -> ${last7Minutes}\n` +
            `Sessions: ${prev7Sessions} -> ${last7Sessions}\n` +
            `Active days: ${prev7ActiveDays} -> ${last7ActiveDays}\n` +
            `Suggested action: start a lockdown with \`/lockdown start duration:2h\` and refocus on the next scheduled task.`;
          for (const recipient of recipients) {
            await sendDirectMessage(client, recipient, content);
          }
        }

        await dbRun(
          db,
          'UPDATE user_settings SET last_productivity_review_date = ?, updated_at = datetime(\'now\') WHERE user_id = ?',
          [todayKey, settings.user_id]
        ).catch(error => console.error('Failed to save productivity review date:', error));
      } catch (error) {
        console.error(`Error processing productivity review for ${settings.user_id}:`, error);
      }
    }
  } catch (error) {
    console.error('Error in productivity review scheduler:', error);
  } finally {
    reviewRunning = false;
  }
}
