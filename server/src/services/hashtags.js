import crypto from 'node:crypto';
import { query, withTx } from '../db.js';

export const GENESIS_HASH = '0'.repeat(64);

export function computeChainHash({ prevHash, tag, seq, postId, userId, createdAt }) {
  return crypto
    .createHash('sha256')
    .update(`${prevHash}|${tag}|${seq}|${postId}|${userId || ''}|${new Date(createdAt).toISOString()}`)
    .digest('hex');
}

// Appends one immutable block linking the post to the previous block of this hashtag.
export async function appendHashtagChain(client, { hashtagId, tag, postId, userId, createdAt = new Date() }) {
  // Lock the hashtag row so concurrent uploads keep seq/prev_hash linear.
  await client.query('SELECT id FROM hashtags WHERE id = $1 FOR UPDATE', [hashtagId]);
  const { rows } = await client.query(
    'SELECT seq, hash FROM hashtag_chain WHERE hashtag_id = $1 ORDER BY seq DESC LIMIT 1',
    [hashtagId],
  );
  const seq = rows[0] ? Number(rows[0].seq) + 1 : 1;
  const prevHash = rows[0] ? rows[0].hash : GENESIS_HASH;
  const hash = computeChainHash({ prevHash, tag, seq, postId, userId, createdAt });
  await client.query(
    `INSERT INTO hashtag_chain (hashtag_id, seq, post_id, user_id, tag, prev_hash, hash, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [hashtagId, seq, postId, userId || null, tag, prevHash, hash, createdAt],
  );
  return { seq, hash, prevHash };
}

// Builds chain history for hashtags that were used before the chain existed.
// Idempotent: skips hashtags that already have blocks.
export async function ensureHashtagChains() {
  const { rows: missing } = await query(
    `SELECT DISTINCT h.id, h.tag
     FROM hashtags h
     JOIN post_hashtags ph ON ph.hashtag_id = h.id
     LEFT JOIN hashtag_chain hc ON hc.hashtag_id = h.id
     WHERE hc.id IS NULL`,
  );
  for (const row of missing) {
    const { rows: uses } = await query(
      `SELECT ph.post_id, p.user_id, p.created_at
       FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id
       WHERE ph.hashtag_id = $1
       ORDER BY p.created_at ASC, p.id ASC`,
      [row.id],
    );
    await withTx(async (client) => {
      for (const use of uses) {
        await appendHashtagChain(client, {
          hashtagId: row.id,
          tag: row.tag,
          postId: use.post_id,
          userId: use.user_id,
          createdAt: use.created_at,
        });
      }
    });
  }
  return missing.length;
}

export async function ensureHashtagChainFor(hashtagId, tag) {
  const { rows } = await query('SELECT 1 FROM hashtag_chain WHERE hashtag_id = $1 LIMIT 1', [hashtagId]);
  if (rows.length) return;
  const { rows: uses } = await query(
    `SELECT ph.post_id, p.user_id, p.created_at
     FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id
     WHERE ph.hashtag_id = $1
     ORDER BY p.created_at ASC, p.id ASC`,
    [hashtagId],
  );
  if (!uses.length) return;
  await withTx(async (client) => {
    for (const use of uses) {
      await appendHashtagChain(client, {
        hashtagId,
        tag,
        postId: use.post_id,
        userId: use.user_id,
        createdAt: use.created_at,
      });
    }
  });
}
