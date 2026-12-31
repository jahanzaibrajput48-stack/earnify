import { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, Gem, Gift, Image as ImageIcon, Mic, Plus, RefreshCw, Save, Sparkles, Trash2, Upload, Video } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Spinner, Toggle } from './ui.jsx';

const ANIMATION_OPTIONS = [
  { value: 'none', label: 'None', hint: 'Simple fade, no motion' },
  { value: 'sparkle', label: 'Sparkle', hint: 'Default · twinkling glow' },
  { value: 'burst', label: 'Burst', hint: 'Big pop with warm burst' },
  { value: 'epic', label: 'Epic', hint: 'Large halo, zoom and shimmer' },
];

const TIERS = ['common', 'rare', 'epic', 'legendary'];
const EMPTY_GIFT = { code: '', name: '', emoji: '🎁', priceEfy: '', currency: 'efy', tier: 'common', animation: 'sparkle', sortOrder: '100', active: true };
const EMPTY_WALLPAPER = { key: '', label: '', emoji: '🖼️', imageUrl: '', sortOrder: '100', active: true };
const EMPTY_LENS = { key: '', label: '', emoji: '✨', description: '', cssFilter: 'none', imageUrl: '', sortOrder: '200', active: true };

function ImageField({ value, onChange, label = 'Image' }) {
  const { toast } = useApp();
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);

  const pick = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('image', file);
      const data = await api.upload('/admin/live/upload', form);
      if (!data?.url) throw new Error('Upload did not return an image URL.');
      onChange(data.url);
      toast('Image uploaded.', 'success');
    } catch (err) {
      toast(err.message || 'Image upload failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="field">
      <label>{label} <span className="hint">uploaded from this panel · JPG, PNG, WebP, GIF</span></label>
      <div className="liveadm-image-row">
        {value ? (
          <img className="liveadm-image-preview" src={value} alt="Preview" />
        ) : (
          <span className="liveadm-image-empty"><ImageIcon size={16} /></span>
        )}
        <div className="liveadm-image-actions">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              pick(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => inputRef.current?.click()} disabled={busy}>
            {busy ? <Spinner /> : <Upload size={13} />} {value ? 'Replace' : 'Upload'}
          </button>
          {value && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange('')} disabled={busy}>
              Remove
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ListRow({ children, active = true }) {
  return <div className={`liveadm-row${active ? '' : ' is-off'}`}>{children}</div>;
}

export function AdminLiveControls({ settings, can, onSettingsUpdated }) {
  const { toast } = useApp();
  const [flags, setFlags] = useState({
    liveCameraEnabled: true,
    liveMicEnabled: true,
    agencyEnabled: true,
    diamondGiftingEnabled: true,
  });
  const [flagBusy, setFlagBusy] = useState('');

  useEffect(() => {
    setFlags({
      liveCameraEnabled: settings?.liveCameraEnabled !== false,
      liveMicEnabled: settings?.liveMicEnabled !== false,
      agencyEnabled: settings?.agencyEnabled !== false,
      diamondGiftingEnabled: settings?.diamondGiftingEnabled !== false,
    });
  }, [settings]);

  const patchFlag = async (key, value) => {
    if (flagBusy) return;
    setFlagBusy(key);
    try {
      const data = await api.patch('/admin/settings', { [key]: value });
      const next = data?.settings || {};
      setFlags((current) => ({ ...current, [key]: next[key] !== undefined ? Boolean(next[key]) : value }));
      onSettingsUpdated?.(next);
      toast('Live controls updated. Audit entry written.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setFlagBusy('');
    }
  };

  return (
    <div className="admin-pane liveadm">
      <div className="admin-card">
        <div className="admin-card-head">
          <div>
            <h3><Mic size={14} /> Live permissions &amp; agency visibility</h3>
            <p className="sub">Server-enforced switches for every live room and host device.</p>
          </div>
        </div>
        <div className="admin-card-body">
          <div className="liveadm-flags">
            <div className="liveadm-flag">
              <span className="liveadm-flag-icon"><Video size={16} /></span>
              <div className="liveadm-flag-copy">
                <strong>Camera</strong>
                <span>Turn off to hide camera and flip controls. Hosts can only go live with wallpaper and voice.</span>
              </div>
              <Toggle
                checked={flags.liveCameraEnabled}
                disabled={!can('settings:phase') || flagBusy === 'liveCameraEnabled'}
                onChange={(value) => patchFlag('liveCameraEnabled', value)}
                label="Camera enabled"
                gold
              />
            </div>
            <div className="liveadm-flag">
              <span className="liveadm-flag-icon"><Mic size={16} /></span>
              <div className="liveadm-flag-copy">
                <strong>Microphone</strong>
                <span>Turn off to disable the microphone controls for hosts. Wallpaper-only live still works.</span>
              </div>
              <Toggle
                checked={flags.liveMicEnabled}
                disabled={!can('settings:phase') || flagBusy === 'liveMicEnabled'}
                onChange={(value) => patchFlag('liveMicEnabled', value)}
                label="Microphone enabled"
                gold
              />
            </div>
            <div className="liveadm-flag">
              <span className="liveadm-flag-icon"><Building2 size={16} /></span>
              <div className="liveadm-flag-copy">
                <strong>Live Agency</strong>
                <span>When off, the Agency button on Live, the menu link and the agency page content are hidden from users.</span>
              </div>
              <Toggle
                checked={flags.agencyEnabled}
                disabled={!can('settings:fees') || flagBusy === 'agencyEnabled'}
                onChange={(value) => patchFlag('agencyEnabled', value)}
                label="Live Agency enabled"
                gold
              />
            </div>
            <div className="liveadm-flag">
              <span className="liveadm-flag-icon"><Gem size={16} /></span>
              <div className="liveadm-flag-copy">
                <strong>Diamond gifts</strong>
                <span>When off, the Diamond EFY tab and Diamond gifts are hidden in every live gift store and Diamond gifting is paused. Manage Diamond gift prices, visibility and send animations below.</span>
              </div>
              <Toggle
                checked={flags.diamondGiftingEnabled}
                disabled={!can('settings:fees') || flagBusy === 'diamondGiftingEnabled'}
                onChange={(value) => patchFlag('diamondGiftingEnabled', value)}
                label="Diamond gifts enabled"
                gold
              />
            </div>
          </div>
        </div>
      </div>

      <GiftsManager can={can} />
      <LensesManager can={can} />
      <WallpapersManager can={can} />
    </div>
  );
}

function GiftsManager({ can }) {
  const { toast } = useApp();
  const allowed = can('settings:phase');
  const [gifts, setGifts] = useState([]);
  const [animations, setAnimations] = useState(ANIMATION_OPTIONS.map((a) => a.value));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState(EMPTY_GIFT);
  const [editingId, setEditingId] = useState(null);
  const [edit, setEdit] = useState(null);
  const [giftFilter, setGiftFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get('/admin/live/gifts');
      setGifts(data.gifts || []);
      if (Array.isArray(data.animations) && data.animations.length) setAnimations(data.animations);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const setFormField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const setEditField = (key, value) => setEdit((current) => ({ ...current, [key]: value }));

  const addGift = async (event) => {
    event.preventDefault();
    if (busy) return;
    const code = form.code.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_]{1,23}$/.test(code)) {
      toast('Gift code must be 2–24 lowercase letters, digits or underscores.', 'error');
      return;
    }
    if (!form.name.trim()) {
      toast('Gift name is required.', 'error');
      return;
    }
    const price = Number(form.priceEfy);
    if (!Number.isFinite(price) || price < 0.01) {
      toast(`Gift price must be at least 0.01 ${form.currency === 'diamond' ? 'Diamond EFY' : 'EFY'}.`, 'error');
      return;
    }
    setBusy('add');
    try {
      const data = await api.post('/admin/live/gifts', {
        code,
        name: form.name.trim(),
        emoji: form.emoji.trim() || '🎁',
        priceEfy: price,
        currency: form.currency === 'diamond' ? 'diamond' : 'efy',
        tier: form.tier,
        animation: form.animation,
        sortOrder: Number(form.sortOrder) || 100,
        active: Boolean(form.active),
      });
      setGifts((current) => [...current, data.gift].sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name)));
      setForm(EMPTY_GIFT);
      toast(`Gift “${data.gift.name}” added.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const startEdit = (gift) => {
    setEditingId(gift.id);
    setEdit({
      name: gift.name,
      emoji: gift.emoji,
      priceEfy: String(gift.priceEfy),
      currency: gift.currency === 'diamond' ? 'diamond' : 'efy',
      tier: gift.tier,
      animation: gift.animation || 'sparkle',
      sortOrder: String(gift.sortOrder ?? 100),
      active: gift.active !== false,
    });
  };

  const saveEdit = async () => {
    if (!editingId || busy) return;
    const price = Number(edit.priceEfy);
    if (!Number.isFinite(price) || price < 0.01) {
      toast(`Gift price must be at least 0.01 ${edit.currency === 'diamond' ? 'Diamond EFY' : 'EFY'}.`, 'error');
      return;
    }
    setBusy(`save:${editingId}`);
    try {
      const data = await api.patch(`/admin/live/gifts/${editingId}`, {
        name: edit.name.trim(),
        emoji: edit.emoji.trim() || '🎁',
        priceEfy: price,
        currency: edit.currency === 'diamond' ? 'diamond' : 'efy',
        tier: edit.tier,
        animation: edit.animation,
        sortOrder: Number(edit.sortOrder) || 0,
        active: Boolean(edit.active),
      });
      setGifts((current) => current
        .map((item) => (item.id === editingId ? data.gift : item))
        .sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name)));
      setEditingId(null);
      setEdit(null);
      toast(`Gift “${data.gift.name}” updated.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const toggleActive = async (gift, active) => {
    if (busy) return;
    setBusy(`active:${gift.id}`);
    try {
      const data = await api.patch(`/admin/live/gifts/${gift.id}`, { active });
      setGifts((current) => current.map((item) => (item.id === gift.id ? data.gift : item)));
      toast(`${gift.name} ${active ? 'enabled' : 'hidden'} in live gift tray.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const removeGift = async (gift) => {
    if (busy) return;
    if (!window.confirm(`Delete gift “${gift.name}”? Used gifts are hidden instead of deleted.`)) return;
    setBusy(`del:${gift.id}`);
    try {
      const data = await api.delete(`/admin/live/gifts/${gift.id}`);
      if (data.deactivated) {
        setGifts((current) => current.map((item) => (item.id === gift.id ? data.gift : item)));
        toast(`“${gift.name}” is used in past live gifts, so it was hidden instead of deleted.`, 'info');
      } else {
        setGifts((current) => current.filter((item) => item.id !== gift.id));
        toast(`Gift “${gift.name}” deleted.`, 'success');
      }
      if (editingId === gift.id) {
        setEditingId(null);
        setEdit(null);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const goldenCount = gifts.filter((gift) => gift.currency !== 'diamond').length;
  const diamondCount = gifts.length - goldenCount;
  const visibleGifts = gifts.filter((gift) => giftFilter === 'all' || ((gift.currency === 'diamond') === (giftFilter === 'diamond')));

  return (
    <div className="admin-card">
      <div className="admin-card-head">
        <div>
          <h3><Gift size={14} /> Live gifts, prices &amp; send animations</h3>
          <p className="sub">Create gifts, set Golden EFY or Diamond EFY prices, and choose the animation shown when someone sends them in a live room.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={loading || Boolean(busy)}>
          {loading ? <Spinner /> : <RefreshCw size={13} />} Refresh
        </button>
      </div>
      <div className="admin-card-body">
        <form className="liveadm-add-grid" onSubmit={addGift}>
          <div className="field">
            <label>Code <span className="hint">lowercase · used by server</span></label>
            <input className="input mono" value={form.code} onChange={(e) => setFormField('code', e.target.value)} placeholder="rose" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Name</label>
            <input className="input" value={form.name} onChange={(e) => setFormField('name', e.target.value)} placeholder="Rose" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Emoji</label>
            <input className="input" value={form.emoji} onChange={(e) => setFormField('emoji', e.target.value)} placeholder="🌹" maxLength={12} disabled={!allowed} />
          </div>
          <div className="field">
            <label>Currency</label>
            <select className="input" value={form.currency} onChange={(e) => setFormField('currency', e.target.value)} disabled={!allowed}>
              <option value="efy">Golden EFY</option>
              <option value="diamond">Diamond EFY</option>
            </select>
          </div>
          <div className="field">
            <label>Price <span className="hint">{form.currency === 'diamond' ? 'Diamond EFY' : 'EFY'}</span></label>
            <input className="input mono" type="number" min="0.01" step="0.01" value={form.priceEfy} onChange={(e) => setFormField('priceEfy', e.target.value)} placeholder={form.currency === 'diamond' ? '5' : '10'} disabled={!allowed} />
          </div>
          <div className="field">
            <label>Send animation</label>
            <select className="input" value={form.animation} onChange={(e) => setFormField('animation', e.target.value)} disabled={!allowed}>
              {ANIMATION_OPTIONS.filter((a) => animations.includes(a.value)).map((a) => (
                <option key={a.value} value={a.value}>{a.label} — {a.hint}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Tier</label>
            <select className="input" value={form.tier} onChange={(e) => setFormField('tier', e.target.value)} disabled={!allowed}>
              {TIERS.map((tier) => <option key={tier} value={tier}>{tier}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Sort order</label>
            <input className="input mono" type="number" min="0" max="9999" value={form.sortOrder} onChange={(e) => setFormField('sortOrder', e.target.value)} disabled={!allowed} />
          </div>
          <div className="field liveadm-toggle-field">
            <Toggle checked={form.active} disabled={!allowed} onChange={(v) => setFormField('active', v)} label="Visible in live" />
            <button type="submit" className="btn btn-gold btn-sm" disabled={!allowed || busy === 'add'}>
              {busy === 'add' ? <Spinner /> : <Plus size={13} />} Add gift
            </button>
          </div>
        </form>

        <div className="liveadm-gift-tabs" role="tablist" aria-label="Gift currency filter">
          {[['all', 'All', gifts.length], ['efy', 'Golden EFY', goldenCount], ['diamond', 'Diamond EFY', diamondCount]].map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={giftFilter === key}
              className={`liveadm-gift-tab${giftFilter === key ? ' active' : ''}`}
              onClick={() => setGiftFilter(key)}
            >
              {label} <span>{count}</span>
            </button>
          ))}
        </div>
        <div className="liveadm-list">
          {loading && !gifts.length ? (
            <div className="liveadm-loading"><Spinner /> Loading gifts…</div>
          ) : !gifts.length ? (
            <div className="liveadm-loading">No gifts yet — add the first one above.</div>
          ) : !visibleGifts.length ? (
            <div className="liveadm-loading">No {giftFilter === 'diamond' ? 'Diamond EFY' : 'Golden EFY'} gifts yet — add one above.</div>
          ) : visibleGifts.map((gift) => (
            <ListRow key={gift.id} active={gift.active !== false}>
              {editingId === gift.id && edit ? (
                <div className="liveadm-edit-grid">
                  <div className="field">
                    <label>Name</label>
                    <input className="input" value={edit.name} onChange={(e) => setEditField('name', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Emoji</label>
                    <input className="input" value={edit.emoji} maxLength={12} onChange={(e) => setEditField('emoji', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Currency</label>
                    <select className="input" value={edit.currency} onChange={(e) => setEditField('currency', e.target.value)}>
                      <option value="efy">Golden EFY</option>
                      <option value="diamond">Diamond EFY</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Price ({edit.currency === 'diamond' ? 'Diamond EFY' : 'EFY'})</label>
                    <input className="input mono" type="number" min="0.01" step="0.01" value={edit.priceEfy} onChange={(e) => setEditField('priceEfy', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Send animation</label>
                    <select className="input" value={edit.animation} onChange={(e) => setEditField('animation', e.target.value)}>
                      {ANIMATION_OPTIONS.filter((a) => animations.includes(a.value)).map((a) => (
                        <option key={a.value} value={a.value}>{a.label} — {a.hint}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Tier</label>
                    <select className="input" value={edit.tier} onChange={(e) => setEditField('tier', e.target.value)}>
                      {TIERS.map((tier) => <option key={tier} value={tier}>{tier}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>Sort order</label>
                    <input className="input mono" type="number" min="0" max="9999" value={edit.sortOrder} onChange={(e) => setEditField('sortOrder', e.target.value)} />
                  </div>
                  <div className="field liveadm-toggle-field">
                    <Toggle checked={edit.active} onChange={(v) => setEditField('active', v)} label="Visible" />
                  </div>
                  <div className="liveadm-edit-actions">
                    <button type="button" className="btn btn-gold btn-sm" onClick={saveEdit} disabled={Boolean(busy)}>
                      {busy === `save:${gift.id}` ? <Spinner /> : <Save size={13} />} Save
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditingId(null); setEdit(null); }} disabled={Boolean(busy)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="liveadm-row-emoji">{gift.emoji}</span>
                  <div className="liveadm-row-main">
                    <strong>{gift.name} <span className="liveadm-code">{gift.code}</span></strong>
                    <span>
                      {Number(gift.priceEfy).toLocaleString()} {gift.currency === 'diamond' ? 'Diamond EFY' : 'EFY'} · {gift.tier} · animation: {gift.animation || 'sparkle'} · order {gift.sortOrder}
                    </span>
                  </div>
                  <div className="liveadm-row-actions">
                    <span className={`badge ${gift.active !== false ? 'badge-emerald' : 'badge-muted'}`}>{gift.active !== false ? 'Active' : 'Hidden'}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => toggleActive(gift, !(gift.active !== false))}
                      disabled={!allowed || Boolean(busy)}
                    >
                      {gift.active !== false ? 'Hide' : 'Show'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(gift)} disabled={!allowed || Boolean(busy)}>
                      Edit
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => removeGift(gift)} disabled={!allowed || Boolean(busy)}>
                      {busy === `del:${gift.id}` ? <Spinner /> : <Trash2 size={13} />}
                    </button>
                  </div>
                </>
              )}
            </ListRow>
          ))}
        </div>
      </div>
    </div>
  );
}

function LensesManager({ can }) {
  const { toast } = useApp();
  const allowed = can('settings:phase');
  const [lenses, setLenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState(EMPTY_LENS);
  const [editingId, setEditingId] = useState(null);
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get('/admin/lenses');
      setLenses(data.lenses || []);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const setFormField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const setEditField = (key, value) => setEdit((current) => ({ ...current, [key]: value }));

  const addLens = async (event) => {
    event.preventDefault();
    if (busy) return;
    const key = form.key.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(key)) {
      toast('Lens key must be lowercase letters, digits, _ or - (2–32 chars).', 'error');
      return;
    }
    if (!form.label.trim()) {
      toast('Lens label is required.', 'error');
      return;
    }
    setBusy('add');
    try {
      const data = await api.post('/admin/lenses', {
        key,
        label: form.label.trim(),
        emoji: form.emoji.trim() || '✨',
        description: form.description.trim(),
        cssFilter: form.cssFilter.trim() || 'none',
        imageUrl: form.imageUrl || '',
        sortOrder: Number(form.sortOrder) || 200,
        active: Boolean(form.active),
      });
      setLenses((current) => [...current, data.lens].sort((a, b) => (a.sortOrder - b.sortOrder) || a.label.localeCompare(b.label)));
      setForm(EMPTY_LENS);
      toast(`Lens “${data.lens.label}” added.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const startEdit = (lens) => {
    setEditingId(lens.id);
    setEdit({
      label: lens.label,
      emoji: lens.emoji,
      description: lens.description || '',
      cssFilter: lens.cssFilter || 'none',
      imageUrl: lens.imageUrl || '',
      sortOrder: String(lens.sortOrder ?? 200),
      active: lens.active !== false,
    });
  };

  const saveEdit = async () => {
    if (!editingId || busy) return;
    setBusy(`save:${editingId}`);
    try {
      const data = await api.patch(`/admin/lenses/${editingId}`, {
        label: edit.label.trim(),
        emoji: edit.emoji.trim() || '✨',
        description: edit.description.trim(),
        cssFilter: edit.cssFilter.trim() || 'none',
        imageUrl: edit.imageUrl || '',
        sortOrder: Number(edit.sortOrder) || 0,
        active: Boolean(edit.active),
      });
      setLenses((current) => current
        .map((item) => (item.id === editingId ? data.lens : item))
        .sort((a, b) => (a.sortOrder - b.sortOrder) || a.label.localeCompare(b.label)));
      setEditingId(null);
      setEdit(null);
      toast(`Lens “${data.lens.label}” updated.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const toggleActive = async (lens, active) => {
    if (busy) return;
    setBusy(`active:${lens.id}`);
    try {
      const data = await api.patch(`/admin/lenses/${lens.id}`, { active });
      setLenses((current) => current.map((item) => (item.id === lens.id ? data.lens : item)));
      toast(`${lens.label} ${active ? 'enabled' : 'hidden'} for hosts.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const removeLens = async (lens) => {
    if (busy) return;
    if (!window.confirm(`Delete lens “${lens.label}”? Hosts using it will fall back to no lens.`)) return;
    setBusy(`del:${lens.id}`);
    try {
      await api.delete(`/admin/lenses/${lens.id}`);
      setLenses((current) => current.filter((item) => item.id !== lens.id));
      toast(`Lens “${lens.label}” deleted.`, 'success');
      if (editingId === lens.id) {
        setEditingId(null);
        setEdit(null);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="admin-card">
      <div className="admin-card-head">
        <div>
          <h3><Sparkles size={14} /> Live lenses &amp; uploads</h3>
          <p className="sub">Add lenses with an uploaded PNG/WebP overlay, or use CSS filters and built-in overlays. Uploaded images are drawn full-frame on the live canvas.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={loading || Boolean(busy)}>
          {loading ? <Spinner /> : <RefreshCw size={13} />} Refresh
        </button>
      </div>
      <div className="admin-card-body">
        <form className="liveadm-add-grid" onSubmit={addLens}>
          <div className="field">
            <label>Key</label>
            <input className="input mono" value={form.key} onChange={(e) => setFormField('key', e.target.value)} placeholder="heart-frame" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Label</label>
            <input className="input" value={form.label} onChange={(e) => setFormField('label', e.target.value)} placeholder="Heart Frame" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Emoji</label>
            <input className="input" value={form.emoji} maxLength={12} onChange={(e) => setFormField('emoji', e.target.value)} disabled={!allowed} />
          </div>
          <div className="field">
            <label>CSS filter <span className="hint">optional</span></label>
            <input className="input mono" value={form.cssFilter} onChange={(e) => setFormField('cssFilter', e.target.value)} placeholder="saturate(1.4) contrast(1.05)" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Description</label>
            <input className="input" value={form.description} onChange={(e) => setFormField('description', e.target.value)} placeholder="Shown in host lens list" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Sort order</label>
            <input className="input mono" type="number" min="0" max="9999" value={form.sortOrder} onChange={(e) => setFormField('sortOrder', e.target.value)} disabled={!allowed} />
          </div>
          <ImageField label="Lens overlay image" value={form.imageUrl} onChange={(url) => setFormField('imageUrl', url)} />
          <div className="field liveadm-toggle-field">
            <Toggle checked={form.active} disabled={!allowed} onChange={(v) => setFormField('active', v)} label="Visible to hosts" />
            <button type="submit" className="btn btn-gold btn-sm" disabled={!allowed || busy === 'add'}>
              {busy === 'add' ? <Spinner /> : <Plus size={13} />} Add lens
            </button>
          </div>
        </form>

        <div className="liveadm-list">
          {loading && !lenses.length ? (
            <div className="liveadm-loading"><Spinner /> Loading lenses…</div>
          ) : !lenses.length ? (
            <div className="liveadm-loading">No lenses yet — add the first one above.</div>
          ) : lenses.map((lens) => (
            <ListRow key={lens.id} active={lens.active !== false}>
              {editingId === lens.id && edit ? (
                <div className="liveadm-edit-grid">
                  <div className="field">
                    <label>Label</label>
                    <input className="input" value={edit.label} onChange={(e) => setEditField('label', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Emoji</label>
                    <input className="input" value={edit.emoji} maxLength={12} onChange={(e) => setEditField('emoji', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>CSS filter</label>
                    <input className="input mono" value={edit.cssFilter} onChange={(e) => setEditField('cssFilter', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Description</label>
                    <input className="input" value={edit.description} onChange={(e) => setEditField('description', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Sort order</label>
                    <input className="input mono" type="number" min="0" max="9999" value={edit.sortOrder} onChange={(e) => setEditField('sortOrder', e.target.value)} />
                  </div>
                  <div className="field liveadm-toggle-field">
                    <Toggle checked={edit.active} onChange={(v) => setEditField('active', v)} label="Visible" />
                  </div>
                  <ImageField label="Lens overlay image" value={edit.imageUrl} onChange={(url) => setEditField('imageUrl', url)} />
                  <div className="liveadm-edit-actions">
                    <button type="button" className="btn btn-gold btn-sm" onClick={saveEdit} disabled={Boolean(busy)}>
                      {busy === `save:${lens.id}` ? <Spinner /> : <Save size={13} />} Save
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditingId(null); setEdit(null); }} disabled={Boolean(busy)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="liveadm-row-emoji">
                    {lens.imageUrl ? <img className="liveadm-thumb" src={lens.imageUrl} alt="" /> : lens.emoji}
                  </span>
                  <div className="liveadm-row-main">
                    <strong>{lens.label} <span className="liveadm-code">{lens.key}</span></strong>
                    <span>
                      {lens.imageUrl ? 'uploaded image overlay' : 'no image'} · filter: {lens.cssFilter} · order {lens.sortOrder}
                      {lens.description ? ` · ${lens.description}` : ''}
                    </span>
                  </div>
                  <div className="liveadm-row-actions">
                    <span className={`badge ${lens.active !== false ? 'badge-emerald' : 'badge-muted'}`}>{lens.active !== false ? 'Active' : 'Hidden'}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => toggleActive(lens, !(lens.active !== false))}
                      disabled={!allowed || Boolean(busy)}
                    >
                      {lens.active !== false ? 'Hide' : 'Show'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(lens)} disabled={!allowed || Boolean(busy)}>
                      Edit
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => removeLens(lens)} disabled={!allowed || Boolean(busy)}>
                      {busy === `del:${lens.id}` ? <Spinner /> : <Trash2 size={13} />}
                    </button>
                  </div>
                </>
              )}
            </ListRow>
          ))}
        </div>
      </div>
    </div>
  );
}

function WallpapersManager({ can }) {
  const { toast } = useApp();
  const allowed = can('settings:phase');
  const [wallpapers, setWallpapers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState(EMPTY_WALLPAPER);
  const [editingId, setEditingId] = useState(null);
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get('/admin/live/wallpapers');
      setWallpapers(data.wallpapers || []);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const setFormField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const setEditField = (key, value) => setEdit((current) => ({ ...current, [key]: value }));

  const addWallpaper = async (event) => {
    event.preventDefault();
    if (busy) return;
    const key = form.key.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(key)) {
      toast('Wallpaper key must be lowercase letters, digits, _ or - (2–32 chars).', 'error');
      return;
    }
    if (!form.label.trim()) {
      toast('Wallpaper label is required.', 'error');
      return;
    }
    setBusy('add');
    try {
      const data = await api.post('/admin/live/wallpapers', {
        key,
        label: form.label.trim(),
        emoji: form.emoji.trim() || '🖼️',
        imageUrl: form.imageUrl || '',
        sortOrder: Number(form.sortOrder) || 100,
        active: Boolean(form.active),
      });
      setWallpapers((current) => [...current, data.wallpaper].sort((a, b) => (a.sortOrder - b.sortOrder) || a.label.localeCompare(b.label)));
      setForm(EMPTY_WALLPAPER);
      toast(`Wallpaper “${data.wallpaper.label}” added.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const startEdit = (wallpaper) => {
    setEditingId(wallpaper.id);
    setEdit({
      label: wallpaper.label,
      emoji: wallpaper.emoji,
      imageUrl: wallpaper.imageUrl || '',
      sortOrder: String(wallpaper.sortOrder ?? 100),
      active: wallpaper.active !== false,
    });
  };

  const saveEdit = async () => {
    if (!editingId || busy) return;
    setBusy(`save:${editingId}`);
    try {
      const data = await api.patch(`/admin/live/wallpapers/${editingId}`, {
        label: edit.label.trim(),
        emoji: edit.emoji.trim() || '🖼️',
        imageUrl: edit.imageUrl || '',
        sortOrder: Number(edit.sortOrder) || 0,
        active: Boolean(edit.active),
      });
      setWallpapers((current) => current
        .map((item) => (item.id === editingId ? data.wallpaper : item))
        .sort((a, b) => (a.sortOrder - b.sortOrder) || a.label.localeCompare(b.label)));
      setEditingId(null);
      setEdit(null);
      toast(`Wallpaper “${data.wallpaper.label}” updated.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const toggleActive = async (wallpaper, active) => {
    if (busy) return;
    setBusy(`active:${wallpaper.id}`);
    try {
      const data = await api.patch(`/admin/live/wallpapers/${wallpaper.id}`, { active });
      setWallpapers((current) => current.map((item) => (item.id === wallpaper.id ? data.wallpaper : item)));
      toast(`${wallpaper.label} ${active ? 'enabled' : 'hidden'} for hosts.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const removeWallpaper = async (wallpaper) => {
    if (busy) return;
    if (!window.confirm(`Delete wallpaper “${wallpaper.label}”?`)) return;
    setBusy(`del:${wallpaper.id}`);
    try {
      await api.delete(`/admin/live/wallpapers/${wallpaper.id}`);
      setWallpapers((current) => current.filter((item) => item.id !== wallpaper.id));
      toast(`Wallpaper “${wallpaper.label}” deleted.`, 'success');
      if (editingId === wallpaper.id) {
        setEditingId(null);
        setEdit(null);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="admin-card">
      <div className="admin-card-head">
        <div>
          <h3><ImageIcon size={14} /> Live wallpapers &amp; uploads</h3>
          <p className="sub">Wallpapers are shown while the camera is off. Upload an image for a custom background, or keep the built-in animated palette for the original names.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={loading || Boolean(busy)}>
          {loading ? <Spinner /> : <RefreshCw size={13} />} Refresh
        </button>
      </div>
      <div className="admin-card-body">
        <form className="liveadm-add-grid" onSubmit={addWallpaper}>
          <div className="field">
            <label>Key</label>
            <input className="input mono" value={form.key} onChange={(e) => setFormField('key', e.target.value)} placeholder="studio-gold" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Label</label>
            <input className="input" value={form.label} onChange={(e) => setFormField('label', e.target.value)} placeholder="Studio Gold" disabled={!allowed} />
          </div>
          <div className="field">
            <label>Emoji <span className="hint">used when no image</span></label>
            <input className="input" value={form.emoji} maxLength={12} onChange={(e) => setFormField('emoji', e.target.value)} disabled={!allowed} />
          </div>
          <div className="field">
            <label>Sort order</label>
            <input className="input mono" type="number" min="0" max="9999" value={form.sortOrder} onChange={(e) => setFormField('sortOrder', e.target.value)} disabled={!allowed} />
          </div>
          <ImageField label="Wallpaper image" value={form.imageUrl} onChange={(url) => setFormField('imageUrl', url)} />
          <div className="field liveadm-toggle-field">
            <Toggle checked={form.active} disabled={!allowed} onChange={(v) => setFormField('active', v)} label="Visible to hosts" />
            <button type="submit" className="btn btn-gold btn-sm" disabled={!allowed || busy === 'add'}>
              {busy === 'add' ? <Spinner /> : <Plus size={13} />} Add wallpaper
            </button>
          </div>
        </form>

        <div className="liveadm-list">
          {loading && !wallpapers.length ? (
            <div className="liveadm-loading"><Spinner /> Loading wallpapers…</div>
          ) : !wallpapers.length ? (
            <div className="liveadm-loading">No wallpapers yet — add the first one above.</div>
          ) : wallpapers.map((wallpaper) => (
            <ListRow key={wallpaper.id} active={wallpaper.active !== false}>
              {editingId === wallpaper.id && edit ? (
                <div className="liveadm-edit-grid">
                  <div className="field">
                    <label>Label</label>
                    <input className="input" value={edit.label} onChange={(e) => setEditField('label', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Emoji</label>
                    <input className="input" value={edit.emoji} maxLength={12} onChange={(e) => setEditField('emoji', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Sort order</label>
                    <input className="input mono" type="number" min="0" max="9999" value={edit.sortOrder} onChange={(e) => setEditField('sortOrder', e.target.value)} />
                  </div>
                  <div className="field liveadm-toggle-field">
                    <Toggle checked={edit.active} onChange={(v) => setEditField('active', v)} label="Visible" />
                  </div>
                  <ImageField label="Wallpaper image" value={edit.imageUrl} onChange={(url) => setEditField('imageUrl', url)} />
                  <div className="liveadm-edit-actions">
                    <button type="button" className="btn btn-gold btn-sm" onClick={saveEdit} disabled={Boolean(busy)}>
                      {busy === `save:${wallpaper.id}` ? <Spinner /> : <Save size={13} />} Save
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditingId(null); setEdit(null); }} disabled={Boolean(busy)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="liveadm-row-emoji">
                    {wallpaper.imageUrl ? <img className="liveadm-thumb" src={wallpaper.imageUrl} alt="" /> : wallpaper.emoji}
                  </span>
                  <div className="liveadm-row-main">
                    <strong>{wallpaper.label} <span className="liveadm-code">{wallpaper.key}</span></strong>
                    <span>
                      {wallpaper.imageUrl ? 'uploaded image background' : 'built-in animated gradient'} · order {wallpaper.sortOrder}
                    </span>
                  </div>
                  <div className="liveadm-row-actions">
                    <span className={`badge ${wallpaper.active !== false ? 'badge-emerald' : 'badge-muted'}`}>{wallpaper.active !== false ? 'Active' : 'Hidden'}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => toggleActive(wallpaper, !(wallpaper.active !== false))}
                      disabled={!allowed || Boolean(busy)}
                    >
                      {wallpaper.active !== false ? 'Hide' : 'Show'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(wallpaper)} disabled={!allowed || Boolean(busy)}>
                      Edit
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => removeWallpaper(wallpaper)} disabled={!allowed || Boolean(busy)}>
                      {busy === `del:${wallpaper.id}` ? <Spinner /> : <Trash2 size={13} />}
                    </button>
                  </div>
                </>
              )}
            </ListRow>
          ))}
        </div>
      </div>
    </div>
  );
}
