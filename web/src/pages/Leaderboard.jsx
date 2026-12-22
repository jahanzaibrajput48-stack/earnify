import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Coins, Crown, Medal, RefreshCw, Trophy, UserPlus, Users } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { EmptyState, PageHead, Spinner } from '../components/ui.jsx';
import { cx, formatEfy, formatNumber } from '../lib/format.js';

const TABS = [
  {
    key: 'coins',
    label: 'Coin holders',
    icon: Coins,
    sub: 'Top 10 wallets by EFY balance',
    value: (row) => `${formatEfy(row.balance)} EFY`,
    caption: (row, index) => `#${index + 1} · wallet balance`,
  },
  {
    key: 'followers',
    label: 'Followers',
    icon: Users,
    sub: 'Top 10 creators by follower count',
    value: (row) => `${formatNumber(row.followers)} followers`,
    caption: (row, index) => `#${index + 1} · most followed`,
  },
  {
    key: 'referrals',
    label: 'Referrals',
    icon: UserPlus,
    sub: 'Top 10 members by invited friends',
    value: (row) => `${formatNumber(row.referrals)} referral${row.referrals === 1 ? '' : 's'}`,
    caption: (row) => `${formatNumber(row.completed)} completed · invite leader`,
  },
];

export function Leaderboard() {
  const { user, toast } = useApp();
  const [tab, setTab] = useState('coins');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      setData(await api.get('/leaderboard'));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const active = TABS.find((item) => item.key === tab) || TABS[0];
  const rows = data?.[tab] || [];

  return (
    <div className="page lb-page">
      <PageHead
        eyebrow={<span className="eyebrow"><Trophy size={12} /> Leaderboard</span>}
        title="Earnify leaderboard"
        sub="Top ten coin holders, most-followed creators and the strongest referrers. Rankings refresh live."
        actions={(
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => load()} disabled={loading}>
            {loading ? <Spinner /> : <RefreshCw size={13} />} Refresh
          </button>
        )}
      />

      <div className="lb-tabs" role="tablist" aria-label="Leaderboard type">
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              className={cx('lb-tab', tab === item.key && 'active')}
              onClick={() => setTab(item.key)}
            >
              <Icon size={15} /> {item.label}
            </button>
          );
        })}
      </div>

      <div className="lb-card">
        <div className="lb-card-head">
          <div>
            <h2>{active.label} · top 10</h2>
            <p>{active.sub}</p>
          </div>
          {loading && <Spinner />}
        </div>
        {!loading && rows.length === 0 ? (
          <EmptyState icon={Trophy} title="No entries yet">
            Rankings will appear as members earn coins, followers and referrals.
          </EmptyState>
        ) : (
          <ol className="lb-list">
            {rows.map((row, index) => {
              const mine = user?.id === row.id;
              return (
                <li key={row.id} className={cx('lb-row', index < 3 && `top top-${index + 1}`, mine && 'mine')}>
                  <span className={cx('lb-rank', index < 3 && 'medal')}>
                    {index === 0 ? <Crown size={15} /> : index === 1 || index === 2 ? <Medal size={14} /> : null}
                    <b>{index + 1}</b>
                  </span>
                  <Link to={mine ? '/profile' : `/u/${row.username}`} className="lb-person">
                    <Avatar src={row.avatarUrl} name={row.displayName} color={row.avatarColor} size="sm" />
                    <span className="meta">
                      <strong>
                        {row.displayName}
                        {mine && <em className="lb-you">you</em>}
                      </strong>
                      <span>@{row.username}{row.level?.name ? ` · ${row.level.name}` : ''}</span>
                    </span>
                  </Link>
                  <span className="lb-value">
                    <strong>{active.value(row)}</strong>
                    <span>{active.caption(row, index)}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
