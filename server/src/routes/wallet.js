import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { config } from '../config.js';
import { assertWalletUnlocked, creditWallet, debitWallet, formatTx, getPlatformSettings, walletUnlockStatus } from '../services/economy.js';
import { ApiError, dec, h, isAdminRole, roundMoney, uuid } from '../utils.js';

const router = Router();

function publicPaymentService(row) {
  const accountTitle = String(row.account_title || '').trim();
  const accountNumber = String(row.account_number || '').trim();
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    accountTitle,
    accountNumber,
    instructions: row.instructions || '',
    depositEnabled: Boolean(row.deposit_enabled),
    withdrawEnabled: Boolean(row.withdraw_enabled),
    ready: Boolean(accountTitle && accountNumber),
  };
}

function parseAmount(raw, { min = '0.01', max = '1000000' } = {}) {
  const text = String(raw ?? '').trim();
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(text)) {
    throw new ApiError(400, 'INVALID_AMOUNT', 'Enter a valid EFY amount (max 8 decimals).');
  }
  const value = roundMoney(text);
  if (value.lt(min) || value.gt(max)) {
    throw new ApiError(400, 'INVALID_AMOUNT', `Amount must be between ${min} and ${max} EFY.`);
  }
  return value;
}

const typeLabels = {
  ad_reward: 'Ad reward',
  p2p_send: 'P2P sent',
  p2p_receive: 'P2P received',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  withdrawal_refund: 'Withdrawal refund',
  stock_buy: 'Stock buy',
  stock_sell: 'Stock sell',
  welcome_bonus: 'Welcome bonus',
  referral_bonus: 'Referral bonus',
  referral_commission: 'Referral commission',
  daily_bonus: 'Daily streak bonus',
  boost_spend: 'Content boost',
  creator_earning: 'Creator earnings',
};

router.get(
  '/wallet',
  requireVerified,
  h(async (req, res) => {
    const settings = await getPlatformSettings();
    const { rows: walletRows } = await query(
      'SELECT address, balance, created_at FROM wallets WHERE user_id = $1',
      [req.user.id],
    );
    const wallet = walletRows[0];
    if (!wallet) throw new ApiError(404, 'WALLET_MISSING', 'Complete dual OTP verification to create a wallet.');
    const { rows: summaryRows } = await query(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'ad_reward' THEN amount END), 0) AS ads_earned,
         COALESCE(SUM(CASE WHEN type = 'creator_earning' THEN amount END), 0) AS creator_earned,
         COALESCE(SUM(CASE WHEN type = 'p2p_receive' THEN amount END), 0) AS p2p_in,
         COALESCE(SUM(CASE WHEN type = 'p2p_send' THEN amount END), 0) AS p2p_out,
         COALESCE(SUM(CASE WHEN type = 'withdrawal' THEN amount END), 0) AS withdrawn,
         COALESCE(SUM(CASE WHEN status = 'pending' AND type = 'withdrawal' THEN amount END), 0) AS pending_withdrawals,
         COALESCE(SUM(CASE WHEN status = 'pending' AND type = 'deposit' THEN amount END), 0) AS pending_deposits,
         COALESCE(SUM(fee), 0) AS fees_paid
       FROM transactions WHERE user_id = $1`,
      [req.user.id],
    );
    const { rows: txRows } = await query(
      'SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 8',
      [req.user.id],
    );
    const { rows: serviceRows } = await query(
      'SELECT * FROM payment_services WHERE enabled = TRUE ORDER BY sort_order, created_at',
    );
    const unlock = await walletUnlockStatus(req.user.id, settings);
    const monetized = Boolean(req.user.monetization_verified || isAdminRole(req.user.role));
    res.json({
      wallet: {
        address: wallet.address,
        balance: wallet.balance,
        createdAt: wallet.created_at,
      },
      summary: {
        adsEarned: summaryRows[0].ads_earned,
        creatorEarned: summaryRows[0].creator_earned,
        p2pIn: summaryRows[0].p2p_in,
        p2pOut: summaryRows[0].p2p_out,
        withdrawn: summaryRows[0].withdrawn,
        pendingWithdrawals: summaryRows[0].pending_withdrawals,
        pendingDeposits: summaryRows[0].pending_deposits,
        feesPaid: summaryRows[0].fees_paid,
      },
      settings: {
        withdrawalEnabled: Boolean(settings.withdrawal_enabled),
        withdrawalMinEfy: Number(settings.withdrawal_min_efy ?? 10),
        platformFeePercent: Number(settings.platform_fee_percent),
        sandboxDeposits: config.sandboxDeposits,
        depositEnabled: Boolean(settings.deposit_enabled ?? true),
        dualOtpVerified: Boolean(req.user.dual_otp_verified),
        canWithdraw: monetized,
        canSend: monetized,
        monetized,
      },
      services: serviceRows.map(publicPaymentService),
      transactions: txRows.map(formatTx),
      unlock,
    });
  }),
);

router.get(
  '/wallet/transactions',
  requireVerified,
  h(async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = 15;
    const allowedTypes = Object.keys(typeLabels);
    const type = allowedTypes.includes(req.query.type) ? req.query.type : null;
    const params = [req.user.id];
    let where = 'user_id = $1';
    if (type) {
      params.push(type);
      where += ` AND type = $${params.length}`;
    }
    const { rows: countRows } = await query(`SELECT COUNT(*)::int AS c FROM transactions WHERE ${where}`, params);
    params.push(limit, (page - 1) * limit);
    const { rows } = await query(
      `SELECT * FROM transactions WHERE ${where}
       ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({
      items: rows.map(formatTx),
      page,
      total: Number(countRows[0].c),
      hasMore: page * limit < Number(countRows[0].c),
      types: typeLabels,
    });
  }),
);

router.post(
  '/wallet/deposit',
  requireVerified,
  h(async (req, res) => {
    await assertWalletUnlocked(req.user.id);
    const settings = await getPlatformSettings();
    if (settings.deposit_enabled === false) {
      throw new ApiError(403, 'DEPOSITS_DISABLED', 'Deposits are temporarily paused by the Earnify finance team.');
    }
    const body = z
      .object({
        amount: z.union([z.string(), z.number()]),
        serviceId: z.string().trim().min(1).max(64),
        senderAccount: z.string().trim().max(80).optional(),
        reference: z.string().trim().max(120).optional(),
      })
      .parse(req.body);
    const amount = parseAmount(body.amount, { min: '1', max: '100000' });
    const { rows: serviceRows } = await query(
      'SELECT * FROM payment_services WHERE id::text = $1 AND enabled = TRUE LIMIT 1',
      [body.serviceId],
    );
    const service = serviceRows[0];
    if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Ye payment service available nahi hai.');
    if (!service.deposit_enabled) {
      throw new ApiError(400, 'SERVICE_UNAVAILABLE', `${service.name} par deposits band hain. Doosri service chunein.`);
    }
    const accountTitle = String(service.account_title || '').trim();
    const accountNumber = String(service.account_number || '').trim();
    if (!accountTitle || !accountNumber) {
      throw new ApiError(
        400,
        'SERVICE_NOT_READY',
        `${service.name} ki account details admin ne abhi add nahi ki. Doosri service chunein ya thodi der baad try karein.`,
      );
    }
    const id = uuid();
    const meta = {
      method: service.kind,
      serviceId: service.id,
      serviceName: service.name,
      serviceAccountTitle: accountTitle,
      serviceAccountNumber: accountNumber,
      senderAccount: body.senderAccount || '',
      reference: body.reference || '',
      submittedAt: new Date().toISOString(),
    };
    const { rows } = await query(
      `INSERT INTO transactions (id, user_id, type, amount, status, note, reference_type, meta)
       VALUES ($1, $2, 'deposit', $3, 'pending', $4, 'deposit', $5)
       RETURNING *`,
      [
        id,
        req.user.id,
        amount.toFixed(8),
        `Deposit request via ${service.name} — awaiting admin approval`,
        JSON.stringify(meta),
      ],
    );
    res.status(201).json({
      request: formatTx(rows[0]),
      message: `Deposit request via ${service.name} submitted. Finance approves it before EFY is credited.`,
    });
  }),
);

router.post(
  '/wallet/send',
  requireVerified,
  h(async (req, res) => {
    await assertWalletUnlocked(req.user.id);
    const body = z
      .object({
        recipient: z.string().trim().min(3).max(80),
        amount: z.union([z.string(), z.number()]),
        note: z.string().trim().max(140).optional(),
      })
      .parse(req.body);
    const amount = parseAmount(body.amount, { min: '0.00000001', max: '1000000' });
    const recipientKey = body.recipient.replace(/^@/, '').trim();

    const result = await withTx(async (client) => {
      const { rows: userRows } = await client.query(
        'SELECT monetization_verified, role FROM users WHERE id = $1',
        [req.user.id],
      );
      if (!userRows[0]?.monetization_verified && !isAdminRole(userRows[0]?.role)) {
        throw new ApiError(
          403,
          'SEND_REQUIRES_VERIFICATION',
          'P2P send aur withdraw sirf verified (monetized) creators ke liye hain. Aap deposit use kar sakte hain.',
        );
      }
      const { rows } = await client.query(
        `SELECT u.id, u.username, w.address
         FROM users u JOIN wallets w ON w.user_id = u.id
         WHERE w.address = $1 OR u.id::text = $1 OR u.username = LOWER($1)
         LIMIT 1`,
        [recipientKey],
      );
      const target = rows[0];
      if (!target) throw new ApiError(404, 'RECIPIENT_NOT_FOUND', 'No Earnify wallet matches that address or user ID.');
      if (target.id === req.user.id) throw new ApiError(400, 'SELF_TRANSFER', 'You cannot send EFY to yourself.');
      const out = await debitWallet(client, {
        userId: req.user.id,
        amount,
        type: 'p2p_send',
        counterpartyId: target.id,
        counterpartyLabel: `@${target.username}`,
        note: body.note || `P2P transfer to @${target.username}`,
        referenceType: 'p2p',
        meta: { address: target.address },
      });
      await creditWallet(client, {
        userId: target.id,
        amount,
        type: 'p2p_receive',
        counterpartyId: req.user.id,
        counterpartyLabel: `@${req.user.username}`,
        note: body.note || `P2P transfer from @${req.user.username}`,
        referenceType: 'p2p',
        meta: { address: req.user.wallet_address },
      });
      return {
        balance: out.balance,
        transaction: out.transaction,
        recipient: { username: target.username, address: target.address },
      };
    });

    res.status(201).json({
      balance: result.balance,
      transaction: formatTx(result.transaction),
      recipient: result.recipient,
    });
  }),
);

router.post(
  '/wallet/withdraw',
  requireVerified,
  h(async (req, res) => {
    await assertWalletUnlocked(req.user.id);
    const body = z
      .object({
        amount: z.union([z.string(), z.number()]),
        serviceId: z.string().trim().min(1).max(64).optional(),
        method: z.enum(['bank', 'mobile_wallet']).optional(),
        payoutAccount: z.string().trim().max(100).optional(),
        accountTitle: z.string().trim().max(80).optional(),
      })
      .parse(req.body);
    const amount = parseAmount(body.amount, { min: '1', max: '100000' });
    if (!body.serviceId && !body.method) {
      throw new ApiError(400, 'PAYMENT_METHOD_REQUIRED', 'Withdrawal ke liye payment service chunein.');
    }
    const result = await withTx(async (client) => {
      const settings = await getPlatformSettings(client);
      const { rows: userRows } = await client.query(
        'SELECT monetization_verified, role FROM users WHERE id = $1',
        [req.user.id],
      );
      if (!userRows[0]?.monetization_verified && !isAdminRole(userRows[0]?.role)) {
        throw new ApiError(
          403,
          'WITHDRAW_REQUIRES_VERIFICATION',
          'Withdraw sirf verified (monetized) creators ke liye available hai. Aap deposit use kar sakte hain.',
        );
      }
      if (!settings.withdrawal_enabled) {
        throw new ApiError(
          403,
          'WITHDRAWALS_DISABLED',
          'Withdrawals are temporarily paused by the Earnify finance team.',
        );
      }
      const min = Number(settings.withdrawal_min_efy ?? 10);
      if (amount.lt(min)) {
        throw new ApiError(400, 'BELOW_MINIMUM', `Withdrawals unlock at a minimum of ${min} EFY.`);
      }
      let note;
      let meta;
      let serviceName = '';
      if (body.serviceId) {
        const { rows } = await client.query(
          'SELECT * FROM payment_services WHERE id::text = $1 AND enabled = TRUE LIMIT 1',
          [body.serviceId],
        );
        const service = rows[0];
        if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Ye payment service available nahi hai.');
        if (!service.withdraw_enabled) {
          throw new ApiError(400, 'SERVICE_UNAVAILABLE', `${service.name} par withdrawals band hain. Doosri service chunein.`);
        }
        const payoutAccount = String(body.payoutAccount || '').trim();
        const accountTitle = String(body.accountTitle || '').trim();
        if (payoutAccount.length < 4) {
          throw new ApiError(400, 'PAYOUT_DETAILS_REQUIRED', `Apna ${service.name} account number / IBAN likhein.`);
        }
        if (accountTitle.length < 2) {
          throw new ApiError(400, 'PAYOUT_DETAILS_REQUIRED', 'Account title likhein (jaise registered name).');
        }
        serviceName = service.name;
        note = `Withdrawal via ${service.name} — awaiting finance review`;
        meta = {
          method: service.kind,
          serviceId: service.id,
          serviceName: service.name,
          payoutAccount,
          accountTitle,
          queuedAt: new Date().toISOString(),
          minimum: min,
        };
      } else {
        note = `Withdrawal via ${body.method === 'bank' ? 'bank transfer' : 'mobile wallet'}`;
        meta = { method: body.method, queuedAt: new Date().toISOString(), minimum: min };
      }
      const out = await debitWallet(client, {
        userId: req.user.id,
        amount,
        type: 'withdrawal',
        status: 'pending',
        note,
        referenceType: 'withdrawal',
        meta,
      });
      return {
        balance: out.balance,
        transaction: out.transaction,
        message: serviceName
          ? `Withdrawal request via ${serviceName} queued for finance review.`
          : 'Withdrawal queued for finance review.',
      };
    });
    res.status(201).json({
      balance: result.balance,
      transaction: formatTx(result.transaction),
      message: result.message,
    });
  }),
);

router.post(
  '/wallet/p2p-quote',
  requireVerified,
  h(async (req, res) => {
    const body = z.object({ recipient: z.string().trim().min(3) }).parse(req.body);
    const { rows } = await query(
      `SELECT u.id, u.username, w.address
       FROM users u JOIN wallets w ON w.user_id = u.id
       WHERE w.address = $1 OR u.username = LOWER($1) LIMIT 1`,
      [body.recipient.replace(/^@/, '')],
    );
    if (!rows[0]) throw new ApiError(404, 'RECIPIENT_NOT_FOUND', 'Wallet not found.');
    res.json({ recipient: { id: rows[0].id, username: rows[0].username, address: rows[0].address } });
  }),
);

export default router;
