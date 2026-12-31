import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { config } from '../config.js';
import { assertWalletUnlocked, creditWallet, debitWallet, formatTx, getPlatformSettings, walletUnlockStatus } from '../services/economy.js';
import { ApiError, dec, h, isAdminRole, money, roundMoney, uuid } from '../utils.js';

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

function parseAmount(raw, { min = '0.01', max = '1000000', label = 'EFY' } = {}) {
  const text = String(raw ?? '').trim();
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(text)) {
    throw new ApiError(400, 'INVALID_AMOUNT', `Enter a valid ${label} amount (max 8 decimals).`);
  }
  const value = roundMoney(text);
  if (value.lt(min) || value.gt(max)) {
    throw new ApiError(400, 'INVALID_AMOUNT', `Amount must be between ${min} and ${max} ${label}.`);
  }
  return value;
}

function publicDiamondPackage(row) {
  return {
    id: row.id,
    name: row.name,
    diamonds: Number(row.diamonds),
    bonusDiamonds: Number(row.bonus_diamonds || 0),
    totalDiamonds: Number(row.diamonds) + Number(row.bonus_diamonds || 0),
    pricePkr: Number(row.price_pkr),
    priceUsd: Number(row.price_usd),
    active: row.active !== false,
    sortOrder: Number(row.sort_order || 0),
  };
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
  agency_commission: 'Agency commission',
  first_gift_bonus: 'First gift bonus',
  gift_sent: 'Gift sent',
  gift_received: 'Gift received',
  super_chat_sent: 'Super chat sent',
  super_chat_received: 'Super chat received',
  race_win: 'Gift race win',
  race_loss: 'Gift race loss',
  convert_to_diamond: 'Converted to Diamond',
  diamond_convert_in: 'Diamond conversion',
  diamond_deposit: 'Diamond recharge',
  diamond_withdrawal: 'Diamond withdrawal',
  diamond_withdrawal_refund: 'Diamond withdrawal refunded',
  diamond_gift_sent: 'Diamond gift sent',
  diamond_gift_received: 'Diamond gift received',
  diamond_admin_adjustment: 'Diamond adjustment',
};

router.get(
  '/wallet',
  requireVerified,
  h(async (req, res) => {
    const settings = await getPlatformSettings();
    const { rows: walletRows } = await query(
      'SELECT address, balance, balance_diamond, created_at FROM wallets WHERE user_id = $1',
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
         COALESCE(SUM(CASE WHEN type = 'diamond_withdrawal' THEN amount END), 0) AS diamond_withdrawn,
         COALESCE(SUM(CASE WHEN status = 'pending' AND type = 'diamond_withdrawal' THEN amount END), 0) AS diamond_pending_withdrawals,
         COALESCE(SUM(CASE WHEN status = 'pending' AND type = 'diamond_deposit' THEN amount END), 0) AS diamond_pending_deposits,
         COALESCE(SUM(CASE WHEN type = 'convert_to_diamond' THEN amount END), 0) AS gold_converted,
         COALESCE(SUM(CASE WHEN type = 'diamond_convert_in' THEN amount END), 0) AS diamonds_converted,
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
    const { rows: packageRows } = await query(
      'SELECT * FROM diamond_packages WHERE active = TRUE ORDER BY sort_order, created_at',
    );
    const unlock = await walletUnlockStatus(req.user.id, settings);
    const monetized = Boolean(req.user.monetization_verified || isAdminRole(req.user.role));
    res.json({
      wallet: {
        address: wallet.address,
        balance: wallet.balance,
        diamondBalance: wallet.balance_diamond,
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
        diamondWithdrawn: summaryRows[0].diamond_withdrawn,
        diamondPendingWithdrawals: summaryRows[0].diamond_pending_withdrawals,
        diamondPendingDeposits: summaryRows[0].diamond_pending_deposits,
        goldConverted: summaryRows[0].gold_converted,
        diamondsConverted: summaryRows[0].diamonds_converted,
        feesPaid: summaryRows[0].fees_paid,
      },
      settings: {
        withdrawalEnabled: Boolean(settings.withdrawal_enabled),
        withdrawalMinEfy: Number(settings.withdrawal_min_efy ?? 10),
        platformFeePercent: Number(settings.platform_fee_percent),
        sandboxDeposits: config.sandboxDeposits,
        depositEnabled: Boolean(settings.deposit_enabled ?? true),
        diamondEnabled: Boolean(settings.diamond_enabled ?? true),
        diamondGiftingEnabled: Boolean(settings.diamond_gifting_enabled ?? true),
        diamondConvertEnabled: Boolean(settings.diamond_convert_enabled ?? true),
        diamondConvertRate: Number(settings.diamond_convert_rate ?? 100),
        diamondConvertFeePercent: Number(settings.diamond_convert_fee_percent ?? 2),
        diamondConvertMinEfy: Number(settings.diamond_convert_min_efy ?? 100),
        diamondConvertMaxEfy: Number(settings.diamond_convert_max_efy ?? 100000),
        diamondDepositEnabled: Boolean(settings.diamond_deposit_enabled ?? true),
        diamondWithdrawalEnabled: Boolean(settings.diamond_withdrawal_enabled ?? true),
        diamondWithdrawalMin: Number(settings.diamond_withdrawal_min ?? 10),
        diamondWithdrawalFeePercent: Number(settings.diamond_withdrawal_fee_percent ?? 2),
        diamondPricePkr: Number(settings.diamond_price_pkr ?? 2.5),
        diamondPriceUsd: Number(settings.diamond_price_usd ?? 0.02),
        dualOtpVerified: Boolean(req.user.dual_otp_verified),
        canWithdraw: monetized,
        canSend: monetized,
        monetized,
      },
      diamondPackages: packageRows.map(publicDiamondPackage),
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
    if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'This payment service is not available.');
    if (!service.deposit_enabled) {
      throw new ApiError(400, 'SERVICE_UNAVAILABLE', `Deposits are closed on ${service.name}. Choose another service.`);
    }
    const accountTitle = String(service.account_title || '').trim();
    const accountNumber = String(service.account_number || '').trim();
    if (!accountTitle || !accountNumber) {
      throw new ApiError(
        400,
        'SERVICE_NOT_READY',
        `${service.name} account details have not been added by the admin yet. Choose another service or try again in a little while.`,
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
          'P2P send and withdraw are for verified (monetized) creators only. You can still use deposit.',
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
      throw new ApiError(400, 'PAYMENT_METHOD_REQUIRED', 'Choose a payment service for the withdrawal.');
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
          'Withdraw is only available to verified (monetized) creators. You can still use deposit.',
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
        if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'This payment service is not available.');
        if (!service.withdraw_enabled) {
          throw new ApiError(400, 'SERVICE_UNAVAILABLE', `Withdrawals are closed on ${service.name}. Choose another service.`);
        }
        const payoutAccount = String(body.payoutAccount || '').trim();
        const accountTitle = String(body.accountTitle || '').trim();
        if (payoutAccount.length < 4) {
          throw new ApiError(400, 'PAYOUT_DETAILS_REQUIRED', `Enter your ${service.name} account number / IBAN.`);
        }
        if (accountTitle.length < 2) {
          throw new ApiError(400, 'PAYOUT_DETAILS_REQUIRED', 'Enter the account title (as registered).');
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

router.get(
  '/wallet/diamond-packages',
  requireVerified,
  h(async (_req, res) => {
    const settings = await getPlatformSettings();
    const { rows } = await query(
      'SELECT * FROM diamond_packages WHERE active = TRUE ORDER BY sort_order, created_at',
    );
    res.json({
      packages: rows.map(publicDiamondPackage),
      settings: {
        diamondEnabled: Boolean(settings.diamond_enabled ?? true),
        diamondDepositEnabled: Boolean(settings.diamond_deposit_enabled ?? true),
        diamondConvertEnabled: Boolean(settings.diamond_convert_enabled ?? true),
        diamondConvertRate: Number(settings.diamond_convert_rate ?? 100),
        diamondConvertFeePercent: Number(settings.diamond_convert_fee_percent ?? 2),
        diamondConvertMinEfy: Number(settings.diamond_convert_min_efy ?? 100),
        diamondConvertMaxEfy: Number(settings.diamond_convert_max_efy ?? 100000),
        diamondWithdrawalEnabled: Boolean(settings.diamond_withdrawal_enabled ?? true),
        diamondWithdrawalMin: Number(settings.diamond_withdrawal_min ?? 10),
        diamondWithdrawalFeePercent: Number(settings.diamond_withdrawal_fee_percent ?? 2),
        diamondPricePkr: Number(settings.diamond_price_pkr ?? 2.5),
        diamondPriceUsd: Number(settings.diamond_price_usd ?? 0.02),
      },
    });
  }),
);

router.post(
  '/wallet/convert',
  requireVerified,
  h(async (req, res) => {
    await assertWalletUnlocked(req.user.id);
    const body = z.object({ amount: z.union([z.string(), z.number()]) }).parse(req.body);
    const result = await withTx(async (client) => {
      const settings = await getPlatformSettings(client);
      if ((settings.diamond_enabled ?? true) === false || (settings.diamond_convert_enabled ?? true) === false) {
        throw new ApiError(403, 'DIAMOND_CONVERT_DISABLED', 'Golden EFY to Diamond conversion is temporarily paused.');
      }
      const rate = Number(settings.diamond_convert_rate ?? 100);
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new ApiError(400, 'DIAMOND_RATE_INVALID', 'Diamond conversion rate is not configured by the admin.');
      }
      const feePct = Number(settings.diamond_convert_fee_percent ?? 2);
      const min = Number(settings.diamond_convert_min_efy ?? 100);
      const max = Number(settings.diamond_convert_max_efy ?? 100000);
      const gold = parseAmount(body.amount, { min: String(min), max: String(max), label: 'EFY' });
      const fee = roundMoney(gold.times(feePct).div(100));
      const netGold = roundMoney(gold.minus(fee));
      const diamonds = roundMoney(netGold.div(rate));
      if (diamonds.lte(0)) {
        throw new ApiError(400, 'AMOUNT_TOO_SMALL', 'Enter a larger EFY amount to receive at least some Diamond EFY.');
      }
      const out = await debitWallet(client, {
        userId: req.user.id,
        amount: gold.toFixed(8),
        fee: fee.toFixed(8),
        type: 'convert_to_diamond',
        currency: 'efy',
        referenceType: 'diamond_convert',
        note: `Converted ${gold.toFixed(2)} EFY to ${diamonds.toFixed(2)} Diamond EFY`,
        meta: {
          goldSpent: gold.toFixed(8),
          feeGold: fee.toFixed(8),
          netGold: netGold.toFixed(8),
          rate: rate.toString(),
          diamonds: diamonds.toFixed(8),
          targetCurrency: 'diamond',
        },
      });
      const credited = await creditWallet(client, {
        userId: req.user.id,
        amount: diamonds.toFixed(8),
        type: 'diamond_convert_in',
        currency: 'diamond',
        referenceType: 'diamond_convert',
        referenceId: out.transaction.id,
        note: `Diamond conversion from ${gold.toFixed(2)} golden EFY`,
        meta: {
          goldSpent: gold.toFixed(8),
          feeGold: fee.toFixed(8),
          rate: rate.toString(),
          sourceCurrency: 'efy',
        },
      });
      return {
        goldBalance: out.balance,
        diamondBalance: credited.balance,
        transaction: out.transaction,
        conversion: {
          goldSpent: Number(gold.toFixed(8)),
          feeGold: Number(fee.toFixed(8)),
          netGold: Number(netGold.toFixed(8)),
          rate,
          feePercent: feePct,
          diamonds: Number(diamonds.toFixed(8)),
        },
      };
    });
    res.status(201).json({
      balance: result.goldBalance,
      diamondBalance: result.diamondBalance,
      transaction: formatTx(result.transaction),
      conversion: result.conversion,
      message: `Converted to ${Number(result.conversion.diamonds).toLocaleString('en-US', { maximumFractionDigits: 8 })} Diamond EFY.`,
    });
  }),
);

router.post(
  '/wallet/diamond-recharge',
  requireVerified,
  h(async (req, res) => {
    await assertWalletUnlocked(req.user.id);
    const settings = await getPlatformSettings();
    if ((settings.diamond_enabled ?? true) === false || (settings.diamond_deposit_enabled ?? true) === false) {
      throw new ApiError(403, 'DIAMOND_DEPOSITS_DISABLED', 'Diamond recharge is temporarily paused by the Earnify finance team.');
    }
    const body = z
      .object({
        packageId: z.string().trim().min(1).max(64),
        currency: z.enum(['pkr', 'usd']).default('pkr'),
        serviceId: z.string().trim().min(1).max(64),
        senderAccount: z.string().trim().max(80).optional(),
        reference: z.string().trim().max(120).optional(),
      })
      .parse(req.body);
    const { rows: packageRows } = await query(
      'SELECT * FROM diamond_packages WHERE id::text = $1 AND active = TRUE LIMIT 1',
      [body.packageId],
    );
    const pack = packageRows[0];
    if (!pack) throw new ApiError(404, 'PACKAGE_NOT_FOUND', 'This Diamond EFY package is not available.');
    const totalDiamonds = roundMoney(dec(pack.diamonds).plus(pack.bonus_diamonds || 0));
    const price = roundMoney(body.currency === 'usd' ? pack.price_usd : pack.price_pkr);
    if (price.lte(0)) {
      throw new ApiError(400, 'PACKAGE_PRICE_MISSING', 'This package price is not configured.');
    }
    const { rows: serviceRows } = await query(
      'SELECT * FROM payment_services WHERE id::text = $1 AND enabled = TRUE LIMIT 1',
      [body.serviceId],
    );
    const service = serviceRows[0];
    if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'This payment service is not available.');
    if (!service.deposit_enabled) {
      throw new ApiError(400, 'SERVICE_UNAVAILABLE', `Payments are closed on ${service.name}. Choose another service.`);
    }
    const accountTitle = String(service.account_title || '').trim();
    const accountNumber = String(service.account_number || '').trim();
    if (!accountTitle || !accountNumber) {
      throw new ApiError(
        400,
        'SERVICE_NOT_READY',
        `${service.name} account details have not been added by the admin yet. Choose another service or try again in a little while.`,
      );
    }
    const id = uuid();
    const meta = {
      kind: 'diamond_recharge',
      packageId: pack.id,
      packageName: pack.name,
      diamonds: money(pack.diamonds),
      bonusDiamonds: money(pack.bonus_diamonds || 0),
      totalDiamonds: money(totalDiamonds),
      price: price.toFixed(2),
      priceCurrency: body.currency,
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
      `INSERT INTO transactions (id, user_id, type, currency, amount, status, note, reference_type, meta)
       VALUES ($1, $2, 'diamond_deposit', 'diamond', $3, 'pending', $4, 'diamond_deposit', $5)
       RETURNING *`,
      [
        id,
        req.user.id,
        totalDiamonds.toFixed(8),
        `Diamond recharge — ${pack.name} (${price.toFixed(2)} ${body.currency.toUpperCase()}) via ${service.name} — awaiting admin approval`,
        JSON.stringify(meta),
      ],
    );
    res.status(201).json({
      request: formatTx(rows[0]),
      message: `Diamond recharge request via ${service.name} submitted. Finance approves it before Diamond EFY is credited.`,
    });
  }),
);

router.post(
  '/wallet/diamond-withdraw',
  requireVerified,
  h(async (req, res) => {
    await assertWalletUnlocked(req.user.id);
    const body = z
      .object({
        amount: z.union([z.string(), z.number()]),
        serviceId: z.string().trim().min(1).max(64),
        payoutAccount: z.string().trim().max(100).optional(),
        accountTitle: z.string().trim().max(80).optional(),
      })
      .parse(req.body);
    const result = await withTx(async (client) => {
      const settings = await getPlatformSettings(client);
      if ((settings.diamond_enabled ?? true) === false || (settings.diamond_withdrawal_enabled ?? true) === false) {
        throw new ApiError(403, 'DIAMOND_WITHDRAWALS_DISABLED', 'Diamond withdrawals are temporarily paused by the Earnify finance team.');
      }
      const { rows: userRows } = await client.query(
        'SELECT monetization_verified, role FROM users WHERE id = $1',
        [req.user.id],
      );
      if (!userRows[0]?.monetization_verified && !isAdminRole(userRows[0]?.role)) {
        throw new ApiError(
          403,
          'WITHDRAW_REQUIRES_VERIFICATION',
          'Withdraw is only available to verified (monetized) creators. You can still convert or recharge Diamond EFY.',
        );
      }
      const min = Number(settings.diamond_withdrawal_min ?? 10);
      const amount = parseAmount(body.amount, { min: String(min), max: '1000000', label: 'Diamond EFY' });
      if (amount.lt(min)) {
        throw new ApiError(400, 'BELOW_MINIMUM', `Diamond withdrawals unlock at a minimum of ${min} Diamond EFY.`);
      }
      const feePct = Number(settings.diamond_withdrawal_fee_percent ?? 2);
      const fee = roundMoney(amount.times(feePct).div(100));
      const payout = roundMoney(amount.minus(fee));
      if (payout.lte(0)) {
        throw new ApiError(400, 'AMOUNT_TOO_SMALL', 'Withdrawal fee leaves nothing to pay out. Enter a larger amount.');
      }
      const pricePkr = Number(settings.diamond_price_pkr ?? 2.5);
      const priceUsd = Number(settings.diamond_price_usd ?? 0.02);
      const payoutPkr = roundMoney(payout.times(pricePkr));
      const payoutUsd = roundMoney(payout.times(priceUsd));
      const { rows } = await client.query(
        'SELECT * FROM payment_services WHERE id::text = $1 AND enabled = TRUE LIMIT 1',
        [body.serviceId],
      );
      const service = rows[0];
      if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'This payment service is not available.');
      if (!service.withdraw_enabled) {
        throw new ApiError(400, 'SERVICE_UNAVAILABLE', `Withdrawals are closed on ${service.name}. Choose another service.`);
      }
      const payoutAccount = String(body.payoutAccount || '').trim();
      const accountTitle = String(body.accountTitle || '').trim();
      if (payoutAccount.length < 4) {
        throw new ApiError(400, 'PAYOUT_DETAILS_REQUIRED', `Enter your ${service.name} account number / IBAN.`);
      }
      if (accountTitle.length < 2) {
        throw new ApiError(400, 'PAYOUT_DETAILS_REQUIRED', 'Enter the account title (as registered).');
      }
      const out = await debitWallet(client, {
        userId: req.user.id,
        amount: amount.toFixed(8),
        fee: fee.toFixed(8),
        type: 'diamond_withdrawal',
        currency: 'diamond',
        status: 'pending',
        referenceType: 'diamond_withdrawal',
        note: `Diamond withdrawal via ${service.name} — awaiting finance review`,
        meta: {
          method: service.kind,
          serviceId: service.id,
          serviceName: service.name,
          payoutAccount,
          accountTitle,
          feePercent: feePct,
          feeDiamond: fee.toFixed(8),
          payoutDiamond: payout.toFixed(8),
          pricePkr: pricePkr.toFixed(8),
          priceUsd: priceUsd.toFixed(8),
          payoutPkr: payoutPkr.toFixed(8),
          payoutUsd: payoutUsd.toFixed(8),
          queuedAt: new Date().toISOString(),
          minimum: min,
        },
      });
      return {
        balance: out.balance,
        transaction: out.transaction,
        payout: Number(payout.toFixed(8)),
        fee: Number(fee.toFixed(8)),
        payoutMoney: {
          pricePkr: Number(pricePkr.toFixed(8)),
          priceUsd: Number(priceUsd.toFixed(8)),
          payoutPkr: Number(payoutPkr.toFixed(2)),
          payoutUsd: Number(payoutUsd.toFixed(2)),
        },
        message: `Diamond withdrawal via ${service.name} queued for finance review.`,
      };
    });
    res.status(201).json({
      balance: result.balance,
      fee: result.fee,
      payout: result.payout,
      payoutMoney: result.payoutMoney,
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
