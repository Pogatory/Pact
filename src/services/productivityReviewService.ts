import { AttachmentBuilder, Client, EmbedBuilder } from 'discord.js';
import { getDb } from '../database/db';
import { dbAll, dbRun } from '../database/helpers';
import { isFeatureEnabled } from '../utils/featureFlags';
import {
  getDateKeyInTimeZone,
  getMinutesOfDayInTimeZone,
  normalizeHHMM,
  resolveTimeZone,
} from '../utils/timezone';
import { getUserStatsData, round1, standardDeviation } from './statsService';
import { renderDailyActivityChart } from './chartService';
import { sendDirectMessage } from './accountabilityService';
import {
  buildSelfRegulationFeedback,
  getWeekStartKey,
  getWeeklyPlan,
} from './selfRegulationService';

type Trend = 'improved' | 'unchanged' | 'declined';

let reviewRunning = false;

function daysBetweenDateKeys(olderKey: string, newerKey: string): number {
  const [oy, om, od] = olderKey.split('-').map(Number);
  const [ny, nm, nd] = newerKey.split('-').map(Number);
  const older = Date.UTC(oy, om - 1, od);
  const newer = Date.UTC(ny, nm - 1, nd);
  return Math.round((newer - older) / (24 * 60 * 60 * 1000));
}

function resolveThreshold(
  settings: any,
  last7Minutes: number,
  prev7Minutes: number,
  dailyMinutes: number[]
): { tolerance: number; description: string } {
  const mode = settings.productivity_threshold_mode === 'stdev' ? 'stdev' : 'percent';
  if (mode === 'stdev') {
    const rawMultiplier = Number(settings.productivity_threshold_stdev_multiplier);
    const multiplier = Number.isFinite(rawMultiplier) && rawMultiplier > 0 ? rawMultiplier : 1;
    const stdev = standardDeviation(dailyMinutes);
    return {
      tolerance: stdev * multiplier,
      description: `±${multiplier}σ (daily σ = ${round1(stdev)} min)`,
    };
  }
  const percentValue = settings.productivity_threshold_percent;
  const rawPercent = percentValue === null || percentValue === undefined ? NaN : Number(percentValue);
  const percent = Number.isFinite(rawPercent) && rawPercent >= 0 ? rawPercent : 10;
  const averageWeekly = (last7Minutes + prev7Minutes) / 2;
  return {
    tolerance: (averageWeekly * percent) / 100,
    description: `±${round1(percent)}% of average weekly focus`,
  };
}

export function startProductivityReviewScheduler(client: Client): void {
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
    const db = getDb();
    const now = new Date();
    const users = await dbAll<any>(db, 'SELECT * FROM user_settings');

    for (const settings of users) {
      try {
        const guildId = settings.guild_id as string;
        if (!guildId || !isFeatureEnabled(guildId, 'productivityReviewEnabled')) continue;

        const timezone = resolveTimeZone(settings.timezone);
        const todayKey = getDateKeyInTimeZone(now, timezone);
        const currentMinutes = getMinutesOfDayInTimeZone(now, timezone);
        const reviewTime = normalizeHHMM(settings.daily_summary_time) ?? '20:00';
        const [rh, rm] = reviewTime.split(':').map(Number);
        if (currentMinutes < rh * 60 + rm) continue;

        const lastReview = settings.last_productivity_review_date as string | undefined;
        if (lastReview && daysBetweenDateKeys(lastReview, todayKey) < 7) continue;

        const stats = await getUserStatsData(settings.user_id, settings.guild_id);
        const saveReviewDate = () =>
          dbRun(
            db,
            'UPDATE user_settings SET last_productivity_review_date = ?, updated_at = datetime(\'now\') WHERE user_id = ?',
            [todayKey, settings.user_id]
          ).catch(error => console.error('Failed to save productivity review date:', error));

        if (stats.sessionCount === 0) {
          await saveReviewDate();
          continue;
        }

        const last7 = stats.dailySeries.slice(-7);
        const prev7 = stats.dailySeries.slice(0, 7);
        const sum = (entries: typeof last7, key: 'minutes' | 'sessions') =>
          entries.reduce((acc, entry) => acc + entry[key], 0);
        const last7Minutes = sum(last7, 'minutes');
        const prev7Minutes = sum(prev7, 'minutes');
        const last7Sessions = sum(last7, 'sessions');
        const prev7Sessions = sum(prev7, 'sessions');
        const last7ActiveDays = last7.filter(entry => entry.minutes > 0).length;
        const prev7ActiveDays = prev7.filter(entry => entry.minutes > 0).length;
        const last7AvgSession = last7Sessions > 0 ? last7Minutes / last7Sessions : 0;
        const prev7AvgSession = prev7Sessions > 0 ? prev7Minutes / prev7Sessions : 0;

        const diff = last7Minutes - prev7Minutes;
        const threshold = resolveThreshold(
          settings,
          last7Minutes,
          prev7Minutes,
          stats.dailySeries.map(entry => entry.minutes)
        );
        const trend: Trend =
          diff > threshold.tolerance
            ? 'improved'
            : diff < -threshold.tolerance
              ? 'declined'
              : 'unchanged';

        let selfRegulationFeedback = '';
        if (isFeatureEnabled(guildId, 'selfRegulationEnabled')) {
          const plan = await getWeeklyPlan(settings.user_id, guildId, getWeekStartKey(todayKey));
          selfRegulationFeedback = buildSelfRegulationFeedback(plan, trend);
        }

        const statsFields = [
          {
            name: 'Focus minutes',
            value: `Last 7 days: ${last7Minutes} • Previous 7 days: ${prev7Minutes} (${diff >= 0 ? '+' : ''}${diff})`,
            inline: false,
          },
          {
            name: 'Avg session',
            value: `Last 7 days: ${round1(last7AvgSession)} min • Previous 7 days: ${round1(prev7AvgSession)} min`,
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
          },
        ];

        if (trend === 'improved') {
          const chart = renderDailyActivityChart(stats.dailySeries);
          const filename = 'productivity-improvement.png';
          const embed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('Productivity improved')
            .setDescription(
              `<@${settings.user_id}> your productivity improved over the last 7 days ` +
                `(threshold: ${threshold.description}). Keep it up.` +
                (selfRegulationFeedback ? `\n\n${selfRegulationFeedback}` : '')
            )
            .addFields(statsFields)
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
        } else if (trend === 'unchanged') {
          const embed = new EmbedBuilder()
            .setColor(0xfaa61a)
            .setTitle('Productivity relatively unchanged')
            .setDescription(
              `<@${settings.user_id}> your productivity stayed within the neutral band over the last 7 days ` +
                `(threshold: ${threshold.description}).` +
                (selfRegulationFeedback ? `\n\n${selfRegulationFeedback}` : '')
            )
            .addFields(statsFields)
            .setTimestamp();

          try {
            const user = await client.users.fetch(settings.user_id);
            await user.send({ embeds: [embed] });
          } catch (dmError) {
            console.error(`Failed to DM productivity update to ${settings.user_id}:`, dmError);
          }
        } else {
          const partners = await dbAll<{ partner_user_id: string }>(
            db,
            `SELECT DISTINCT partner_user_id FROM accountability_links
             WHERE user_id = ? AND status = 'accepted'`,
            [settings.user_id]
          );
          const recipients = Array.from(
            new Set([settings.user_id, ...partners.map(partner => partner.partner_user_id)])
          );
          const content =
            `⚠️ Focus reminder for <@${settings.user_id}>: recent productivity has declined compared with the previous week (threshold: ${threshold.description}).\n` +
            `Focus minutes: ${prev7Minutes} -> ${last7Minutes}\n` +
            `Avg session: ${round1(prev7AvgSession)} -> ${round1(last7AvgSession)} min\n` +
            `Sessions: ${prev7Sessions} -> ${last7Sessions}\n` +
            `Active days: ${prev7ActiveDays} -> ${last7ActiveDays}\n` +
            (selfRegulationFeedback ? `\n${selfRegulationFeedback}\n` : '') +
            `\nSuggested action: start a lockdown with \`/lockdown start duration:2h\` and refocus on the next scheduled task.`;
          for (const recipient of recipients) {
            await sendDirectMessage(client, recipient, content);
          }
        }

        await saveReviewDate();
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
