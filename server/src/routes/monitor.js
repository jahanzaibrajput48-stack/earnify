import { Router } from 'express';
import { z } from 'zod';
import { h } from '../utils.js';
import { createAlert } from '../services/alerts.js';

const router = Router();

// Client runtime errors (crashes, unhandled promise rejections, React error
// boundaries) are forwarded to the app QA sentinel alert stream.
router.post(
  '/client-errors',
  h(async (req, res) => {
    const body = z
      .object({
        message: z.string().trim().min(1).max(300),
        stack: z.string().max(1500).optional().default(''),
        page: z.string().max(200).optional().default(''),
        kind: z.enum(['error', 'unhandledrejection', 'boundary']).optional().default('error'),
      })
      .parse(req.body || {});
    let pagePath = body.page.split('?')[0].split('#')[0].slice(0, 120) || '/';
    const fingerprint = `client:${body.kind}:${body.message.slice(0, 120)}:${pagePath}`;
    const alert = await createAlert({
      category: 'glitch',
      severity: body.kind === 'boundary' ? 'warning' : 'warning',
      title: `Client ${body.kind === 'boundary' ? 'crash' : 'error'}: ${body.message.slice(0, 140)}`,
      detail: JSON.stringify({
        kind: body.kind,
        page: pagePath,
        message: body.message,
        stack: body.stack.slice(0, 1200),
        username: req.user?.username || null,
      }),
      fingerprint,
      sourceRole: 'app_qa',
      reportedBy: req.user?.id || null,
      referenceType: 'page',
      referenceId: pagePath,
      dedupeMs: 5 * 60 * 1000,
    });
    res.json({ ok: true, recorded: Boolean(alert) });
  }),
);

export default router;
