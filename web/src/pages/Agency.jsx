import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BadgeCheck, Building2, Check, Clock, Edit3, Gift, HandCoins, Lock, LogOut, MessageSquare, Percent, Plus, RefreshCw, Search, Send, ShieldAlert, Sparkles, Trash2, TrendingUp, UserMinus, Users, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { EmptyState, Modal, PageHead, Spinner } from '../components/ui.jsx';
import { cx, formatDate, formatEfy, formatNumber, timeAgo } from '../lib/format.js';

const SOURCE_LABEL = { live_gift: 'Live gift', super_chat: 'Super Chat' };

function AgencyLogo({ name, size = 'md' }) {
  const letter = String(name || 'A').trim().slice(0, 1).toUpperCase() || 'A';
  return <span className={cx('ag-logo', `ag-logo-${size}`)} aria-hidden="true">{letter}</span>;
}

function VerifiedName({ name, verified }) {
  return (
    <strong>
      {name}
      {verified && <BadgeCheck size={12} className="verified-tick" />}
    </strong>
  );
}

function CommissionList({ rows, showHost = false }) {
  if (!rows?.length) {
    return (
      <EmptyState icon={HandCoins} title="No commissions yet">
        {showHost
          ? 'When your hosts receive live gifts or Super Chats, their commission will show here.'
          : 'When agency commission is taken from your live income, it will show here.'}
      </EmptyState>
    );
  }
  return (
    <ul className="ag-list">
      {rows.map((row) => (
        <li key={row.id} className="ag-row">
          {showHost ? (
            <Avatar src={row.host.avatarUrl} name={row.host.displayName} color={row.host.avatarColor} size="sm" />
          ) : (
            <span className="ag-row-icon">{row.sourceType === 'live_gift' ? <Gift size={15} /> : <MessageSquare size={15} />}</span>
          )}
          <div className="ag-row-main">
            <strong>{showHost ? row.host.displayName : SOURCE_LABEL[row.sourceType] || row.sourceType}</strong>
            <span>
              {showHost ? `@${row.host.username} · ` : ''}
              {SOURCE_LABEL[row.sourceType] || row.sourceType} · host income {formatEfy(row.hostEfy)} EFY · {row.ratePercent}%
            </span>
          </div>
          <div className={cx('ag-row-side', showHost && 'is-plus')}>
            <strong>{showHost ? '+' : '−'}{formatEfy(row.amount)} EFY</strong>
            <span>{timeAgo(row.createdAt)} ago</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function OwnerLine({ owner }) {
  return (
    <Link to={`/u/${owner.username}`} className="ag-owner-line">
      <Avatar src={owner.avatarUrl} name={owner.displayName} color={owner.avatarColor} size="xs" />
      <VerifiedName name={owner.displayName} verified={owner.verified} />
      <em>@{owner.username}</em>
    </Link>
  );
}

function StatCard({ icon: Icon, label, value, unit, hint }) {
  return (
    <div className="ag-stat">
      <span className="ag-stat-icon"><Icon size={16} /></span>
      <span className="ag-stat-label">{label}</span>
      <strong>{value}{unit && <em> {unit}</em>}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function MemberView({ data, busy, onRespond, onRemove, onConfirm }) {
  const { membership, agency, stats, commissions } = data.member;
  const owner = agency.owner;

  if (membership.status === 'pending') {
    return (
      <div className="ag-state-wrap">
        <div className="ag-state-card">
          <span className="ag-state-badge ag-state-pending"><Clock size={12} /> Request pending</span>
          <AgencyLogo name={agency.name} size="lg" />
          <h2>{agency.name}</h2>
          <OwnerLine owner={owner} />
          <p className="ag-state-text">
            Your join request is with the agency owner. Once approved, you will become an active host of <b>{agency.name}</b>
            and a {agency.commissionRate}% agency commission will be taken from your live gifts / Super Chat income.
          </p>
          <dl className="ag-mini-facts">
            <div><dt>Commission</dt><dd>{agency.commissionRate}%</dd></div>
            <div><dt>Requested</dt><dd>{timeAgo(membership.createdAt)} ago</dd></div>
            <div><dt>Join policy</dt><dd>{agency.joinPolicy === 'open' ? 'Open' : 'Approval'}</dd></div>
          </dl>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!!busy}
            onClick={() => onConfirm({
              title: 'Cancel join request?',
              text: `Your request to join ${agency.name} will be cancelled. You can request again later.`,
              confirmLabel: 'Cancel request',
              danger: true,
              onConfirm: () => onRemove(membership.id, 'Join request cancelled.'),
            })}
          >
            <X size={14} /> Cancel request
          </button>
        </div>
      </div>
    );
  }

  if (membership.status === 'invited') {
    return (
      <div className="ag-state-wrap">
        <div className="ag-state-card ag-state-invite">
          <span className="ag-state-badge ag-state-invited"><Send size={12} /> Invitation</span>
          <AgencyLogo name={agency.name} size="lg" />
          <h2>{agency.name}</h2>
          <OwnerLine owner={owner} />
          <p className="ag-state-text">
            <b>@{owner.username}</b> is inviting you to their agency. If you accept, a {agency.commissionRate}% agency commission
            will be taken from your live gifts and Super Chat income — the rest goes to your wallet as before.
          </p>
          {agency.status !== 'active' && (
            <p className="ag-warn-text"><ShieldAlert size={13} /> This agency is currently suspended — you cannot accept until it is active.</p>
          )}
          <div className="ag-state-actions">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!!busy}
              onClick={() => onConfirm({
                title: 'Decline invite?',
                text: `The invitation from ${agency.name} will be declined.`,
                confirmLabel: 'Decline',
                danger: true,
                onConfirm: () => onRespond(membership.id, 'decline'),
              })}
            >
              Decline
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!busy || agency.status !== 'active'}
              onClick={() => onRespond(membership.id, 'accept')}
            >
              {busy === `respond:${membership.id}` ? <Spinner /> : <Check size={15} />} Accept invite
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <section className={cx('ag-agency-hero', agency.status !== 'active' && 'is-suspended')}>
        <div className="ag-agency-hero-top">
          <AgencyLogo name={agency.name} size="lg" />
          <div className="ag-agency-hero-main">
            <span className="ag-hero-eyebrow">Your agency</span>
            <h2>{agency.name}</h2>
            <OwnerLine owner={owner} />
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm ag-danger-hover"
            disabled={!!busy}
            onClick={() => onConfirm({
              title: `Leave ${agency.name}?`,
              text: 'After leaving the agency, no agency commission will be taken from your live income. You can join another agency or create a new one.',
              confirmLabel: 'Leave agency',
              danger: true,
              onConfirm: () => onRemove(membership.id, 'You left the agency.'),
            })}
          >
            <LogOut size={14} /> Leave
          </button>
        </div>
        {agency.description && <p className="ag-desc">{agency.description}</p>}
        <div className="ag-chips">
          <span className="ag-chip ag-chip-gold"><Percent size={11} /> {agency.commissionRate}% commission on live income</span>
          <span className="ag-chip"><Users size={12} /> Member since {formatDate(membership.joinedAt)}</span>
          {agency.status === 'active'
            ? <span className="ag-chip ag-chip-open"><Check size={11} /> Active</span>
            : <span className="ag-chip ag-chip-danger"><ShieldAlert size={11} /> Suspended</span>}
        </div>
      </section>

      {agency.status !== 'active' && (
        <div className="ag-banner ag-banner-warn">
          <ShieldAlert size={16} />
          <div>
            <strong>Agency suspended</strong>
            <span>The admin has suspended this agency. Until it is active again, no commission will be taken from your live income.</span>
          </div>
        </div>
      )}

      <section className="ag-stats">
        <StatCard icon={TrendingUp} label="Live income" value={formatEfy(stats.hostGross)} unit="EFY" hint="Gifts + Super Chat host share" />
        <StatCard icon={HandCoins} label="Agency commission" value={formatEfy(stats.commissionPaid)} unit="EFY" hint={`${agency.commissionRate}% of live income`} />
        <StatCard icon={Sparkles} label="Your net" value={formatEfy(stats.net)} unit="EFY" hint="You receive after commission" />
        <StatCard icon={Gift} label="Income events" value={formatNumber(stats.events)} hint="Gifts and Super Chats" />
      </section>

      <section className="ag-card">
        <div className="ag-card-head">
          <div>
            <h2>Commission history</h2>
            <p>The portion of your live income taken as agency commission — you always receive the net amount.</p>
          </div>
        </div>
        <CommissionList rows={commissions} />
      </section>
    </>
  );
}

function OwnerView({ data, busy, onEdit, onClose, onRespond, onRemove, onInvite, onConfirm }) {
  const { agency, summary, requests, invites, members, commissions } = data.owner;
  const [inviteName, setInviteName] = useState('');

  const submitInvite = (event) => {
    event.preventDefault();
    const clean = inviteName.trim().replace(/^@+/, '');
    if (!clean) return;
    onInvite(clean, () => setInviteName(''));
  };

  return (
    <>
      <section className={cx('ag-agency-hero', 'ag-owner-hero', agency.status !== 'active' && 'is-suspended')}>
        <div className="ag-agency-hero-top">
          <AgencyLogo name={agency.name} size="lg" />
          <div className="ag-agency-hero-main">
            <span className="ag-hero-eyebrow">Agency owner</span>
            <h2>{agency.name}</h2>
            <div className="ag-chips ag-chips-tight">
              {agency.status === 'active'
                ? <span className="ag-chip ag-chip-open"><Check size={11} /> Active</span>
                : <span className="ag-chip ag-chip-danger"><ShieldAlert size={11} /> Suspended</span>}
              <span className="ag-chip ag-chip-gold"><Percent size={11} /> {agency.effectiveRate}% commission</span>
              <span className="ag-chip"><Lock size={11} /> {agency.joinPolicy === 'open' ? 'Open join' : 'Approval only'}</span>
            </div>
          </div>
          <div className="ag-hero-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit} disabled={!!busy}>
              <Edit3 size={14} /> Edit
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm ag-danger-hover"
              disabled={!!busy}
              onClick={() => onConfirm({
                title: `Close ${agency.name}?`,
                text: 'The agency will be closed and all active members, pending requests and invites will be removed. Your old commission history stays in your wallet, but the agency will be deleted.',
                confirmLabel: 'Close agency',
                danger: true,
                onConfirm: onClose,
              })}
            >
              <Trash2 size={14} /> Close
            </button>
          </div>
        </div>
        {agency.description
          ? <p className="ag-desc">{agency.description}</p>
          : <p className="ag-desc ag-desc-muted">No description yet — use Edit to tell hosts what your agency offers.</p>}
        {agency.effectiveRate < agency.commissionRate && (
          <p className="ag-cap-note">
            <ShieldAlert size={13} /> Because of the admin cap ({data.settings.maxCommissionPercent}%), the effective commission is {agency.effectiveRate}%.
          </p>
        )}
      </section>

      {agency.status !== 'active' && (
        <div className="ag-banner ag-banner-warn">
          <ShieldAlert size={16} />
          <div>
            <strong>Agency suspended</strong>
            <span>The admin has suspended your agency. Until it is active again, no new hosts can join or be invited, and no commission will be taken from hosts' income.</span>
          </div>
        </div>
      )}

      <section className="ag-stats">
        <StatCard icon={Users} label="Active hosts" value={formatNumber(summary.activeHosts)} hint={`${summary.pending} pending · ${summary.invited} invited`} />
        <StatCard icon={HandCoins} label="Total commission" value={formatEfy(summary.commissionTotal)} unit="EFY" hint={`From ${formatEfy(summary.hostGross)} host income`} />
        <StatCard icon={TrendingUp} label="This month" value={formatEfy(summary.commissionMonth)} unit="EFY" hint="Earned since 1st of this month" />
        <StatCard icon={Clock} label="Join requests" value={formatNumber(summary.pending)} hint="Waiting for your review" />
      </section>

      <div className="ag-two-col">
        <section className="ag-card">
          <div className="ag-card-head">
            <div>
              <h2>Join requests</h2>
              <p>Hosts who have requested to join your agency.</p>
            </div>
            {requests.length > 0 && <span className="ag-count">{requests.length}</span>}
          </div>
          {requests.length === 0 ? (
            <p className="ag-empty-line">No pending requests.</p>
          ) : (
            <ul className="ag-list">
              {requests.map((row) => (
                <li key={row.id} className="ag-row">
                  <Avatar src={row.avatarUrl} name={row.displayName} color={row.avatarColor} size="sm" />
                  <div className="ag-row-main">
                    <VerifiedName name={row.displayName} verified={row.verified} />
                    <span>@{row.username} · requested {timeAgo(row.createdAt)} ago</span>
                  </div>
                  <div className="ag-row-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!!busy}
                      onClick={() => onRespond(row.id, 'approve')}
                    >
                      {busy === `respond:${row.id}` ? <Spinner /> : <Check size={14} />} Approve
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={!!busy}
                      onClick={() => onRespond(row.id, 'reject')}
                    >
                      <X size={14} /> Reject
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="ag-card ag-invite-card">
          <div className="ag-card-head">
            <div>
              <h2>Invite a host</h2>
              <p>Invite by username — if the host accepts, they join your agency.</p>
            </div>
          </div>
          <form className="ag-invite-form" onSubmit={submitInvite}>
            <div className="ag-search ag-search-sm">
              <span className="ag-at">@</span>
              <input
                className="input"
                placeholder="username"
                value={inviteName}
                onChange={(event) => setInviteName(event.target.value)}
                maxLength={30}
                aria-label="Username to invite"
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!!busy || !inviteName.trim()}>
              {busy === 'invite' ? <Spinner /> : <Send size={14} />} Send invite
            </button>
          </form>
          {invites.length > 0 ? (
            <ul className="ag-list ag-invite-list">
              {invites.map((row) => (
                <li key={row.id} className="ag-row">
                  <Avatar src={row.avatarUrl} name={row.displayName} color={row.avatarColor} size="sm" />
                  <div className="ag-row-main">
                    <VerifiedName name={row.displayName} verified={row.verified} />
                    <span>@{row.username} · invited {timeAgo(row.createdAt)} ago</span>
                  </div>
                  <div className="ag-row-actions">
                    <span className="ag-chip"><Clock size={11} /> Waiting</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={!!busy}
                      onClick={() => onRemove(row.id, `Invite to @${row.username} cancelled.`)}
                    >
                      <X size={14} /> Cancel
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ag-empty-line">No pending invites.</p>
          )}
        </section>
      </div>

      <section className="ag-card">
        <div className="ag-card-head">
          <div>
            <h2>Hosts</h2>
            <p>Active hosts in your agency and their live income.</p>
          </div>
          <span className="ag-count">{members.length}</span>
        </div>
        {members.length === 0 ? (
          <EmptyState icon={Users} title="No active hosts yet">
            Invite hosts by username or set the join policy to “Open join” so hosts can join themselves.
          </EmptyState>
        ) : (
          <ul className="ag-list">
            {members.map((row) => (
              <li key={row.id} className="ag-row ag-member-row">
                <Avatar src={row.avatarUrl} name={row.displayName} color={row.avatarColor} size="sm" />
                <div className="ag-row-main">
                  <VerifiedName name={row.displayName} verified={row.verified} />
                  <span>@{row.username} · joined {formatDate(row.joinedAt)} · {formatNumber(row.events)} events</span>
                </div>
                <div className="ag-member-stats">
                  <span><em>{formatEfy(row.hostGross)}</em> income</span>
                  <span><em>{formatEfy(row.commission)}</em> your cut</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm ag-icon-danger"
                  title="Remove host"
                  aria-label={`Remove @${row.username}`}
                  disabled={!!busy}
                  onClick={() => onConfirm({
                    title: `Remove @${row.username}?`,
                    text: `@${row.username} will be removed from your agency. No commission will be taken from their future live income.`,
                    confirmLabel: 'Remove host',
                    danger: true,
                    onConfirm: () => onRemove(row.id, `@${row.username} removed from the agency.`),
                  })}
                >
                  <UserMinus size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ag-card">
        <div className="ag-card-head">
          <div>
            <h2>Recent commissions</h2>
            <p>On every gift or Super Chat, your commission from host income goes straight to your EFY wallet.</p>
          </div>
        </div>
        <CommissionList rows={commissions} showHost />
      </section>
    </>
  );
}

export function Agency() {
  const { toast, platform } = useApp();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState('find');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState({ name: '', description: '', commissionRate: '10', joinPolicy: 'approval' });
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', description: '', commissionRate: '10', joinPolicy: 'approval' });
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      setData(await api.get('/agency/overview'));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const maxRaw = Number(data?.settings?.maxCommissionPercent);
  const maxRate = Number.isFinite(maxRaw) ? maxRaw : 20;
  const enabled = platform?.agencyEnabled !== false && data?.settings?.enabled !== false;

  useEffect(() => {
    if (!data) return;
    const max = Number(data.settings.maxCommissionPercent);
    if (!Number.isFinite(max)) return;
    setForm((prev) => {
      const current = Number(prev.commissionRate);
      if (!Number.isFinite(current) || current > max) return { ...prev, commissionRate: String(Math.min(10, max)) };
      return prev;
    });
  }, [data]);

  const run = async (label, fn, okMessage) => {
    if (busy) return false;
    setBusy(label);
    try {
      const result = await fn();
      if (result && typeof result === 'object' && result.settings && result.role) setData(result);
      setConfirm(null);
      if (okMessage) toast(okMessage, 'success');
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    } finally {
      setBusy('');
    }
  };

  const openEdit = () => {
    const agency = data?.owner?.agency;
    if (!agency) return;
    setEditForm({
      name: agency.name,
      description: agency.description || '',
      commissionRate: String(agency.commissionRate),
      joinPolicy: agency.joinPolicy,
    });
    setEditOpen(true);
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    const rate = Number(editForm.commissionRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > maxRate) {
      toast(`Commission rate must be between 0–${maxRate}%.`, 'error');
      return;
    }
    const name = editForm.name.trim();
    if (name.length < 3) {
      toast('Agency name must be at least 3 characters.', 'error');
      return;
    }
    const ok = await run(
      'edit',
      () => api.patch('/agency/agencies/mine', {
        name,
        description: editForm.description.trim(),
        commissionRate: rate,
        joinPolicy: editForm.joinPolicy,
      }),
      'Agency updated.',
    );
    if (ok) setEditOpen(false);
  };

  const createAgency = (event) => {
    event.preventDefault();
    const rate = Number(form.commissionRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > maxRate) {
      toast(`Commission rate must be between 0–${maxRate}%.`, 'error');
      return;
    }
    const name = form.name.trim();
    if (name.length < 3) {
      toast('Agency name must be at least 3 characters.', 'error');
      return;
    }
    run(
      'create',
      () => api.post('/agency/agencies', { name, description: form.description.trim(), commissionRate: rate, joinPolicy: form.joinPolicy }),
      'Agency created — now invite hosts!',
    );
  };

  const joinAgency = (agency) => run(
    `join:${agency.id}`,
    () => api.post(`/agency/agencies/${agency.id}/join`, {}),
    agency.joinPolicy === 'open'
      ? `You joined ${agency.name}.`
      : `Join request sent to ${agency.name}.`,
  );

  const respond = (id, action) => {
    const messages = {
      approve: 'Host approved — they are now an active member of your agency.',
      reject: 'Request rejected.',
      accept: 'Agency invite accepted.',
      decline: 'Invite declined.',
    };
    run(`respond:${id}`, () => api.post(`/agency/members/${id}/respond`, { action }), messages[action]);
  };

  const removeMember = (id, message) => run(`remove:${id}`, () => api.delete(`/agency/members/${id}`), message);

  const invite = async (username, clear) => {
    const ok = await run(
      'invite',
      () => api.post('/agency/agencies/mine/invite', { username }),
      `Invite sent to @${username}.`,
    );
    if (ok) clear();
  };

  const filteredAgencies = (data?.agencies || []).filter((agency) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      agency.name.toLowerCase().includes(q)
      || agency.owner.username.toLowerCase().includes(q)
      || agency.owner.displayName.toLowerCase().includes(q)
      || (agency.description || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="page ag-page">
      <PageHead
        eyebrow={<span className="eyebrow"><Building2 size={12} /> Live Agency</span>}
        title="Live Agency"
        sub="Agencies promote hosts and earn a small commission share from their live gifts & Super Chat income."
        actions={(
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => load(true)} disabled={loading || refreshing}>
            {refreshing ? <Spinner /> : <RefreshCw size={13} />} Refresh
          </button>
        )}
      />

      {loading && !data ? (
        <div className="ag-loading"><Spinner /> Loading agency…</div>
      ) : !data ? (
        <div className="ag-card">
          <EmptyState
            icon={Building2}
            title="Could not load agency"
            action={<button type="button" className="btn btn-primary btn-sm" onClick={() => load()}>Try again</button>}
          >
            Could not fetch agency data from the server. Check your internet and try again.
          </EmptyState>
        </div>
      ) : (
        <>
          {!enabled && (
            <div className="ag-card">
              <EmptyState icon={ShieldAlert} title="Agency program paused">
                The admin has paused the agency program right now. Agencies, hosts and commissions are hidden until it is turned back on.
              </EmptyState>
            </div>
          )}

          {enabled && data.role === 'owner' && (
            <OwnerView
              data={data}
              busy={busy}
              onEdit={openEdit}
              onClose={() => run('close', () => api.delete('/agency/agencies/mine'), 'Agency closed.')}
              onRespond={respond}
              onRemove={removeMember}
              onInvite={invite}
              onConfirm={setConfirm}
            />
          )}

          {enabled && data.role === 'member' && (
            <MemberView
              data={data}
              busy={busy}
              onRespond={respond}
              onRemove={removeMember}
              onConfirm={setConfirm}
            />
          )}

          {enabled && data.role === 'none' && (
            !enabled ? (
              <div className="ag-card">
                <EmptyState icon={ShieldAlert} title="Agency program paused">
                  The admin has paused the agency program right now. When it is back on, you can join or create an agency.
                </EmptyState>
              </div>
            ) : (
              <>
                <section className="ag-hero">
                  <div className="ag-hero-copy">
                    <span className="ag-hero-tag"><Sparkles size={12} /> Grow with a team</span>
                    <h2>Agencies for hosts, commission for owners</h2>
                    <p>
                      A host joins an agency and earns from live gifts and Super Chat — the agency owner earns only a small
                      share of that income (max {maxRate}%) as commission. Hosts get promotion, guidance and support from a team.
                    </p>
                  </div>
                  <div className="ag-steps">
                    <div>
                      <span>1</span>
                      <strong>Join or create</strong>
                      <p>A host joins an agency, or a creator starts their own agency.</p>
                    </div>
                    <div>
                      <span>2</span>
                      <strong>Go live &amp; earn</strong>
                      <p>Up to {maxRate}% commission is earned from host income on every gift and Super Chat.</p>
                    </div>
                    <div>
                      <span>3</span>
                      <strong>Owner earns EFY</strong>
                      <p>Commission is credited straight to the agency owner&apos;s EFY wallet.</p>
                    </div>
                  </div>
                </section>

                <div className="lb-tabs ag-tabs" role="tablist" aria-label="Agency options">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'find'}
                    className={cx('lb-tab', tab === 'find' && 'active')}
                    onClick={() => setTab('find')}
                  >
                    <Search size={14} /> Find an agency
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'create'}
                    className={cx('lb-tab', tab === 'create' && 'active')}
                    onClick={() => setTab('create')}
                  >
                    <Plus size={14} /> Create agency
                  </button>
                </div>

                {tab === 'find' ? (
                  <>
                    <div className="ag-search">
                      <Search size={15} />
                      <input
                        className="input"
                        placeholder="Search agency name, owner or description…"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        aria-label="Search agencies"
                      />
                    </div>
                    {filteredAgencies.length === 0 ? (
                      <div className="ag-card">
                        <EmptyState
                          icon={Building2}
                          title={data.agencies.length ? 'No agency matched' : 'No agencies yet'}
                        >
                          {data.agencies.length
                            ? 'Try a different search.'
                            : 'Create the first agency and start inviting hosts.'}
                        </EmptyState>
                      </div>
                    ) : (
                      <div className="ag-grid">
                        {filteredAgencies.map((agency) => (
                          <article key={agency.id} className="ag-card ag-agency-card">
                            <header className="ag-ag-head">
                              <AgencyLogo name={agency.name} />
                              <div className="ag-ag-title">
                                <h3>{agency.name}</h3>
                                <OwnerLine owner={agency.owner} />
                              </div>
                              <span className="ag-rate-chip"><Percent size={11} /> {agency.commissionRate}%</span>
                            </header>
                            {agency.description
                              ? <p className="ag-desc">{agency.description}</p>
                              : <p className="ag-desc ag-desc-muted">This agency has not added a description yet.</p>}
                            <footer className="ag-ag-foot">
                              <div className="ag-chips">
                                <span className="ag-chip"><Users size={12} /> {formatNumber(agency.members)} host{agency.members === 1 ? '' : 's'}</span>
                                {agency.joinPolicy === 'open'
                                  ? <span className="ag-chip ag-chip-open"><Check size={11} /> Open join</span>
                                  : <span className="ag-chip"><Lock size={11} /> Approval</span>}
                              </div>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={!!busy}
                                onClick={() => joinAgency(agency)}
                              >
                                {busy === `join:${agency.id}` ? <Spinner /> : agency.joinPolicy === 'open' ? <ArrowRight size={14} /> : <Send size={13} />}
                                {agency.joinPolicy === 'open' ? 'Join now' : 'Request'}
                              </button>
                            </footer>
                          </article>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <form className="ag-card ag-form" onSubmit={createAgency}>
                    <div className="ag-card-head">
                      <div>
                        <h2><Building2 size={15} /> Create a new agency</h2>
                        <p>You will be the owner and earn commission from your hosts&apos; live income.</p>
                      </div>
                    </div>
                    <div className="ag-form-body">
                      <div className="field">
                        <label htmlFor="ag-name">Agency name</label>
                        <input
                          id="ag-name"
                          className="input"
                          maxLength={40}
                          required
                          value={form.name}
                          onChange={(event) => setForm({ ...form, name: event.target.value })}
                          placeholder="e.g. Star Creators"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="ag-desc">Description <span className="hint">optional</span></label>
                        <textarea
                          id="ag-desc"
                          className="textarea"
                          rows={3}
                          maxLength={300}
                          value={form.description}
                          onChange={(event) => setForm({ ...form, description: event.target.value })}
                          placeholder="What your agency does and how it supports hosts…"
                        />
                      </div>
                      <div className="ag-form-row">
                        <div className="field">
                          <label htmlFor="ag-rate">Commission rate (%) <span className="hint">0–{maxRate}%</span></label>
                          <input
                            id="ag-rate"
                            className="input mono"
                            type="number"
                            min="0"
                            max={maxRate}
                            step="0.5"
                            value={form.commissionRate}
                            onChange={(event) => setForm({ ...form, commissionRate: event.target.value })}
                          />
                          <p className="field-note">
                            This % of host income from every gift / Super Chat goes to your wallet. The admin allows up to {maxRate}%.
                          </p>
                        </div>
                        <div className="field">
                          <label>Join policy</label>
                          <div className="ag-seg" role="group" aria-label="Join policy">
                            <button
                              type="button"
                              className={cx('ag-seg-btn', form.joinPolicy === 'open' && 'active')}
                              onClick={() => setForm({ ...form, joinPolicy: 'open' })}
                            >
                              Open join
                            </button>
                            <button
                              type="button"
                              className={cx('ag-seg-btn', form.joinPolicy === 'approval' && 'active')}
                              onClick={() => setForm({ ...form, joinPolicy: 'approval' })}
                            >
                              Approval
                            </button>
                          </div>
                          <p className="field-note">
                            Open: any host can join directly. Approval: you approve requests or send invites by username.
                          </p>
                        </div>
                      </div>
                    </div>
                    <footer className="ag-form-foot">
                      <button type="submit" className="btn btn-primary" disabled={!!busy}>
                        {busy === 'create' ? <Spinner /> : <Plus size={15} />} Create agency
                      </button>
                    </footer>
                  </form>
                )}

                <section className="ag-faq">
                  <h3>How does an agency work?</h3>
                  <ul>
                    <li><b>Commission comes only from host live income</b> — the host share of live gifts and Super Chat. Viewers pay no extra charge.</li>
                    <li><b>The host receives the net amount</b> — for example, on a 100 EFY gift with a 10% agency rate, the host gets 90 EFY and the owner gets 10 EFY.</li>
                    <li><b>The owner&apos;s commission goes straight to their EFY wallet</b> and shows in Activity as “Agency commission”.</li>
                    <li><b>An agency owner cannot be a host in their own agency</b>, and you can join only one agency at a time.</li>
                  </ul>
                </section>
              </>
            )
          )}
        </>
      )}

      <Modal
        open={editOpen}
        onClose={() => { if (!busy) setEditOpen(false); }}
        title="Edit agency"
        subtitle="Changes apply to your hosts immediately."
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEditOpen(false)} disabled={!!busy}>Cancel</button>
            <button type="submit" form="ag-edit-form" className="btn btn-primary" disabled={!!busy}>
              {busy === 'edit' ? <Spinner /> : <Check size={15} />} Save changes
            </button>
          </>
        )}
      >
        <form id="ag-edit-form" className="ag-form-body" onSubmit={saveEdit}>
          <div className="field">
            <label htmlFor="ag-edit-name">Agency name</label>
            <input
              id="ag-edit-name"
              className="input"
              maxLength={40}
              required
              value={editForm.name}
              onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ag-edit-desc">Description</label>
            <textarea
              id="ag-edit-desc"
              className="textarea"
              rows={3}
              maxLength={300}
              value={editForm.description}
              onChange={(event) => setEditForm({ ...editForm, description: event.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ag-edit-rate">Commission rate (%) <span className="hint">0–{maxRate}%</span></label>
            <input
              id="ag-edit-rate"
              className="input mono"
              type="number"
              min="0"
              max={maxRate}
              step="0.5"
              value={editForm.commissionRate}
              onChange={(event) => setEditForm({ ...editForm, commissionRate: event.target.value })}
            />
          </div>
          <div className="field">
            <label>Join policy</label>
            <div className="ag-seg" role="group" aria-label="Join policy">
              <button
                type="button"
                className={cx('ag-seg-btn', editForm.joinPolicy === 'open' && 'active')}
                onClick={() => setEditForm({ ...editForm, joinPolicy: 'open' })}
              >
                Open join
              </button>
              <button
                type="button"
                className={cx('ag-seg-btn', editForm.joinPolicy === 'approval' && 'active')}
                onClick={() => setEditForm({ ...editForm, joinPolicy: 'approval' })}
              >
                Approval
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!confirm}
        onClose={() => { if (!busy) setConfirm(null); }}
        title={confirm?.title}
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)} disabled={!!busy}>Cancel</button>
            <button
              type="button"
              className={cx('btn', confirm?.danger ? 'btn-danger' : 'btn-primary')}
              onClick={() => confirm?.onConfirm?.()}
              disabled={!!busy}
            >
              {busy ? <Spinner /> : confirm?.confirmLabel || 'Confirm'}
            </button>
          </>
        )}
      >
        <p className="ag-confirm-text">{confirm?.text}</p>
      </Modal>
    </div>
  );
}
