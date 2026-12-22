import { Router } from 'express';
import { requireVerified } from '../middleware/auth.js';
import { claimDailyBonus, getActivity } from '../services/activity.js';
import { unlockLevel } from '../services/levels.js';
import { h } from '../utils.js';

const router = Router();

router.get(
  '/activity',
  requireVerified,
  h(async (req, res) => {
    res.json(await getActivity(req.user.id));
  }),
);

router.post(
  '/activity/daily-bonus',
  requireVerified,
  h(async (req, res) => {
    const claim = await claimDailyBonus(req.user.id);
    res.json({ claim, activity: await getActivity(req.user.id) });
  }),
);

router.post(
  '/activity/level-up',
  requireVerified,
  h(async (req, res) => {
    const unlock = await unlockLevel(req.user.id);
    res.json({ unlock, activity: await getActivity(req.user.id) });
  }),
);

export default router;
