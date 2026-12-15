// Theme rule, in order: saved preference, then aurora if the last 3 runs average >= 0.85
// efficiency, then time of day (day 06:00-17:59).

export const AURORA_THRESHOLD = 0.85;
export const DAY_START = 6;
export const NIGHT_START = 18;

// Same as performance_theme() in PHP, for guests.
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
