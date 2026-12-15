// Festive theme rule (undergraduate feature 1). Pure, so tests can check every boundary.
//
// Precedence, highest first:
//   1. the player's saved preference "day" or "night" (a manual choice always wins)
//   2. performance: "aurora" when the average efficiency of the last 3 verified runs >= 0.85
//      (the server stores this as profiles.theme_name after each completion)
//   3. time of day: day from 06:00 up to (not including) 18:00, night otherwise

export const AURORA_THRESHOLD = 0.85;
export const DAY_START = 6;
export const NIGHT_START = 18;

/** Same rule as performance_theme() in api/puzzle_rules.php, for players who are not signed in. */
export function performanceTheme(efficiencies) {
  const last = efficiencies.slice(-3);
  if (last.length < 3) return { earned: 'time', reason: 'fewer than 3 verified runs' };
  const avg = Math.round((last.reduce((a, b) => a + b, 0) / 3) * 10000) / 10000;
  return avg >= AURORA_THRESHOLD
    ? { earned: 'aurora', reason: `avg efficiency ${avg.toFixed(2)} over last 3 runs >= 0.85` }
    : { earned: 'time', reason: `avg efficiency ${avg.toFixed(2)} over last 3 runs < 0.85` };
}

export function resolveTheme({ mode = 'auto', earned = 'time', hour }) {
  if (mode === 'day' || mode === 'night') return { name: mode, reason: 'your saved preference' };
  if (earned === 'aurora') return { name: 'aurora', reason: 'earned by recent efficiency' };
  const isDay = hour >= DAY_START && hour < NIGHT_START;
  return { name: isDay ? 'day' : 'night', reason: isDay ? 'daytime (06:00 to 17:59)' : 'night (18:00 to 05:59)' };
}
