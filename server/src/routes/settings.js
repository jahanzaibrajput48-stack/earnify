import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { config } from '../config.js';
import { requireAuth, requireVerified } from '../middleware/auth.js';
import { accessMode, canGoLive, getPlatformSettings, platformPublic } from '../services/economy.js';
import { mapSettings } from '../services/me.js';
import { h, isAdminRole } from '../utils.js';

const router = Router();

router.get(
  '/platform',
  requireAuth,
  h(async (req, res) => {
    const settings = await getPlatformSettings();
    const { rows } = await query(
      `SELECT COUNT(*)::int AS c FROM posts
       WHERE user_id = $1 AND type IN ('reel', 'post')
         AND (created_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date`,
      [req.user.id],
    );
    const uploadsToday = Number(rows[0]?.c || 0);
    const uploadMode = accessMode(settings.upload_access_mode);
    const staff = isAdminRole(req.user.role);
    const dailyLimit = Math.max(1, Number(settings.daily_upload_limit ?? 2) || 2);
    res.json({
      platform: {
        ...platformPublic(settings),
        uploadsToday,
        canGoLive: canGoLive(req.user, settings),
        canUpload: staff || uploadMode === 'on' || (uploadMode === 'auto' && uploadsToday < dailyLimit),
        uploadsUnlimited: staff || uploadMode === 'on',
      },
    });
  }),
);

router.get(
  '/settings',
  requireVerified,
  h(async (req, res) => {
    const [{ rows }, settings] = await Promise.all([
      query('SELECT * FROM user_settings WHERE user_id = $1', [req.user.id]),
      getPlatformSettings(),
    ]);
    res.json({
      prefs: mapSettings(rows[0]),
      dualOtp: {
        mobileVerified: Boolean(req.user.mobile_verified_at),
        emailVerified: Boolean(req.user.email_verified_at),
        fullyVerified: Boolean(req.user.dual_otp_verified),
        mobile: req.user.mobile,
        email: req.user.email,
      },
      platform: platformPublic(settings),
      sandboxDeposits: config.sandboxDeposits,
    });
  }),
);

router.put(
  '/settings',
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({
        theme: z.enum(['obsidian', 'amoled', 'light']).optional(),
        reducedMotion: z.boolean().optional(),
        dataSaver: z.boolean().optional(),
        adPacing: z.coerce.number().int().min(1).max(50).optional(),
        allowAdultContent: z.boolean().optional(),
        isPrivate: z.boolean().optional(),
        whoCanSeeFollowing: z.enum(['everyone', 'followers', 'only_me']).optional(),
        whoCanSeeSaved: z.enum(['everyone', 'followers', 'only_me']).optional(),
        whoCanMessage: z.enum(['everyone', 'followers', 'nobody']).optional(),
        whoCanComment: z.enum(['everyone', 'followers', 'nobody']).optional(),
        showActivity: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);

    const { rows } = await query('SELECT * FROM user_settings WHERE user_id = $1', [req.user.id]);
    const current = rows[0] || {
      theme: 'obsidian',
      reduced_motion: false,
      data_saver: false,
      ad_pacing: 1,
      allow_adult_content: false,
      is_private: false,
      who_can_see_following: 'everyone',
      who_can_see_saved: 'only_me',
      who_can_message: 'everyone',
      who_can_comment: 'everyone',
      show_activity: true,
    };
    const next = {
      theme: body.theme ?? current.theme,
      reduced_motion: body.reducedMotion ?? Boolean(current.reduced_motion),
      data_saver: body.dataSaver ?? Boolean(current.data_saver),
      ad_pacing: body.adPacing ?? Number(current.ad_pacing),
      allow_adult_content: body.allowAdultContent ?? Boolean(current.allow_adult_content),
      is_private: body.isPrivate ?? Boolean(current.is_private),
      who_can_see_following: body.whoCanSeeFollowing ?? (current.who_can_see_following || 'everyone'),
      who_can_see_saved: body.whoCanSeeSaved ?? (current.who_can_see_saved || 'only_me'),
      who_can_message: body.whoCanMessage ?? (current.who_can_message || 'everyone'),
      who_can_comment: body.whoCanComment ?? (current.who_can_comment || 'everyone'),
      show_activity: body.showActivity ?? (current.show_activity !== false),
    };
    await query(
      `INSERT INTO user_settings
         (user_id, theme, reduced_motion, data_saver, ad_pacing, allow_adult_content,
          is_private, who_can_see_following, who_can_see_saved, who_can_message, who_can_comment,
          show_activity, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
       ON CONFLICT (user_id) DO UPDATE SET
         theme = EXCLUDED.theme, reduced_motion = EXCLUDED.reduced_motion,
         data_saver = EXCLUDED.data_saver, ad_pacing = EXCLUDED.ad_pacing,
         allow_adult_content = EXCLUDED.allow_adult_content,
         is_private = EXCLUDED.is_private,
         who_can_see_following = EXCLUDED.who_can_see_following,
         who_can_see_saved = EXCLUDED.who_can_see_saved,
         who_can_message = EXCLUDED.who_can_message,
         who_can_comment = EXCLUDED.who_can_comment,
         show_activity = EXCLUDED.show_activity,
         updated_at = now()`,
      [
        req.user.id,
        next.theme,
        next.reduced_motion,
        next.data_saver,
        next.ad_pacing,
        next.allow_adult_content,
        next.is_private,
        next.who_can_see_following,
        next.who_can_see_saved,
        next.who_can_message,
        next.who_can_comment,
        next.show_activity,
      ],
    );
    res.json({
      prefs: {
        theme: next.theme,
        reducedMotion: next.reduced_motion,
        dataSaver: next.data_saver,
        adPacing: next.ad_pacing,
        allowAdultContent: next.allow_adult_content,
        isPrivate: next.is_private,
        whoCanSeeFollowing: next.who_can_see_following,
        whoCanSeeSaved: next.who_can_see_saved,
        whoCanMessage: next.who_can_message,
        whoCanComment: next.who_can_comment,
        showActivity: next.show_activity,
      },
    });
  }),
);

export default router;
