import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check, Gem, Plus, RefreshCw, Save, ShieldAlert, Sparkles, Trash2,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Spinner, Toggle } from './ui.jsx';
import { cx, formatEfy, formatNumber } from '../lib/format.js';

const EMPTY_GIFT_PACKAGE = {
  name: '',
  diamonds: '',
  bonusDiamonds: '0',
  pricePkr: '',
  priceUsd: '',
  sortOrder: '100',
  active: true,
};

const SETTING_KEYS = [
  'diamondEnabled',
  'diamondGiftingEnabled',
  'diamondConvertEnabled',
  'diamondConvertRate',
  'diamondConvertFeePercent',
  'diamondConvertMinEfy',
  'diamondConvertMaxEfy',
  'diamondDepositEnabled',
  'diamondWithdrawalEnabled',
  'diamondWithdrawalMin',
  'diamondWithdrawalFeePercent',
  'diamondPricePkr',
  'diamondPriceUsd',
];

const BOOL_KEYS = new Set([
  'diamondEnabled',
  'diamondGiftingEnabled',
  'diamondConvertEnabled',
  'diamondDepositEnabled',
  'diamondWithdrawalEnabled',
]);

function draftFromSettings(source) {
  const out = {};
  for (const key of SETTING_KEYS) {
    out[key] = BOOL_KEYS.has(key)
      ? Boolean(source?.[key] ?? true)
      : String(source?.[key] ?? '');
  }
  return out;
}

function ToggleRow({ label, hint, checked, onChange, disabled }) {
  return (
    <div className="field" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
      <div style={{ minWidth: 0 }}>
        <strong className="fs-11">{label}</strong>
        {hint ? <span className="fs-9 muted" style={{ display: 'block', marginTop: 3, lineHeight: 1.5 }}>{hint}</span> : null}
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  );
}

export function AdminDiamondControls({ allowed = true }) {
  const { toast } = useApp();
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState(null);
  const [packages, setPackages] = useState([]);
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState(EMPTY_GIFT_PACKAGE);
  const [editingId, setEditingId] = useState(null);
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, packagesRes] = await Promise.all([
        api.get('/admin/settings'),
        api.get('/admin/diamond-packages'),
      ]);
      const nextSettings = settingsRes.settings || {};
      setSettings(nextSettings);
      setDraft(draftFromSettings(nextSettings));
      setPackages(packagesRes.packages || []);
      setOverview(packagesRes.overview || null);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const dirtyKeys = useMemo(() => {
    if (!settings || !draft) return [];
    return SETTING_KEYS.filter((key) => {
      if (BOOL_KEYS.has(key)) return Boolean(draft[key]) !== Boolean(settings[key] ?? true);
      return String(draft[key] ?? '') !== String(settings[key] ?? '');
    });
  }, [settings, draft]);

  const setField = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  const saveSettings = async () => {
    if (!dirtyKeys.length || saving) return;
    setSaving(true);
    try {
      const patch = {};
      for (const key of dirtyKeys) {
        patch[key] = BOOL_KEYS.has(key) ? Boolean(draft[key]) : draft[key];
      }
      const res = await api.patch('/admin/settings', patch);
      const nextSettings = res.settings || {};
      setSettings(nextSettings);
      setDraft(draftFromSettings(nextSettings));
      toast('Diamond EFY controls saved.', 'success');
      const packagesRes = await api.get('/admin/diamond-packages');
      setPackages(packagesRes.packages || []);
      setOverview(packagesRes.overview || null);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const reloadPackages = async () => {
    const packagesRes = await api.get('/admin/diamond-packages');
    setPackages(packagesRes.packages || []);
    setOverview(packagesRes.overview || null);
  };

  const addPackage = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!form.name.trim()) {
      toast('Package name is required.', 'error');
      return;
    }
    const diamonds = Number(form.diamonds);
    const bonus = Number(form.bonusDiamonds || 0);
    const pricePkr = Number(form.pricePkr);
    const priceUsd = Number(form.priceUsd);
    if (!Number.isFinite(diamonds) || diamonds < 1) {
      toast('Diamonds must be at least 1.', 'error');
      return;
    }
    if (!Number.isFinite(bonus) || bonus < 0) {
      toast('Bonus diamonds cannot be negative.', 'error');
      return;
    }
    if (!Number.isFinite(pricePkr) || pricePkr < 1) {
      toast('PKR price must be at least 1.', 'error');
      return;
    }
    if (!Number.isFinite(priceUsd) || priceUsd < 0.01) {
      toast('USD price must be at least 0.01.', 'error');
      return;
    }
    setBusy('add');
    try {
      const res = await api.post('/admin/diamond-packages', {
        name: form.name.trim(),
        diamonds,
        bonusDiamonds: bonus,
        pricePkr,
        priceUsd,
        sortOrder: Number(form.sortOrder) || 100,
        active: Boolean(form.active),
      });
      setPackages((current) => [...current, res.package].sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name)));
      setForm(EMPTY_GIFT_PACKAGE);
      await reloadPackages();
      toast(`Package “${res.package.name}” added.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const startEdit = (pkg) => {
    setEditingId(pkg.id);
    setEdit({
      name: pkg.name,
      diamonds: String(pkg.diamonds),
      bonusDiamonds: String(pkg.bonusDiamonds ?? 0),
      pricePkr: String(pkg.pricePkr),
      priceUsd: String(pkg.priceUsd),
      sortOrder: String(pkg.sortOrder ?? 100),
      active: pkg.active !== false,
    });
  };

  const saveEdit = async () => {
    if (!editingId || !edit || busy) return;
    setBusy(`save:${editingId}`);
    try {
      const res = await api.patch(`/admin/diamond-packages/${editingId}`, {
        name: edit.name.trim(),
        diamonds: Number(edit.diamonds),
        bonusDiamonds: Number(edit.bonusDiamonds || 0),
        pricePkr: Number(edit.pricePkr),
        priceUsd: Number(edit.priceUsd),
        sortOrder: Number(edit.sortOrder) || 0,
        active: Boolean(edit.active),
      });
      setPackages((current) => current
        .map((item) => (item.id === editingId ? res.package : item))
        .sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name)));
      setEditingId(null);
      setEdit(null);
      await reloadPackages();
      toast(`Package “${res.package.name}” updated.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const togglePackage = async (pkg, active) => {
    if (busy) return;
    setBusy(`active:${pkg.id}`);
    try {
      const res = await api.patch(`/admin/diamond-packages/${pkg.id}`, { active });
      setPackages((current) => current.map((item) => (item.id === pkg.id ? res.package : item)));
      toast(`${pkg.name} ${active ? 'enabled' : 'hidden'} for recharge.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const removePackage = async (pkg) => {
    if (busy) return;
    if (!window.confirm(`Delete package “${pkg.name}”? Packages used in past recharges are hidden instead of deleted.`)) return;
    setBusy(`del:${pkg.id}`);
    try {
      const res = await api.delete(`/admin/diamond-packages/${pkg.id}`);
      await reloadPackages();
      toast(res.deactivated ? `“${pkg.name}” is used in past recharges, so it was hidden.` : `Package “${pkg.name}” deleted.`, res.deactivated ? 'info' : 'success');
      if (editingId === pkg.id) { setEditingId(null); setEdit(null); }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  if (loading && !settings) {
    return (
      <div className="admin-pane">
        <div className="admin-card"><div className="admin-card-body"><div className="liveadm-loading"><Spinner /> Loading Diamond EFY controls…</div></div></div>
      </div>
    );
  }

  const disabled = !allowed;
  const rate = Number(draft?.diamondConvertRate) || 0;
  const feePct = Number(draft?.diamondConvertFeePercent) || 0;

  return (
    <div className="admin-pane">
      <div className="admin-kpis">
        <div className="admin-kpi">
          <div className="top"><span className="label">Diamond liability</span><span className="icon"><Gem size={13} /></span></div>
          <div className="value">{overview ? formatEfy(overview.totalBalance) : '—'}</div>
          <div className="foot">Total Diamond EFY held in member wallets</div>
        </div>
        <div className="admin-kpi">
          <div className="top"><span className="label">Total recharged</span><span className="icon"><Sparkles size={13} /></span></div>
          <div className="value">{overview ? formatEfy(overview.totalRecharged) : '—'}</div>
          <div className="foot">Approved Diamond recharge packages</div>
        </div>
        <div className="admin-kpi">
          <div className="top"><span className="label">Total withdrawn</span><span className="icon"><Gem size={13} /></span></div>
          <div className="value">{overview ? formatEfy(overview.totalWithdrawn) : '—'}</div>
          <div className="foot">Approved Diamond payouts</div>
        </div>
        <div className="admin-kpi">
          <div className="top"><span className="label">Converted / gifted</span><span className="icon"><Sparkles size={13} /></span></div>
          <div className="value">{overview ? formatEfy(overview.totalConverted) : '—'}</div>
          <div className="foot">Gold → Diamond {overview ? `${formatEfy(overview.totalGifted)} gifted` : ''}</div>
        </div>
      </div>

      {overview && (overview.pendingDeposits.count > 0 || overview.pendingWithdrawals.count > 0) && (
        <div className="admin-banner" style={{ marginBottom: 12 }}>
          <Gem size={15} />
          <div>
            <strong>Pending Diamond requests</strong>
            <span>
              {overview.pendingDeposits.count} recharge{overview.pendingDeposits.count === 1 ? '' : 's'} ({formatEfy(overview.pendingDeposits.total)} Diamond EFY) ·
              {' '}{overview.pendingWithdrawals.count} withdrawal{overview.pendingWithdrawals.count === 1 ? '' : 's'} ({formatEfy(overview.pendingWithdrawals.total)} Diamond EFY) awaiting review in Transactions tab.
            </span>
          </div>
        </div>
      )}

      <div className="admin-card">
        <div className="admin-card-head">
          <div>
            <h3><Gem size={14} /> Diamond EFY controls</h3>
            <p className="sub">Golden EFY → Diamond conversion (one-way), gifting, recharge and withdrawal limits. Sab controls server par enforce hote hain.</p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={loading || saving}>
            {loading ? <Spinner /> : <RefreshCw size={13} />} Refresh
          </button>
        </div>
        <div className="admin-card-body col gap-12">
          <div className="form-grid">
            <ToggleRow
              label="Diamond EFY enabled"
              hint="Master switch for the whole Diamond EFY currency."
              checked={Boolean(draft?.diamondEnabled)}
              onChange={(v) => setField('diamondEnabled', v)}
              disabled={disabled}
            />
            <ToggleRow
              label="Diamond gifting in Live"
              hint="Allow diamond-priced gifts in live rooms (paid from member Diamond balance)."
              checked={Boolean(draft?.diamondGiftingEnabled)}
              onChange={(v) => setField('diamondGiftingEnabled', v)}
              disabled={disabled}
            />
            <ToggleRow
              label="Golden → Diamond conversion"
              hint="One-way conversion. Diamond → Golden is not allowed."
              checked={Boolean(draft?.diamondConvertEnabled)}
              onChange={(v) => setField('diamondConvertEnabled', v)}
              disabled={disabled}
            />
            <ToggleRow
              label="Diamond recharge (deposits)"
              hint="Show recharge packages and accept manual Diamond recharge requests."
              checked={Boolean(draft?.diamondDepositEnabled)}
              onChange={(v) => setField('diamondDepositEnabled', v)}
              disabled={disabled}
            />
            <ToggleRow
              label="Diamond withdrawals"
              hint="Manual payout requests for verified creators; reviewed by finance before payout."
              checked={Boolean(draft?.diamondWithdrawalEnabled)}
              onChange={(v) => setField('diamondWithdrawalEnabled', v)}
              disabled={disabled}
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Conversion rate <span className="hint">Golden EFY per 1 Diamond</span></label>
              <input
                type="number"
                step="0.00000001"
                min="0.00000001"
                className="input mono"
                value={draft?.diamondConvertRate ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondConvertRate', e.target.value)}
              />
              <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>
                Example: {formatEfy(rate)} golden EFY = 1 Diamond EFY.
              </span>
            </div>
            <div className="field">
              <label>Conversion fee <span className="hint">% of golden EFY spent</span></label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                className="input mono"
                value={draft?.diamondConvertFeePercent ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondConvertFeePercent', e.target.value)}
              />
              <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>
                1,000 EFY → fee {formatEfy((1000 * feePct) / 100)} EFY · net {rate > 0 ? formatEfy((1000 * (1 - feePct / 100)) / rate) : '0'} Diamond EFY
              </span>
            </div>
            <div className="field">
              <label>Minimum conversion <span className="hint">Golden EFY</span></label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="input mono"
                value={draft?.diamondConvertMinEfy ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondConvertMinEfy', e.target.value)}
              />
            </div>
            <div className="field">
              <label>Maximum conversion <span className="hint">Golden EFY</span></label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="input mono"
                value={draft?.diamondConvertMaxEfy ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondConvertMaxEfy', e.target.value)}
              />
            </div>
            <div className="field">
              <label>Minimum Diamond withdrawal</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="input mono"
                value={draft?.diamondWithdrawalMin ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondWithdrawalMin', e.target.value)}
              />
            </div>
            <div className="field">
              <label>Diamond withdrawal fee <span className="hint">%</span></label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                className="input mono"
                value={draft?.diamondWithdrawalFeePercent ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondWithdrawalFeePercent', e.target.value)}
              />
            </div>
            <div className="field">
              <label>Diamond price <span className="hint">PKR per 1 Diamond EFY</span></label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="input mono"
                value={draft?.diamondPricePkr ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondPricePkr', e.target.value)}
              />
              <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>
                Wallet converter &amp; withdrawal payout: {formatEfy(Number(draft?.diamondPricePkr) || 0)} PKR per Diamond · 100 Diamond = Rs {formatEfy((Number(draft?.diamondPricePkr) || 0) * 100)}.
              </span>
            </div>
            <div className="field">
              <label>Diamond price <span className="hint">USD per 1 Diamond EFY</span></label>
              <input
                type="number"
                step="0.0001"
                min="0.0001"
                className="input mono"
                value={draft?.diamondPriceUsd ?? ''}
                disabled={disabled}
                onChange={(e) => setField('diamondPriceUsd', e.target.value)}
              />
              <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>
                {Number(draft?.diamondPriceUsd) > 0 ? `$${(Number(draft.diamondPriceUsd) * 100).toFixed(2)} per 100 Diamond EFY.` : 'Set USD price per Diamond EFY.'}
              </span>
            </div>
          </div>
          <p className="field-note">
            Conversion aur withdrawal dono server-side recalculate hote hain. Diamond price se wallet me Diamond ↔ PKR/USD converter aur Diamond withdrawal ka fiat payout calculate hota hai. Withdrawal sirf verified (monetized) creators ke liye hai aur finance approval ke baad complete hota hai; reject par Diamond EFY refund ho jata hai.
          </p>
        </div>
      </div>

      <div className="admin-card" style={{ marginTop: 14 }}>
        <div className="admin-card-head">
          <div>
            <h3><Gem size={14} /> Recharge packages (PKR / USD)</h3>
            <p className="sub">Members Diamond EFY recharge karte waqt in packages me se choose karte hain. Price PKR ya USD me show hota hai; payment manual service + admin approval se hoti hai.</p>
          </div>
        </div>
        <div className="admin-card-body col gap-12">
          <form className="liveadm-add-grid" onSubmit={addPackage}>
            <div className="field">
              <label>Package name</label>
              <input className="input" value={form.name} onChange={(e) => setForm((c) => ({ ...c, name: e.target.value }))} placeholder="Popular" disabled={disabled} />
            </div>
            <div className="field">
              <label>Diamonds</label>
              <input className="input mono" type="number" min="1" step="1" value={form.diamonds} onChange={(e) => setForm((c) => ({ ...c, diamonds: e.target.value }))} placeholder="500" disabled={disabled} />
            </div>
            <div className="field">
              <label>Bonus diamonds</label>
              <input className="input mono" type="number" min="0" step="1" value={form.bonusDiamonds} onChange={(e) => setForm((c) => ({ ...c, bonusDiamonds: e.target.value }))} disabled={disabled} />
            </div>
            <div className="field">
              <label>Price PKR <span className="hint">Rs</span></label>
              <input className="input mono" type="number" min="1" step="1" value={form.pricePkr} onChange={(e) => setForm((c) => ({ ...c, pricePkr: e.target.value }))} placeholder="1000" disabled={disabled} />
            </div>
            <div className="field">
              <label>Price USD <span className="hint">$</span></label>
              <input className="input mono" type="number" min="0.01" step="0.01" value={form.priceUsd} onChange={(e) => setForm((c) => ({ ...c, priceUsd: e.target.value }))} placeholder="5.99" disabled={disabled} />
            </div>
            <div className="field">
              <label>Sort order</label>
              <input className="input mono" type="number" min="0" max="9999" value={form.sortOrder} onChange={(e) => setForm((c) => ({ ...c, sortOrder: e.target.value }))} disabled={disabled} />
            </div>
            <div className="field liveadm-toggle-field">
              <Toggle checked={form.active} disabled={disabled} onChange={(v) => setForm((c) => ({ ...c, active: v }))} label="Visible" />
              <button type="submit" className="btn btn-gold btn-sm" disabled={disabled || busy === 'add'}>
                {busy === 'add' ? <Spinner /> : <Plus size={13} />} Add package
              </button>
            </div>
          </form>

          <div className="admin-boost-options">
            {packages.length === 0 ? (
              <p className="field-note">No Diamond packages yet — add the first one above.</p>
            ) : packages.map((pkg) => (
              <div className={cx('admin-boost-option', pkg.active === false && 'is-off')} key={pkg.id} style={{ opacity: pkg.active === false ? 0.65 : 1 }}>
                {editingId === pkg.id && edit ? (
                  <div className="liveadm-edit-grid">
                    <div className="field">
                      <label>Name</label>
                      <input className="input" value={edit.name} onChange={(e) => setEdit((c) => ({ ...c, name: e.target.value }))} />
                    </div>
                    <div className="field">
                      <label>Diamonds</label>
                      <input className="input mono" type="number" value={edit.diamonds} onChange={(e) => setEdit((c) => ({ ...c, diamonds: e.target.value }))} />
                    </div>
                    <div className="field">
                      <label>Bonus</label>
                      <input className="input mono" type="number" value={edit.bonusDiamonds} onChange={(e) => setEdit((c) => ({ ...c, bonusDiamonds: e.target.value }))} />
                    </div>
                    <div className="field">
                      <label>Price PKR</label>
                      <input className="input mono" type="number" value={edit.pricePkr} onChange={(e) => setEdit((c) => ({ ...c, pricePkr: e.target.value }))} />
                    </div>
                    <div className="field">
                      <label>Price USD</label>
                      <input className="input mono" type="number" value={edit.priceUsd} onChange={(e) => setEdit((c) => ({ ...c, priceUsd: e.target.value }))} />
                    </div>
                    <div className="field">
                      <label>Sort order</label>
                      <input className="input mono" type="number" value={edit.sortOrder} onChange={(e) => setEdit((c) => ({ ...c, sortOrder: e.target.value }))} />
                    </div>
                    <div className="field liveadm-toggle-field">
                      <Toggle checked={Boolean(edit.active)} onChange={(v) => setEdit((c) => ({ ...c, active: v }))} label="Active" />
                    </div>
                    <div className="liveadm-edit-actions">
                      <button type="button" className="btn btn-gold btn-sm" onClick={saveEdit} disabled={Boolean(busy)}>
                        {busy === `save:${pkg.id}` ? <Spinner /> : <Save size={13} />} Save
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditingId(null); setEdit(null); }} disabled={Boolean(busy)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="field" style={{ minWidth: 0 }}>
                      <label>{pkg.name} <span className="hint">order {pkg.sortOrder}</span></label>
                      <span className="fs-10 muted">
                        {formatEfy(pkg.totalDiamonds)} Diamond EFY{pkg.bonusDiamonds > 0 ? ` (${formatEfy(pkg.diamonds)} + ${formatEfy(pkg.bonusDiamonds)} bonus)` : ''}
                        {' · '}Rs {formatEfy(pkg.pricePkr)} · ${Number(pkg.priceUsd).toFixed(2)}
                      </span>
                    </div>
                    <span className={`badge ${pkg.active !== false ? 'badge-emerald' : 'badge-muted'}`}>{pkg.active !== false ? 'Active' : 'Hidden'}</span>
                    <div className="row gap-4">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => togglePackage(pkg, !(pkg.active !== false))} disabled={disabled || Boolean(busy)}>
                        {pkg.active !== false ? 'Hide' : 'Show'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(pkg)} disabled={disabled || Boolean(busy)}>
                        Edit
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => removePackage(pkg)} disabled={disabled || Boolean(busy)}>
                        {busy === `del:${pkg.id}` ? <Spinner /> : <Trash2 size={13} />}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {dirtyKeys.length > 0 && (
        <div className="admin-save-bar">
          <span className="msg"><ShieldAlert size={14} /> <strong>{dirtyKeys.length}</strong> unsaved Diamond control{dirtyKeys.length > 1 ? 's' : ''}. Every save writes to the audit log.</span>
          <div className="actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(draftFromSettings(settings))} disabled={saving}>
              Discard
            </button>
            <button type="button" className="btn btn-gold btn-sm" onClick={saveSettings} disabled={saving || disabled}>
              {saving ? <><Spinner /> Saving…</> : <><Check size={13} /> Save Diamond controls</>}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
