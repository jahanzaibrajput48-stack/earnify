import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { initDb, query, withTx, applySchema, closeDb, dbMode } from '../db.js';
import { generateWalletAddress, parseHashtags, uuid } from '../utils.js';

const __filename = fileURLToPath(import.meta.url);
const DEMO_PASSWORD = 'Password123!';

// The old gtv-videos-bucket samples became private (403), so demo media uses these CC0 sources.
const SINTEL = 'https://media.w3.org/2010/05/sintel/trailer.mp4';
const BUNNY = 'https://media.w3.org/2010/05/bunny/trailer.mp4';
const MOVIE = 'https://media.w3.org/2010/05/video/movie_300.mp4';
const SHORT = 'https://samplelib.com/lib/preview/mp4/sample-5s.mp4';
const BBB = 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4';

const VIDEOS = {
  blazes: SINTEL,
  escapes: BUNNY,
  fun: MOVIE,
  joyrides: SHORT,
  meltdowns: BBB,
  bunny: BUNNY,
  dream: SINTEL,
  sintel: SINTEL,
  steel: MOVIE,
  subaru: BBB,
  vw: SHORT,
  bullrun: BUNNY,
};

const daysAgo = (days, hours = 0) => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);
const minutesAgo = (min) => new Date(Date.now() - min * 60_000);

function levelForXp(xp) {
  if (xp >= 20000) return 5;
  if (xp >= 7500) return 4;
  if (xp >= 2500) return 3;
  if (xp >= 500) return 2;
  return 1;
}

let rngState = 8675309;
function rnd() {
  rngState = (rngState * 1664525 + 1013904223) >>> 0;
  return rngState / 4294967296;
}

const USER_SPECS = [
  {
    key: 'admin', username: 'admin', email: 'admin@earnify.app', mobile: '+15550000001',
    displayName: 'Ava Sterling', role: 'SUPER_ADMIN', accountType: 'user', xp: 24000,
    balance: '12500', color: '#FBBF24', streak: 44, bio: 'Earnify platform lead. Building the creator economy, one EFY at a time.',
  },
  {
    key: 'admanager', username: 'admanager', email: 'ads@earnify.app', mobile: '+15550000002',
    displayName: 'Marcus Reed', role: 'AD_MANAGER_ADMIN', accountType: 'user', xp: 3200,
    balance: '860', color: '#38BDF8', streak: 6, bio: 'Ad operations. Campaigns that respect the audience.',
  },
  {
    key: 'finance', username: 'finance', email: 'finance@earnify.app', mobile: '+15550000003',
    displayName: 'Sofia Lin', role: 'FINANCE_ADMIN', accountType: 'user', xp: 9000,
    balance: '2400', color: '#10B981', streak: 18, bio: 'Treasury & payouts at Earnify.',
  },
  {
    key: 'moderator', username: 'moderator', email: 'mod@earnify.app', mobile: '+15550000004',
    displayName: 'Theo Park', role: 'MODERATOR_ADMIN', accountType: 'user', xp: 1500,
    balance: '540', color: '#A855F7', streak: 4, bio: 'Trust & safety. Keeping the feed creative and safe.',
  },
  {
    key: 'demo', username: 'you', email: 'you@earnify.app', mobile: '+15550000005',
    displayName: 'Jordan Vale', role: 'USER', accountType: 'creator', xp: 1800,
    balance: '0', color: '#F43F5E', streak: 12,
    bio: 'Cinematic city cuts, late-night edits and EarnCoin experiments. Lagos → everywhere.',
  },
  {
    key: 'novalee', username: 'novalee', email: 'nova@earnify.app', mobile: '+15550000006',
    displayName: 'Nova Lee', role: 'USER', accountType: 'creator', xp: 12400,
    balance: '4820.55', color: '#F43F5E', streak: 27,
    bio: 'Neon nights, city stories. 4K reels every Friday. NovaStream original creator.',
  },
  {
    key: 'kaiwave', username: 'kaiwave', email: 'kai@earnify.app', mobile: '+15550000007',
    displayName: 'Kai Rivers', role: 'USER', accountType: 'creator', xp: 6800,
    balance: '1960.20', color: '#38BDF8', streak: 9,
    bio: 'Skate lines, parkour POVs and impossible angles. Send clips.',
  },
  {
    key: 'luma', username: 'luma', email: 'luma@earnify.app', mobile: '+15550000008',
    displayName: 'Luma Ortiz', role: 'USER', accountType: 'creator', xp: 3100,
    balance: '730.10', color: '#A855F7', streak: 15,
    bio: 'Golden-hour film diaries. Ambient sound, slow living, 35mm grain.',
  },
  {
    key: 'zenfit', username: 'zenfit', email: 'zenfit@earnify.app', mobile: '+15550000009',
    displayName: 'ZenFit', role: 'USER', accountType: 'brand', xp: 8800,
    balance: '10240', color: '#10B981', streak: 33,
    bio: 'Move 30 minutes a day. Science-backed training for real life. #ZenFitReset',
  },
  {
    key: 'pixelforge', username: 'pixelforge', email: 'pixel@earnify.app', mobile: '+15550000010',
    displayName: 'Pixel Forge', role: 'USER', accountType: 'brand', xp: 2400,
    balance: '3140', color: '#F59E0B', streak: 11,
    bio: 'Design tools for creators. Tutorials, teardowns and behind-the-build reels.',
  },
  {
    key: 'miamuse', username: 'miamuse', email: 'mia@earnify.app', mobile: '+15550000011',
    displayName: 'Mia Muse', role: 'USER', accountType: 'creator', xp: 5200,
    balance: '1290.45', color: '#EC4899', streak: 8,
    bio: 'Fashion storytelling & soft light. Brand collaborations: hi@miamuse.co',
  },
];

const POST_SPECS = [
  {
    author: 'novalee', type: 'reel', video: VIDEOS.blazes, duration: 32, views: 18420,
    caption: 'Neon rain on the 41st floor. Shot this entire reel on my phone at 2AM. #neonnights #cityreels #cinematic',
  },
  {
    author: 'kaiwave', type: 'reel', video: VIDEOS.escapes, duration: 18, views: 9320,
    caption: 'That line took 47 tries. Full POV drops tomorrow. #skate #parkour #pov',
  },
  {
    author: 'luma', type: 'reel', video: VIDEOS.sintel, duration: 26, views: 12110,
    caption: 'Golden hour, no filter. Just the wind and my old film camera. #goldenhour #slowlife #35mm',
  },
  {
    author: 'zenfit', type: 'reel', video: VIDEOS.meltdowns, duration: 24, views: 50220,
    caption: 'The 30-day reset starts today. 12 minutes, zero equipment. Who is joining? #ZenFitReset #fitness #move',
  },
  {
    author: 'pixelforge', type: 'reel', video: VIDEOS.bunny, duration: 58, views: 4210,
    caption: 'Full build: I designed a creator dashboard in 6 hours. Chapters in the comments. #design #buildinpublic #creator',
  },
  {
    author: 'novalee', type: 'reel', video: VIDEOS.fun, duration: 30, views: 7800,
    caption: 'LIVE studio session — color grading your reels with me. Drop your questions. #live #colorgrading',
  },
  {
    author: 'miamuse', type: 'reel', video: VIDEOS.joyrides, duration: 29, views: 22470,
    caption: 'Soft tailoring, hard light. The full editorial is live. #fashion #editorial #softlight',
  },
  {
    author: 'kaiwave', type: 'reel', video: VIDEOS.subaru, duration: 21, views: 6120,
    caption: 'Dust, gravel, and one very forgiving suspension. #offroad #dirt #weekend',
  },
  {
    author: 'luma', type: 'reel', video: VIDEOS.steel, duration: 44, views: 3110,
    caption: 'A tiny film about slowing down. Watch with headphones. #ambient #filmdiary',
  },
  {
    author: 'novalee', type: 'reel', video: VIDEOS.dream, duration: 34, views: 16440,
    caption: 'Behind the scenes of the NovaStream launch film. The rig was wild. #behindthescenes #film',
  },
  {
    author: 'pixelforge', type: 'reel', video: VIDEOS.vw, duration: 16, views: 8410,
    caption: 'One shortcut that saves me an hour every week. #designtips #workflow',
    tags: ['productivity', 'design'],
  },
  {
    author: 'miamuse', type: 'reel', video: VIDEOS.bullrun, duration: 22, views: 1890, adult: true,
    caption: 'After hours editorial — 18+ styling cut. #afterdark #editorial #18plus',
  },
  {
    author: 'demo', type: 'reel', video: VIDEOS.steel, duration: 36, views: 2840,
    caption: 'Testing the new camera rig on the rooftop. Every frame is a postcard. #creatorjourney #cityreels',
    tags: ['creator', 'behindthescenes'],
  },
];

const AD_SPECS = [
  { advertiser: 'NovaStream', title: 'Afterglow — Original Series', reward: '3.5', timer: 15, phase: 2, placement: 'both', quota: 3, budget: '5000', spend: '318.5', views: 12400, clicks: 412, status: 'active', video: VIDEOS.dream, description: 'The city never sleeps. Stream Afterglow now.' },
  { advertiser: 'Pulse Audio', title: 'Pulse Buds — Zero Gravity Sound', reward: '2.25', timer: 12, phase: 2, placement: 'watch', quota: 3, budget: '3200', spend: '126.75', views: 8800, clicks: 301, status: 'active', video: VIDEOS.joyrides, description: 'Tiny buds. Massive stage.' },
  { advertiser: 'ZenFit', title: 'ZenFit 30-Day Reset', reward: '1.5', timer: 10, phase: 2, placement: 'both', quota: 4, budget: '2600', spend: '88.5', views: 6100, clicks: 190, status: 'active', video: VIDEOS.meltdowns, description: '12 minutes a day. Real results.' },
  { advertiser: 'Aurora Bank', title: 'Aurora — Earn While You Watch', reward: '4', timer: 20, phase: 2, placement: 'watch', quota: 2, budget: '2500', spend: '824', views: 9200, clicks: 244, status: 'active', video: VIDEOS.blazes, description: 'A savings account that moves with you.' },
  { advertiser: 'Velvet Hotels', title: 'Velvet Nights — Suite Escape', reward: '2.75', timer: 18, phase: 2, placement: 'both', quota: 3, budget: '4000', spend: '196.25', views: 5300, clicks: 121, status: 'active', video: VIDEOS.bullrun, description: 'Book two nights, get the third on us.' },
  { advertiser: 'ByteBite', title: 'ByteBite — First Order Free', reward: '1', timer: 8, phase: 2, placement: 'watch', quota: 5, budget: '1800', spend: '44', views: 2200, clicks: 66, status: 'paused', video: VIDEOS.vw, description: 'Dinner in 24 minutes.' },
  { advertiser: 'Glow Cosmetics', title: 'Glow Summer Drop', reward: '2', timer: 15, phase: 1, placement: 'feed', quota: 2, budget: '3000', spend: '312', views: 7100, clicks: 208, status: 'active', video: VIDEOS.sintel, description: 'SPF that disappears. Skin that glows.' },
  { advertiser: 'Vantage Auto', title: 'Vantage EV — Silent Power', reward: '5', timer: 25, phase: 2, placement: 'watch', quota: 2, budget: '6000', spend: '1200', views: 15000, clicks: 380, status: 'stopped', video: VIDEOS.subaru, description: 'Book a test drive.' },
];

const PHOTO_SPECS = [
  {
    author: 'miamuse', type: 'post', image: 'https://picsum.photos/id/1015/1280/800', views: 3240,
    caption: 'Golden hour over the water. No filter needed. #goldenhour #travel',
    tags: ['photography', 'travel'],
  },
  {
    author: 'kaiwave', type: 'post', image: 'https://picsum.photos/id/1016/1280/800', views: 2110,
    caption: 'Weekend trail find — the switchbacks were worth it. #hiking #nature',
    tags: ['outdoors'],
  },
  {
    author: 'luma', type: 'post', image: 'https://picsum.photos/id/1039/1280/800', views: 1780,
    caption: 'Behind the scenes from yesterday’s shoot. Lighting setup in the comments. #bts',
    tags: ['photography'],
  },
  {
    author: 'zenfit', type: 'post', image: 'https://picsum.photos/id/1025/1280/800', views: 4520,
    caption: 'Recovery day with the best coach I know. #recovery #dogsofinstagram',
    tags: ['wellness'],
  },
];

const TEXT_SPECS = [
  {
    author: 'novalee', type: 'post', text: true, views: 1620,
    caption: 'Hot take: the best edit is the one you finish. Stop hoarding drafts. #creators',
    tags: ['creators'],
  },
  {
    author: 'pixelforge', type: 'post', text: true, views: 940,
    caption: 'Shipping a small update tonight — the feed feels calmer already. More soon.',
    tags: ['product'],
  },
];

const STOCK_SPECS = [
  { symbol: 'NOVA', name: 'NovaStream Media', sector: 'Streaming', price: 8.4, prev: 8.12, color: '#F43F5E' },
  { symbol: 'PULSE', name: 'Pulse Audio', sector: 'Hardware', price: 14.75, prev: 15.02, color: '#A855F7' },
  { symbol: 'IRON', name: 'Iron Athletics', sector: 'Fitness', price: 6.3, prev: 6.1, color: '#10B981' },
  { symbol: 'GLOW', name: 'Glow Cosmetics', sector: 'Beauty', price: 22.1, prev: 21.45, color: '#F59E0B' },
  { symbol: 'BITE', name: 'ByteBite Delivery', sector: 'Food tech', price: 4.85, prev: 5.0, color: '#38BDF8' },
  { symbol: 'VLVT', name: 'Velvet Hotels', sector: 'Hospitality', price: 31.6, prev: 30.9, color: '#FBBF24' },
  { symbol: 'VNTA', name: 'Vantage Auto', sector: 'Mobility', price: 18.2, prev: 18.6, color: '#94A3B8' },
];

async function seedDatabase({ reset = false, silent = false } = {}) {
  if (reset) {
    await query(`TRUNCATE TABLE
      admin_audit_logs, user_settings, daily_ad_quotas, ad_engagements, ads, messages,
      stock_orders, stock_holdings, stock_price_history, stock_assets,
      post_hashtags, hashtags, comments, post_engagements, posts, follows,
      transactions, wallets, otp_verifications, users, platform_settings, user_levels
      RESTART IDENTITY CASCADE`);
    await applySchema();
  }

  const { rows: existing } = await query('SELECT COUNT(*)::int AS c FROM users');
  if (existing[0].c > 0) {
    if (!silent) console.log('Database already contains users — skipping seed. Use npm run db:reset to rebuild.');
    return { skipped: true };
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const now = new Date().toISOString();
  const created = { users: {}, posts: [], ads: [], assets: {}, comments: 0, messages: 0, transactions: 0 };

  await withTx(async (client) => {
    await client.query(`INSERT INTO user_levels (id, name, min_xp, reward_boost, badge_color) VALUES
      (1,'Bronze',0,1.00,'#B08D57'), (2,'Silver',500,1.05,'#CBD5E1'),
      (3,'Gold',2500,1.10,'#FBBF24'), (4,'Platinum',7500,1.20,'#A5B4FC'),
      (5,'Diamond',20000,1.35,'#67E8F9')
      ON CONFLICT (id) DO NOTHING`);
    await client.query(`INSERT INTO platform_settings
      (id, phase1_enabled, phase2_enabled, continuous_ads_enabled, withdrawal_enabled,
       adult_blocker_enabled, platform_fee_percent, ad_interval, daily_phase2_quota,
       market_open_enabled, market_open_time, market_close_time)
      VALUES (1, TRUE, TRUE, FALSE, TRUE, TRUE, 0, 1, 20, TRUE, '00:00', '23:59')
      ON CONFLICT (id) DO UPDATE SET
        phase1_enabled = TRUE, phase2_enabled = TRUE, continuous_ads_enabled = FALSE,
        withdrawal_enabled = TRUE, adult_blocker_enabled = TRUE, platform_fee_percent = 0,
        ad_interval = 1, daily_phase2_quota = 20, market_open_enabled = TRUE,
        market_open_time = '00:00', market_close_time = '23:59'`);

    let userCode = 100001;
    for (const spec of USER_SPECS) {
      const id = uuid();
      const address = generateWalletAddress();
      await client.query(
        `INSERT INTO users
          (id, username, email, mobile, password_hash, display_name, bio, avatar_color,
           account_type, role, level_id, xp, streak_days, dual_otp_verified,
           mobile_verified_at, email_verified_at, monetization_verified, created_at, user_code)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE,$14,$14,TRUE,$15,$16)`,
        [
          id, spec.username, spec.email, spec.mobile, passwordHash, spec.displayName, spec.bio,
          spec.color, spec.accountType, spec.role, levelForXp(spec.xp), spec.xp, spec.streak,
          daysAgo(45 - (spec.xp % 20)).toISOString(), daysAgo(120).toISOString(), userCode,
        ],
      );
      userCode += 1;
      await client.query('INSERT INTO user_settings (user_id, theme) VALUES ($1,$2)', [
        id,
        spec.key === 'demo' ? 'obsidian' : 'obsidian',
      ]);
      await client.query('INSERT INTO wallets (user_id, address, balance) VALUES ($1,$2,$3)', [
        id, address, spec.balance,
      ]);
      created.users[spec.key] = { ...spec, id, address };
    }

    const u = created.users;
    const followPairs = [
      ['demo', 'novalee'], ['demo', 'kaiwave'],
      ['novalee', 'demo'], ['kaiwave', 'demo'], ['luma', 'demo'], ['zenfit', 'demo'],
      ['novalee', 'kaiwave'], ['novalee', 'luma'], ['novalee', 'zenfit'],
      ['kaiwave', 'luma'], ['luma', 'novalee'], ['miamuse', 'novalee'],
      ['zenfit', 'novalee'], ['zenfit', 'kaiwave'], ['zenfit', 'luma'],
      ['pixelforge', 'novalee'], ['pixelforge', 'kaiwave'], ['pixelforge', 'demo'],
      ['miamuse', 'demo'], ['miamuse', 'kaiwave'],
    ];
    for (const [a, b] of followPairs) {
      await client.query(
        'INSERT INTO follows (follower_id, following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [u[a].id, u[b].id],
      );
    }

    const posts = [];
    const allPostSpecs = [...POST_SPECS, ...PHOTO_SPECS, ...TEXT_SPECS];
    for (let i = 0; i < allPostSpecs.length; i += 1) {
      const spec = allPostSpecs[i];
      const id = uuid();
      const createdAt = daysAgo(Math.floor(i / 3), i * 5 + 2).toISOString();
      const mediaKind = spec.image ? 'image' : spec.text ? 'text' : 'video';
      const mediaUrl = spec.image || spec.video || null;
      await client.query(
        `INSERT INTO posts
          (id, user_id, type, caption, media_kind, video_url, thumbnail_url, duration_seconds,
           is_adult, tags, mentions, live_viewers, views, shares, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          id, u[spec.author].id, spec.type, spec.caption, mediaKind, mediaUrl,
          spec.image || null, spec.duration || 0,
          Boolean(spec.adult), JSON.stringify(spec.tags || []), JSON.stringify([]),
          spec.liveViewers || 0, spec.views || 0, 40 + Math.floor(rnd() * 900), createdAt,
        ],
      );
      posts.push({ ...spec, id, authorId: u[spec.author].id });
      created.posts.push(id);

      const tags = parseHashtags(spec.caption);
      for (const tag of tags) {
        const { rows } = await client.query(
          `INSERT INTO hashtags (tag) VALUES ($1)
           ON CONFLICT (tag) DO UPDATE SET tag = EXCLUDED.tag RETURNING id`,
          [tag],
        );
        await client.query(
          'INSERT INTO post_hashtags (post_id, hashtag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [id, rows[0].id],
        );
      }
    }

    const activeUsers = Object.values(u).filter((x) => x.role === 'USER');
    for (let i = 0; i < posts.length; i += 1) {
      const post = posts[i];
      const likers = activeUsers.filter((x) => x.id !== post.authorId).slice(0, 3 + (i % 4));
      for (const liker of likers) {
        await client.query(
          'INSERT INTO post_engagements (id, post_id, user_id, kind) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [uuid(), post.id, liker.id, 'like'],
        );
      }
      if (i % 2 === 0) {
        await client.query(
          'INSERT INTO post_engagements (id, post_id, user_id, kind) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [uuid(), post.id, u.demo.id, 'save'],
        );
      }
      if (i === 0) {
        await client.query(
          'INSERT INTO post_engagements (id, post_id, user_id, kind) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [uuid(), post.id, u.miamuse.id, 'repost'],
        );
      }
      if (i === 1) {
        await client.query(
          'INSERT INTO post_engagements (id, post_id, user_id, kind) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [uuid(), post.id, u.demo.id, 'repost'],
        );
      }
      await client.query(
        'INSERT INTO post_engagements (id, post_id, user_id, kind) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [uuid(), post.id, u.demo.id, 'like'],
      );
    }

    const commentSeeds = [
      [0, 'This color grade is criminal. Tutorial please!', 'miamuse'],
      [0, 'The 2AM edit always hits different.', 'kaiwave'],
      [1, '47 tries is nothing. Respect.', 'novalee'],
      [2, 'I can hear this video. Beautiful.', 'zenfit'],
      [3, 'Day 1 done. That last circuit hurt.', 'luma'],
      [4, 'The dashboard layout is so clean. Stealing the sidebar idea.', 'novalee'],
      [6, 'The tailoring is unreal — full editorial is stunning.', 'luma'],
      [9, 'NovaStream launch film is going to be huge.', 'pixelforge'],
    ];
    const commentIds = [];
    for (const [postIndex, body, author] of commentSeeds) {
      const id = uuid();
      await client.query(
        `INSERT INTO comments (id, post_id, user_id, body, created_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [id, posts[postIndex].id, u[author].id, body, daysAgo(2).toISOString()],
      );
      commentIds.push({ id, post: posts[postIndex], author });
      created.comments += 1;
    }
    await client.query(
      `INSERT INTO comments (id, post_id, user_id, parent_id, body, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        uuid(), commentIds[0].post.id, u.novalee.id, commentIds[0].id,
        'Dropping the LUT pack this weekend. Promise.', daysAgo(1).toISOString(),
      ],
    );
    created.comments += 1;

    await client.query(
      `UPDATE hashtags h SET post_count =
        (SELECT COUNT(*)::int FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id
         WHERE ph.hashtag_id = h.id AND p.status = 'published')`,
    );

    for (const spec of AD_SPECS) {
      const id = uuid();
      await client.query(
        `INSERT INTO ads
          (id, advertiser_id, advertiser, title, description, video_url, phase, placement,
           reward_efy, platform_fee_percent, daily_quota_per_user, avg_timer_seconds,
           budget_cap, spend, views, clicks, status, streak_rule, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19)`,
        [
          id, null, spec.advertiser, spec.title, spec.description, spec.video, spec.phase,
          spec.placement, spec.reward, spec.quota, spec.timer, spec.budget, spec.spend,
          spec.views, spec.clicks, spec.status, 'Complete the timer to earn EFY',
          u.admin.id, daysAgo(6, 2).toISOString(),
        ],
      );
      created.ads.push(id);
    }

    for (const spec of STOCK_SPECS) {
      const id = uuid();
      await client.query(
        `INSERT INTO stock_assets (id, symbol, name, sector, price, prev_close, is_tradable, is_brand, color)
         VALUES ($1,$2,$3,$4,$5,$6,TRUE,TRUE,$7)`,
        [id, spec.symbol, spec.name, spec.sector, spec.price.toFixed(8), spec.prev.toFixed(8), spec.color],
      );
      created.assets[spec.symbol] = id;
      const points = [];
      let value = spec.price * 0.86;
      for (let p = 0; p < 40; p += 1) {
        value *= 1 + (rnd() - 0.47) * 0.018;
        points.push(value);
      }
      const scale = spec.price / points[points.length - 1];
      for (let p = 0; p < points.length; p += 1) {
        const price = Math.max(0.05, points[p] * scale);
        await client.query(
          `INSERT INTO stock_price_history (asset_id, price, recorded_at)
           VALUES ($1,$2,$3)`,
          [id, price.toFixed(8), new Date(Date.now() - (39 - p) * 1_800_000).toISOString()],
        );
      }
    }

    const orderId = uuid();
    await client.query(
      `INSERT INTO stock_orders (id, user_id, asset_id, side, quantity, price, gross, fee, total, created_at)
       VALUES ($1,$2,$3,'buy',20,7.25,145,0,145,$4)`,
      [orderId, u.demo.id, created.assets.NOVA, daysAgo(3).toISOString()],
    );
    await client.query(
      `INSERT INTO stock_holdings (user_id, asset_id, quantity, avg_cost)
       VALUES ($1,$2,20,7.25)`,
      [u.demo.id, created.assets.NOVA],
    );

    const demoTransactions = [
      { type: 'welcome_bonus', amount: '25', at: daysAgo(20), note: 'Welcome to Earnify — dual OTP verified' },
      { type: 'deposit', amount: '2000', at: daysAgo(18), note: 'Sandbox deposit — simulated bank top-up' },
      { type: 'p2p_receive', amount: '120', at: daysAgo(6), note: 'P2P transfer from @novalee', counterparty: u.novalee },
      { type: 'stock_buy', amount: '145', at: daysAgo(3), note: 'Bought 20 NOVA @ 7.25 EFY', refType: 'stock_order', refId: orderId },
      { type: 'p2p_send', amount: '40', at: daysAgo(2), note: 'P2P transfer to @miamuse', counterparty: u.miamuse },
      { type: 'ad_reward', amount: '12.5', at: daysAgo(4), note: 'Reward from NovaStream ad' },
      { type: 'ad_reward', amount: '8.25', at: daysAgo(1), note: 'Reward from Aurora Bank ad' },
      { type: 'ad_reward', amount: '3.5', at: minutesAgo(75), note: 'Reward from NovaStream ad' },
    ];
    let demoBalance = 0;
    const debitTypes = new Set(['p2p_send', 'stock_buy', 'withdrawal']);
    for (const tx of demoTransactions) {
      demoBalance += debitTypes.has(tx.type) ? -Number(tx.amount) : Number(tx.amount);
      await client.query(
        `INSERT INTO transactions
          (id, user_id, type, amount, fee, status, counterparty_id, counterparty_label,
           reference_type, reference_id, note, created_at)
         VALUES ($1,$2,$3,$4,0,'completed',$5,$6,$7,$8,$9,$10)`,
        [
          uuid(), u.demo.id, tx.type, tx.amount,
          tx.counterparty?.id || null,
          tx.counterparty ? `@${tx.counterparty.username}` : null,
          tx.refType || null, tx.refId || null, tx.note, tx.at.toISOString(),
        ],
      );
      created.transactions += 1;
    }
    await client.query('UPDATE wallets SET balance = $2 WHERE user_id = $1', [
      u.demo.id,
      demoBalance.toFixed(8),
    ]);

    await client.query(
      `INSERT INTO ad_engagements
        (id, ad_id, user_id, view_date, status, reward_efy, fee_efy, net_efy,
         watched_seconds, clicked, created_at, completed_at)
       VALUES ($1,$2,$3,CURRENT_DATE,'completed',3.5,0,3.5,15,TRUE,$4,$4)`,
      [uuid(), created.ads[0], u.demo.id, minutesAgo(75).toISOString()],
    );
    await client.query(
      `INSERT INTO daily_ad_quotas (user_id, quota_date, completed_count, earned_total)
       VALUES ($1,CURRENT_DATE,1,3.5)
       ON CONFLICT (user_id, quota_date) DO UPDATE SET completed_count = 1, earned_total = 3.5`,
      [u.demo.id],
    );

    const thread = [
      ['novalee', 'demo', 'That last drop was unreal. The rain shot at 00:42?', minutesAgo(300), true],
      ['demo', 'novalee', 'Exactly. One take, no stabilizer. My arm still hurts.', minutesAgo(295), true],
      ['novalee', 'demo', 'Sending you the LUT pack tonight. Use it before Friday.', minutesAgo(290), true],
      ['demo', 'novalee', '', minutesAgo(285), true, posts[0].id],
      ['novalee', 'demo', 'Also — NovaStream wants a collab reel. 5k EFY budget.', minutesAgo(65), false],
      ['miamuse', 'demo', 'Sent the brand brief over. Soft light, 35mm, nothing shiny.', minutesAgo(1440), true],
      ['demo', 'miamuse', 'On it. I have the perfect rooftop for it.', minutesAgo(1400), true],
      ['miamuse', 'demo', 'Perfect. Let us lock Thursday.', minutesAgo(1380), true],
    ];
    for (const [from, to, body, at, read, sharedPostId] of thread) {
      await client.query(
        `INSERT INTO messages (id, sender_id, receiver_id, body, shared_post_id, read_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [uuid(), u[from].id, u[to].id, body, sharedPostId || null, read ? at.toISOString() : null, at.toISOString()],
      );
      created.messages += 1;
    }

    const auditRows = [
      ['ads.create', 'ad', created.ads[0], `Created campaign “${AD_SPECS[0].title}”`, daysAgo(6, 2)],
      ['settings.update', 'platform_settings', '1', 'Revenue split confirmed at 0% for launch', daysAgo(4)],
      ['settings.update', 'platform_settings', '1', 'Adult content blocker enforced globally', daysAgo(2)],
    ];
    for (const [action, targetType, targetId, note, at] of auditRows) {
      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, after, ip, created_at)
         VALUES ($1,$2,$3,$4,$5,'127.0.0.1',$6)`,
        [u.admin.id, action, targetType, targetId, JSON.stringify({ note }), at.toISOString()],
      );
    }
  });

  if (!silent) {
    console.log(`Seeded Earnify (${dbMode}) — ${Object.keys(created.users).length} users, ${created.posts.length} posts, ${created.ads.length} ads.`);
    console.log(`Demo password for every account: ${DEMO_PASSWORD}`);
    console.log('Accounts: admin@earnify.app, ads@earnify.app, finance@earnify.app, mod@earnify.app, you@earnify.app');
  }
  return { skipped: false, ...created };
}

export { seedDatabase, DEMO_PASSWORD };
export default seedDatabase;

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  try {
    await initDb();
    await applySchema();
    const reset = process.argv.includes('--reset');
    await seedDatabase({ reset });
    await closeDb();
    process.exit(0);
  } catch (error) {
    console.error('Seed failed:', error);
    await closeDb().catch(() => {});
    process.exit(1);
  }
}
