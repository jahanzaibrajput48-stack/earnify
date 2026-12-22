import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bookmark, Eye, Heart, Image as ImageIcon, MessageCircle, Play, RefreshCw, Repeat2,
  Rocket, Send, Sparkles, TrendingDown, TrendingUp, Users,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { EmptyState, PageHead, Skeleton } from '../components/ui.jsx';
import { cx, formatNumber, gradientFor, timeAgo } from '../lib/format.js';

const RANGES = [7, 14, 30];
const ICONS = { likes: Heart, comments: MessageCircle, reposts: Repeat2, saves: Bookmark, shares: Send };

function Delta({ current, previous }) {
  if (!previous && !current) return <span className="analytics-delta flat">—</span>;
  if (!previous) return <span className="analytics-delta up"><TrendingUp size={11} /> New</span>;
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return <span className="analytics-delta flat">0%</span>;
  return (
    <span className={cx('analytics-delta', pct > 0 ? 'up' : 'down')}>
      {pct > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />} {Math.abs(pct)}%
    </span>
  );
}

function shortDate(value) {
  const date = new Date(`${value}T12:00:00`);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function TrendChart({ series }) {
  const width = 640;
  const height = 210;
  const padX = 12;
  const padTop = 16;
  const padBottom = 16;
  const maxViews = Math.max(1, ...series.map((item) => item.views));
  const maxEngagement = Math.max(1, ...series.map((item) => item.engagement));
  const step = series.length > 1 ? (width - padX * 2) / (series.length - 1) : 0;
  const x = (index) => padX + index * step;
  const y = (value, max) => height - padBottom - (value / max) * (height - padTop - padBottom);
  const line = (key, max) => series
    .map((item, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(item[key], max).toFixed(1)}`)
    .join(' ');
  const viewsPath = line('views', maxViews);
  const engagementPath = line('engagement', maxEngagement);
  const areaPath = `${viewsPath} L ${x(series.length - 1).toFixed(1)},${height - padBottom} L ${x(0).toFixed(1)},${height - padBottom} Z`;

  return (
    <div className="analytics-chart">
      <svg viewBox={`0 0 ${width} ${height}`} className="analytics-svg" role="img" aria-label="Reach and engagement trend">
        <defs>
          <linearGradient id="analyticsReach" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--rose)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--rose)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((ratio) => (
          <line
            key={ratio}
            x1={padX}
            x2={width - padX}
            y1={padTop + ratio * (height - padTop - padBottom)}
            y2={padTop + ratio * (height - padTop - padBottom)}
            className="analytics-grid-line"
          />
        ))}
        <path d={areaPath} fill="url(#analyticsReach)" />
        <path d={viewsPath} className="analytics-line-reach" />
        <path d={engagementPath} className="analytics-line-engagement" />
        {series.length <= 15 && series.map((item, index) => (
          <circle key={item.date} cx={x(index)} cy={y(item.views, maxViews)} r="2.4" className="analytics-dot" />
        ))}
      </svg>
      <div className="analytics-axis">
        <span>{shortDate(series[0].date)}</span>
        <span>{shortDate(series[Math.floor(series.length / 2)].date)}</span>
        <span>{shortDate(series[series.length - 1].date)}</span>
      </div>
    </div>
  );
}

export function Analytics() {
  const { user, toast } = useApp();
  const [days, setDays] = useState(14);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (range = days) => {
    setLoading(true);
    try {
      setData(await api.get(`/users/me/analytics?days=${range}`));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [days, toast]);

  useEffect(() => {
    load(days);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const totals = data?.totals;
  const previous = data?.previous;
  const maxBreakdown = Math.max(1, ...(data?.breakdown || []).map((item) => item.value));

  return (
    <div className="page analytics-page">
      <PageHead
        eyebrow={<span className="eyebrow"><Sparkles size={12} /> Creator insights</span>}
        title="Analytics"
        sub="Reach, viewers, engagement and follower growth across your uploads — the numbers that control your verification requirements."
        actions={(
          <>
            <Link to="/boost" className="btn btn-primary btn-sm">
              <Rocket size={13} /> Boost
            </Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => load(days)} disabled={loading}>
              <RefreshCw size={13} /> Refresh
            </button>
          </>
        )}
      />

      <div className="analytics-identity">
        <Avatar src={user?.avatarUrl} name={user?.displayName} color={user?.avatarColor} size="md" ring />
        <div className="meta">
          <strong>{user?.displayName}</strong>
          <span>@{user?.username} · {user?.level?.name || 'Rising'} · {formatNumber(totals?.followers ?? user?.stats?.followers ?? 0)} followers</span>
        </div>
        <div className="analytics-range" role="tablist" aria-label="Analytics range">
          {RANGES.map((range) => (
            <button
              key={range}
              type="button"
              role="tab"
              aria-selected={days === range}
              className={cx(days === range && 'active')}
              onClick={() => setDays(range)}
            >
              {range}d
            </button>
          ))}
        </div>
      </div>

      {loading && !data ? (
        <div className="col gap-14">
          <div className="analytics-kpis">
            {[0, 1, 2, 3].map((index) => <Skeleton key={index} style={{ height: 96, borderRadius: 16 }} />)}
          </div>
          <Skeleton style={{ height: 280, borderRadius: 18 }} />
          <Skeleton style={{ height: 220, borderRadius: 18 }} />
        </div>
      ) : (
        <>
          <div className="analytics-kpis">
            <div className="analytics-kpi">
              <span className="label"><Users size={12} /> Reach / viewers</span>
              <strong>{formatNumber(totals?.reach || 0)}</strong>
              <div className="foot">
                <Delta current={totals?.reach || 0} previous={previous?.reach || 0} />
                <span>unique accounts</span>
              </div>
            </div>
            <div className="analytics-kpi">
              <span className="label"><Eye size={12} /> Views</span>
              <strong>{formatNumber(totals?.views || 0)}</strong>
              <div className="foot"><span>all-time plays across {formatNumber(totals?.posts || 0)} {totals?.posts === 1 ? 'upload' : 'uploads'}</span></div>
            </div>
            <div className="analytics-kpi">
              <span className="label"><Heart size={12} /> Engagement</span>
              <strong>{formatNumber(totals?.engagement || 0)}</strong>
              <div className="foot">
                <Delta current={totals?.engagement || 0} previous={previous?.engagement || 0} />
                <span>{data?.engagementRate ?? 0}% rate</span>
              </div>
            </div>
            <div className="analytics-kpi">
              <span className="label"><Sparkles size={12} /> Followers</span>
              <strong>{formatNumber(totals?.followers || 0)}</strong>
              <div className="foot">
                <span className="analytics-delta up">+{formatNumber(totals?.newFollowers || 0)}</span>
                <span>in the last {days} days</span>
              </div>
            </div>
          </div>

          <div className="analytics-split">
            <div className="card analytics-card">
              <div className="card-head">
                <div>
                  <h3>Reach &amp; engagement</h3>
                  <p className="sub">Daily unique viewers vs likes, comments, reposts and saves</p>
                </div>
                <div className="analytics-legend">
                  <span><i className="dot reach" /> Reach</span>
                  <span><i className="dot engagement" /> Engagement</span>
                </div>
              </div>
              <div className="card-body">
                <TrendChart series={data?.series || []} />
              </div>
            </div>

            <div className="card analytics-card">
              <div className="card-head">
                <div>
                  <h3>Engagement mix</h3>
                  <p className="sub">Where your interactions come from</p>
                </div>
                <span className="analytics-rate"><strong>{data?.engagementRate ?? 0}%</strong><span>rate</span></span>
              </div>
              <div className="card-body col gap-10">
                {(data?.breakdown || []).map((item) => {
                  const Icon = ICONS[item.key] || Heart;
                  return (
                    <div key={item.key} className="analytics-bd-row">
                      <span className="bd-label"><Icon size={12} /> {item.label}</span>
                      <span className="analytics-bd-track">
                        <span style={{ width: `${Math.round((item.value / maxBreakdown) * 100)}%` }} />
                      </span>
                      <strong>{formatNumber(item.value)}</strong>
                    </div>
                  );
                })}
                <p className="fs-9 muted" style={{ marginTop: 2 }}>
                  Engagement rate = interactions ÷ total views. Shares are counted from post counters.
                </p>
              </div>
            </div>
          </div>

          <div className="card analytics-card">
            <div className="card-head">
              <div>
                <h3>Top performing uploads</h3>
                <p className="sub">Sorted by views — open any post to edit or delete it</p>
              </div>
              <span className="badge badge-rose no-dot">{formatNumber(totals?.posts || 0)} {totals?.posts === 1 ? 'post' : 'posts'}</span>
            </div>
            <div className="card-body">
              {data?.topPosts?.length ? (
                <div className="analytics-posts">
                  {data.topPosts.map((post) => (
                    <Link key={post.id} to={`/p/${post.id}`} className="analytics-post-row">
                      <span className="analytics-thumb">
                        {post.thumbnailUrl
                          ? <img src={post.thumbnailUrl} alt="" loading="lazy" />
                          : post.type === 'post' && post.videoUrl
                            ? <img src={post.videoUrl} alt="" loading="lazy" />
                            : (
                              <span className="analytics-thumb-fallback" style={{ background: gradientFor(post.id) }}>
                                {post.type === 'post' ? <ImageIcon size={16} /> : <Play size={16} fill="currentColor" />}
                              </span>
                            )}
                      </span>
                      <span className="meta">
                        <strong>{post.caption || `${post.type === 'post' ? 'Photo' : 'Reel'} upload`}</strong>
                        <span className="fs-9 muted">{post.type.toUpperCase()} · {timeAgo(post.createdAt)}</span>
                      </span>
                      <span className="analytics-post-stats">
                        <span><Eye size={11} /> {formatNumber(post.views)}</span>
                        <span><Heart size={11} /> {formatNumber(post.likes)}</span>
                        <span><MessageCircle size={11} /> {formatNumber(post.comments)}</span>
                      </span>
                      <span className="analytics-er">{post.engagementRate}%</span>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={Sparkles}
                  title="No uploads to analyse yet"
                >
                  Publish a reel or photo post and reach, viewers and engagement will appear here within minutes.
                </EmptyState>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
