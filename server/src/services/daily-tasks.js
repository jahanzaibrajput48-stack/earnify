import { query } from '../db.js';
import { getPlatformSettings } from './economy.js';

export const DAILY_TASKS = [
  { key: 'like', label: 'Like a reel', hint: 'Double-tap or tap the heart on any reel.', path: '/reels' },
  { key: 'comment', label: 'Comment on a reel', hint: 'Write a comment on any reel.', path: '/reels' },
  { key: 'follow', label: 'Follow a creator', hint: 'Follow any creator you are not following yet.', path: '/explore' },
];

export function dailyTaskConfig(settings) {
  const s = settings || {};
  return {
    like: {
      enabled: s.streak_task_like !== false,
      xp: Math.max(0, Number(s.streak_task_like_xp ?? 5)),
    },
    comment: {
      enabled: s.streak_task_comment !== false,
      xp: Math.max(0, Number(s.streak_task_comment_xp ?? 10)),
    },
    follow: {
      enabled: s.streak_task_follow !== false,
      xp: Math.max(0, Number(s.streak_task_follow_xp ?? 5)),
    },
    adRequired: s.streak_ad_required !== false,
    claimXp: Math.max(0, Number(s.streak_claim_xp ?? 25)),
  };
}

export async function getDailyTaskConfig(client = null) {
  const settings = await getPlatformSettings(client);
  return dailyTaskConfig(settings);
}

// Credits one daily task for the current UTC day. First completion of the day awards its XP;
// repeats (e.g. liking several reels) are ignored.
export async function recordDailyTask(client, userId, task, refId = null) {
  if (!userId || !DAILY_TASKS.some((item) => item.key === task)) return { recorded: false };
  const cfg = await getDailyTaskConfig(client);
  const taskCfg = cfg[task];
  if (!taskCfg?.enabled) return { recorded: false, disabled: true };
  const { rows } = await client.query(
    `INSERT INTO daily_task_completions (user_id, task_date, task, ref_id)
     VALUES ($1, CURRENT_DATE, $2, $3)
     ON CONFLICT (user_id, task_date, task) DO NOTHING
     RETURNING task`,
    [userId, task, refId ? String(refId) : null],
  );
  if (!rows[0]) return { recorded: false, alreadyDone: true, xp: 0 };
  if (taskCfg.xp > 0) {
    await client.query('UPDATE users SET xp = xp + $2 WHERE id = $1', [userId, taskCfg.xp]);
  }
  return { recorded: true, xp: taskCfg.xp };
}

export async function getDailyTaskStatus(userId, client = null) {
  const q = client || { query };
  const [cfg, doneRows, dateRows] = await Promise.all([
    getDailyTaskConfig(q),
    q.query(
      `SELECT task, ref_id, created_at FROM daily_task_completions
       WHERE user_id = $1 AND task_date = CURRENT_DATE`,
      [userId],
    ),
  ]);
  let today = new Date().toISOString().slice(0, 10);
  if (!client) {
    try {
      const { rows } = await query(`SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS today`);
      if (rows[0]?.today) today = rows[0].today;
    } catch {
      /* fall back to local UTC date */
    }
  }
  void dateRows;
  const done = new Map(doneRows.rows.map((row) => [row.task, row]));
  const tasks = DAILY_TASKS.filter((item) => cfg[item.key]?.enabled).map((item) => ({
    key: item.key,
    label: item.label,
    hint: item.hint,
    path: item.path,
    xp: cfg[item.key].xp,
    done: done.has(item.key),
    doneAt: done.get(item.key)?.created_at || null,
    refId: done.get(item.key)?.ref_id || null,
  }));
  const doneCount = tasks.filter((item) => item.done).length;
  return {
    date: today,
    tasks,
    doneCount,
    requiredCount: tasks.length,
    allDone: tasks.every((item) => item.done),
    adRequired: cfg.adRequired,
    claimXp: cfg.claimXp,
  };
}
