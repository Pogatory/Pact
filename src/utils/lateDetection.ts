/**
 * Utility functions for determining if a task was started late
 */

const LATE_THRESHOLD_MINUTES = 5;

/**
 * Determines if a user joined late for a specific event instance
 * @param joinTime - When the user actually joined
 * @param eventTime - The scheduled start time of the event
 * @returns true if joined more than 5 minutes after scheduled time
 */
export function isLateForEvent(joinTime: Date, eventTime: Date): boolean {
  return joinTime.getTime() - eventTime.getTime() > LATE_THRESHOLD_MINUTES * 60 * 1000;
}

/**
 * Finds the most relevant event instance when there are multiple instances of the same task
 * (e.g., rescheduled events or recurring tasks)
 * @param events - Array of event instances with the same title
 * @param joinTime - When the user actually joined
 * @param now - Current time (for filtering past events)
 * @returns The event whose start time is closest to the join time, or undefined if none found
 */
export function findRelevantEventInstance(
  events: Array<{ id: string; start: string | Date }>,
  joinTime: Date,
  now: Date
): { id: string; start: string | Date } | undefined {
  const pastEvents = events.filter(e => new Date(e.start) < now);
  
  if (pastEvents.length === 0) return undefined;
  
  // Find the event whose start time is closest to join time
  return pastEvents.sort((a, b) => {
    const aTime = new Date(a.start).getTime();
    const bTime = new Date(b.start).getTime();
    const joinTimeMs = joinTime.getTime();
    
    return Math.abs(aTime - joinTimeMs) - Math.abs(bTime - joinTimeMs);
  })[0];
}

/**
 * Determines if sessions for a task should be marked as late,
 * considering multiple event instances (rescheduled or recurring tasks)
 * @param sessions - All sessions for this task
 * @param events - All calendar events for this task (may include rescheduled times)
 * @param now - Current time
 * @returns true if the user was late for the relevant event instance
 */
export function isLateForTaskGroup(
  sessions: Array<{ join_time: string }>,
  events: Array<{ id: string; start: string | Date }>,
  now: Date
): boolean {
  if (sessions.length === 0) return false;
  
  const firstJoinTime = new Date(Math.min(...sessions.map(s => new Date(s.join_time).getTime())));
  const relevantEvent = findRelevantEventInstance(events, firstJoinTime, now);
  
  if (!relevantEvent) return false;
  
  return isLateForEvent(firstJoinTime, new Date(relevantEvent.start));
}
