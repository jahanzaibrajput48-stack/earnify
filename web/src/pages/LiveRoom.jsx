import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Coins, Crown, Eye, Flame, Gift, Heart, Maximize, Mic, MicOff, Minimize, Radio, Ratio, RotateCw,
  Search, Send, SlidersHorizontal, Smartphone, Sparkles, Square, SwitchCamera, Timer, Trophy, UserMinus,
  UserPlus, Users, Volume2, Wrench, X, Zap,
} from 'lucide-react';
import { Avatar } from '../components/Avatar.jsx';
import { useApp } from '../context/AppContext.jsx';
import { api } from '../lib/api.js';
import { cx, formatNumber } from '../lib/format.js';
import { fetchLenses, findLens, getCachedLenses } from '../lib/lenses.js';
import {
  attachLiveViewer, liveSession, stopHostBroadcast, subscribeCohostStreams, subscribeRaceEvents,
} from '../lib/liveStream.js';

const CHALLENGE_PRESETS = [
  { title: 'Rose Rush', goalEfy: 50, minutes: 5, emoji: '🌹' },
  { title: 'Heart Storm', goalEfy: 200, minutes: 5, emoji: '💖' },
  { title: 'Diamond Hour', goalEfy: 500, minutes: 10, emoji: '💎' },
  { title: 'Rocket Boost', goalEfy: 1000, minutes: 15, emoji: '🚀' },
  { title: 'Crown Goal', goalEfy: 5000, minutes: 30, emoji: '👑' },
];

function timeLeft(endsAt) {
  const ms = new Date(endsAt).getTime() - Date.now();
  if (ms <= 0) return '00:00';
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function GiftFeed({ items }) {
  return (
    <div className="lr-feed" aria-live="polite">
      {items.slice(0, 2).reverse().map((gift) => (
        <div key={gift.id} className="lr-feed-item">
          <span className="lr-feed-emoji">{gift.emoji}</span>
          <span className="lr-feed-text">
            <strong>{gift.sender.displayName}</strong>
            {gift.quantity > 1 ? <em>× {gift.quantity}</em> : null} sent {gift.giftName}
          </span>
        </div>
      ))}
    </div>
  );
}

const SUPER_PRESETS = [10, 25, 50, 100, 500];
const RACE_DURATIONS = [60, 120, 180, 300, 600];

function firstName(user) {
  return (user?.displayName || user?.username || 'User').split(' ')[0];
}

function CoHostTile({ stream, fallbackUrl, user, canUnmute }) {
  const ref = useRef(null);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || !stream) return;
    el.srcObject = stream;
    if (canUnmute) {
      el.muted = false;
      const attempt = el.play?.();
      if (attempt?.then) {
        attempt.then(() => setMuted(false)).catch(() => {
          el.muted = true;
          setMuted(true);
          el.play?.().catch(() => {});
        });
      } else {
        setMuted(false);
      }
    } else {
      el.muted = true;
      setMuted(true);
      el.play?.().catch(() => {});
    }
  }, [stream, canUnmute]);

  const unmute = () => {
    const el = ref.current;
    if (!el) return;
    el.muted = false;
    const attempt = el.play?.();
    if (attempt?.then) attempt.then(() => setMuted(false)).catch(() => {});
    else setMuted(false);
  };

  let body;
  if (stream) {
    body = (
      <>
        <video ref={ref} className="lr-cohost-video" autoPlay playsInline muted={muted} />
        {muted && (
          <button type="button" className="lr-cohost-tap" onClick={unmute} aria-label={`Unmute ${user.displayName}`}>
            <Volume2 size={11} />
          </button>
        )}
      </>
    );
  } else if (fallbackUrl) {
    body = <video className="lr-cohost-video" src={fallbackUrl} muted loop playsInline autoPlay />;
  } else {
    body = (
      <div className="lr-cohost-wait">
        <Avatar src={user.avatarUrl} name={user.displayName} color={user.avatarColor} size="sm" />
        <span>Camera…</span>
      </div>
    );
  }

  return (
    <div className="lr-cohost">
      {body}
      <span className="lr-cohost-tag"><Users size={9} /> {firstName(user)}</span>
    </div>
  );
}

export function LiveRoom() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [giftOpen, setGiftOpen] = useState(false);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [lenses, setLenses] = useState(() => getCachedLenses());

  useEffect(() => {
    let alive = true;
    fetchLenses().then((list) => {
      if (alive) setLenses(list);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const [boardOpen, setBoardOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [hostStats, setHostStats] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [balance, setBalance] = useState('0');
  const [quantity, setQuantity] = useState(1);
  const [sending, setSending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [hearts, setHearts] = useState([]);
  const [likes, setLikes] = useState(0);
  const [banner, setBanner] = useState(null);
  const [custom, setCustom] = useState({ title: '', goal: '', minutes: '5' });
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [older, setOlder] = useState([]);
  const [moreOlder, setMoreOlder] = useState(true);
  const [olderLoading, setOlderLoading] = useState(false);
  const [superOpen, setSuperOpen] = useState(false);
  const [superAmount, setSuperAmount] = useState(50);
  const [superBody, setSuperBody] = useState('');
  const [collabOpen, setCollabOpen] = useState(false);
  const [inviteQuery, setInviteQuery] = useState('');
  const [inviteResults, setInviteResults] = useState([]);
  const [collabInvites, setCollabInvites] = useState([]);
  const [collabCohosts, setCollabCohosts] = useState([]);
  const [collabBusy, setCollabBusy] = useState(null);
  const [collabPulseId, setCollabPulseId] = useState(null);
  const [collabLeaving, setCollabLeaving] = useState({});
  const [collabNotice, setCollabNotice] = useState(null);
  const [hostMedia, setHostMedia] = useState({ micOn: true, facing: 'user', cameraBusy: false });
  const [viewMode, setViewMode] = useState(() => {
    try { return localStorage.getItem('earnify.liveViewMode') || 'auto'; } catch { return 'auto'; }
  });
  const [flipLandscape, setFlipLandscape] = useState(() => {
    try { return localStorage.getItem('earnify.liveFlip') === '1'; } catch { return false; }
  });
  const [sourceDims, setSourceDims] = useState({ w: 0, h: 0 });
  const [viewStats, setViewStats] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const stageRef = useRef(null);
  const hostOrientRef = useRef('');
  const hostOrientTimer = useRef(null);
  const collabPulseTimer = useRef(null);
  const collabNoticeTimer = useRef(null);
  const prevCohostList = useRef(null);
  const lastLocalLikeAt = useRef(0);
  const chatScrollRef = useRef(null);
  const stickBottom = useRef(true);
  const heartId = useRef(0);
  const mounted = useRef(true);
  const dataRef = useRef(null);
  const loadBusy = useRef(false);
  const lastPollAt = useRef(Date.now());
  const streamVideoRef = useRef(null);
  const streamCtrlRef = useRef(null);
  const [liveViewers, setLiveViewers] = useState(null);
  const [streamStatus, setStreamStatus] = useState('idle');
  const [hostWarn, setHostWarn] = useState(false);
  const [liveCohosts, setLiveCohosts] = useState([]);
  const [viewerCohosts, setViewerCohosts] = useState([]);
  const [race, setRace] = useState(null);
  const [raceResult, setRaceResult] = useState(null);
  const [raceBusy, setRaceBusy] = useState(false);
  const [raceDuration, setRaceDuration] = useState(180);
  const [raceOpponentId, setRaceOpponentId] = useState('');
  const [giftSide, setGiftSide] = useState('host');
  const [, setRaceTick] = useState(0);
  const prevRaceRef = useRef(null);
  const raceInitRef = useRef(false);

  const applyRace = useCallback((nextRace) => {
    const prev = prevRaceRef.current;
    const prevStatus = prev?.status || null;
    const nextStatus = nextRace?.status || null;
    const sameRace = (prev?.id || null) === (nextRace?.id || null);
    if (nextRace && nextStatus === 'active' && (!sameRace || prevStatus !== 'active')) {
      toast('Gift Race shuru! Viewers ab dono sides ko gift bhej sakte hain 🏁', 'info');
    }
    if (nextRace && nextStatus === 'completed' && (!sameRace || prevStatus !== 'completed')) {
      setRaceResult(nextRace);
      if (nextRace.winnerSide === 'tie' || !nextRace.winnerSide) {
        toast('Gift Race tie ho gayi — koi transfer nahi.', 'info');
      } else {
        toast(`🏆 @${nextRace.winner?.username} ne Gift Race jeeti! +${Number(nextRace.transferEfy).toFixed(2)} EFY`, 'success');
      }
    }
    prevRaceRef.current = nextRace || null;
    setRace(nextRace || null);
  }, [toast]);

  const load = useCallback(async (silent = false) => {
    if (loadBusy.current) return;
    loadBusy.current = true;
    try {
      const next = await api.get(`/live/${id}/state`, { timeoutMs: silent ? 12000 : 15000 });
      if (!mounted.current) return;
      setData(next);
      setLiveViewers(next.viewers);
      setBalance(next.balance);
      setLikes((current) => Math.max(current, Number(next.post?.liveLikes || 0)));
      const prev = dataRef.current;
      if (prev?.challenge?.status === 'active' && next.challenge?.status === 'completed') {
        setBanner({ title: next.challenge.title, goal: next.challenge.goalEfy });
        toast(`Challenge complete — ${next.challenge.title}! 🎉`, 'success');
      }
      if (!raceInitRef.current) {
        raceInitRef.current = true;
        prevRaceRef.current = next.race || null;
        setRace(next.race || null);
      } else {
        applyRace(next.race || null);
      }
      dataRef.current = next;      setError(null);
    } catch (err) {
      if (!mounted.current) return;
      if (!silent || !dataRef.current) setError(err);
    } finally {
      loadBusy.current = false;
    }
  }, [id, toast, applyRace]);

  useEffect(() => {
    mounted.current = true;
    load();
    // Viewers get chat, gifts, challenges and viewer counts pushed over the live
    // WebSocket, so the state poll is only a slow safety net. Hosts keep a faster
    // poll for wallet/top-supporter panels.
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const interval = dataRef.current?.isHost ? 2500 : 7000;
      if (Date.now() - lastPollAt.current < interval) return;
      lastPollAt.current = Date.now();
      load(true);
    }, 1000);
    api.get('/live/gifts').then((res) => {
      if (mounted.current) setCatalog(res.items || []);
    }).catch(() => {});
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    const video = streamVideoRef.current;
    if (!video || !data) return undefined;
    if (data.post?.videoUrl || data.liveEnded) return undefined;
    if (data.isHost) {
      if (liveSession.active && liveSession.postId === String(id) && liveSession.stream) {
        video.srcObject = liveSession.stream;
        video.play?.().catch(() => {});
        setStreamStatus('hosting');
      } else {
        setStreamStatus('host-no-camera');
      }
      return () => {
        try { video.srcObject = null; } catch { /* ignore */ }
      };
    }
    setStreamStatus('connecting');
    const controller = attachLiveViewer(video, String(id), (status) => {
      if (mounted.current) setStreamStatus(status);
    }, {
      onRace: (nextRace) => {
        if (mounted.current) applyRace(nextRace);
      },
      onCohosts: (list) => {
        if (mounted.current) setViewerCohosts(list);
      },
      onLike: (count) => {
        if (!mounted.current) return;
        setLikes((current) => Math.max(current, count));
        if (Date.now() - lastLocalLikeAt.current > 700) spawnHearts();
      },
      onViewers: (count) => {
        if (mounted.current) setLiveViewers(count);
      },
      onChallenge: (challenge) => {
        if (!mounted.current) return;
        setData((current) => (current ? { ...current, challenge } : current));
      },
      onMessage: (message) => {
        if (!mounted.current || !message?.id) return;
        setData((current) => {
          if (!current) return current;
          const messages = current.messages || [];
          if (messages.some((m) => m.id === message.id)) return current;
          const nextMessages = [...messages, message].slice(-80);
          const next = { ...current, messages: nextMessages };
          if (message.kind === 'super') {
            const pins = current.superChats || [];
            if (!pins.some((m) => m.id === message.id)) {
              next.superChats = [message, ...pins].slice(0, 3);
            }
          }
          return next;
        });
      },
      onGift: (gift) => {
        if (!mounted.current || !gift?.id) return;
        setData((current) => {
          if (!current) return current;
          const gifts = current.gifts || [];
          if (gifts.some((g) => g.id === gift.id)) return current;
          const amount = Number(gift.priceEfy) || 0;
          const challenge = current.challenge?.status === 'active'
            ? { ...current.challenge, progressEfy: Number(current.challenge.progressEfy || 0) + amount }
            : current.challenge;
          return {
            ...current,
            gifts: [gift, ...gifts].slice(0, 30),
            totals: {
              count: Number(current.totals?.count || 0) + 1,
              efy: Number(current.totals?.efy || 0) + amount,
            },
            challenge,
          };
        });
      },
      onStats: (stats) => {
        if (mounted.current) setViewStats(stats);
      },
    });
    streamCtrlRef.current = controller;
    return () => {
      streamCtrlRef.current = null;
      setViewerCohosts([]);
      setViewStats(null);
      setLiveViewers(null);
      try { controller?.cleanup?.(); } catch { /* ignore */ }
    };
  }, [id, data?.post?.id, data?.post?.videoUrl, data?.isHost, data?.liveEnded, applyRace]);

  // Track the real video frame dimensions (host rotation / camera switch changes
  // them). Viewers use this for the vertical/landscape toggle, and the host gets
  // a fresh recorder session when the phone is rotated so the new orientation
  // reaches viewers as a clean stream restart.
  useEffect(() => {
    const video = streamVideoRef.current;
    if (!video || !data) return undefined;
    const read = () => {
      if (!mounted.current) return;
      const w = video.videoWidth || 0;
      const h = video.videoHeight || 0;
      if (!w || !h) return;
      setSourceDims((cur) => (cur.w === w && cur.h === h ? cur : { w, h }));
      const current = dataRef.current;
      if (current?.isHost && liveSession.active && liveSession.postId === String(id)) {
        const orient = w > h ? 'landscape' : 'portrait';
        const prev = hostOrientRef.current;
        hostOrientRef.current = orient;
        if (prev && prev !== orient) {
          if (hostOrientTimer.current) window.clearTimeout(hostOrientTimer.current);
          hostOrientTimer.current = window.setTimeout(() => {
            hostOrientTimer.current = null;
            try { liveSession.restartHostStream?.(); } catch { /* ignore */ }
          }, 700);
        }
      }
    };
    read();
    video.addEventListener('loadedmetadata', read);
    video.addEventListener('resize', read);
    return () => {
      video.removeEventListener('loadedmetadata', read);
      video.removeEventListener('resize', read);
    };
  }, [id, data?.post?.id, data?.post?.videoUrl, data?.liveEnded, data?.isHost]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);

  useEffect(() => {
    if (!data?.isHost || data.liveEnded || data.streaming) {
      setHostWarn(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setHostWarn(true), 6000);
    return () => window.clearTimeout(timer);
  }, [data?.isHost, data?.liveEnded, data?.streaming]);

  useEffect(() => {
    if (!data?.isHost || data.post?.videoUrl) return undefined;
    const offCohosts = subscribeCohostStreams((list) => {
      if (mounted.current) setLiveCohosts(list);
    });
    const offRace = subscribeRaceEvents((nextRace) => {
      if (mounted.current) applyRace(nextRace);
    });
    const likeHandler = (count) => {
      if (!mounted.current) return;
      setLikes((current) => Math.max(current, count));
      spawnHearts();
    };
    liveSession.onLike = likeHandler;
    return () => {
      offCohosts();
      offRace();
      if (liveSession.onLike === likeHandler) liveSession.onLike = null;
    };
  }, [data?.isHost, data?.post?.videoUrl, applyRace]);

  useEffect(() => {
    if (!data?.isHost || data?.post?.videoUrl || data?.liveEnded) return undefined;
    try { setHostMedia((m) => ({ ...m, ...(liveSession.getHostMedia?.() || {}) })); } catch { /* ignore */ }
    const reattach = () => {
      const video = streamVideoRef.current;
      if (video && liveSession.stream) {
        try { video.srcObject = liveSession.stream; video.play?.().catch(() => {}); } catch { /* ignore */ }
      }
      try { setHostMedia((m) => ({ ...m, ...(liveSession.getHostMedia?.() || {}) })); } catch { /* ignore */ }
    };
    window.addEventListener('earnify:host-stream', reattach);
    return () => window.removeEventListener('earnify:host-stream', reattach);
  }, [data?.isHost, data?.post?.videoUrl, data?.liveEnded]);

  useEffect(() => {
    if (race?.status !== 'active') return undefined;
    const timer = window.setInterval(() => setRaceTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [race?.status, race?.id]);

  function spawnHearts(count = 3) {
    const batch = Array.from({ length: count }, () => ({
      id: ++heartId.current,
      left: 14 + Math.round(Math.random() * 70),
      delay: Math.round(Math.random() * 300),
    }));
    setHearts((current) => [...current.slice(-16), ...batch]);
    window.setTimeout(() => {
      setHearts((current) => current.filter((h) => !batch.some((b) => b.id === h.id)));
    }, 1900);
  }

  const toggleHostMic = () => {
    const next = liveSession.toggleHostMic?.();
    if (next === undefined) return;
    setHostMedia((m) => ({ ...m, micOn: Boolean(next) }));
  };

  const switchHostCamera = async () => {
    if (hostMedia.cameraBusy || !liveSession.switchHostCamera) return;
    setHostMedia((m) => ({ ...m, cameraBusy: true }));
    try {
      const facing = await liveSession.switchHostCamera();
      if (facing) {
        setHostMedia((m) => ({ ...m, facing, cameraBusy: false }));
        toast(facing === 'environment' ? 'Back camera on' : 'Front camera on', 'info');
      } else {
        setHostMedia((m) => ({ ...m, cameraBusy: false }));
      }
    } catch (err) {
      setHostMedia((m) => ({ ...m, cameraBusy: false }));
      toast(err?.message || 'Camera switch nahi ho saka', 'error');
    }
  };

  const sendLike = () => {
    if (data?.liveEnded) return;
    lastLocalLikeAt.current = Date.now();
    spawnHearts();
    setLikes((current) => current + 1);
    api.post(`/live/${id}/like`)
      .then((res) => setLikes((current) => Math.max(current, Number(res.liveLikes) || 0)))
      .catch(() => {});
  };

  const sendGift = async (gift) => {
    if (sending || busy || data?.liveEnded) return;
    setSending(gift.id);
    try {
      const side = race?.status === 'active' ? giftSide : undefined;
      const res = await api.post(`/live/${id}/gift`, { giftId: gift.id, quantity, ...(side ? { side } : {}) });
      setBalance(res.balance);
      if (res.race) applyRace(res.race);
      const sideLabel = side === 'opponent' && race?.opponent?.user ? ` → @${race.opponent.user.username}` : '';
      toast(`${gift.emoji} ${gift.name} × ${quantity} sent${sideLabel}`, 'success');
      await load(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSending(null);
    }
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    const text = chatInput.trim();
    if (!text || chatBusy || data?.liveEnded) return;
    setChatBusy(true);
    try {
      const res = await api.post(`/live/${id}/message`, { body: text });
      setChatInput('');
      stickBottom.current = true;
      setData((current) => (current ? { ...current, messages: [...(current.messages || []), res.message] } : current));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setChatBusy(false);
    }
  };

  const loadOlder = async () => {
    if (olderLoading || !moreOlder) return;
    const list = serverMessages;
    const earliest = older[0] || list[0];
    if (!earliest) return;
    setOlderLoading(true);
    const el = chatScrollRef.current;
    const prevHeight = el?.scrollHeight || 0;
    try {
      const res = await api.get(`/live/${id}/messages?before=${encodeURIComponent(earliest.createdAt)}`);
      setMoreOlder(Boolean(res.hasMore));
      setOlder((current) => {
        const seen = new Set(current.map((m) => m.id));
        const fresh = (res.messages || []).filter((m) => !seen.has(m.id));
        return fresh.length ? [...fresh, ...current] : current;
      });
      window.requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - prevHeight + 0;
      });
    } catch {
      /* ignore, user can scroll again */
    } finally {
      setOlderLoading(false);
    }
  };

  const onChatScroll = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (el.scrollTop < 30 && moreOlder && !olderLoading) loadOlder();
  };

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el && stickBottom.current) el.scrollTop = el.scrollHeight;
  }, [data?.messages, older]);

  useEffect(() => {
    if (!collabOpen) return undefined;
    const q = inviteQuery.trim();
    const timer = window.setTimeout(() => {
      api.get(`/users?limit=10${q ? `&search=${encodeURIComponent(q)}` : ''}`)
        .then((res) => setInviteResults((res.items || []).filter((item) => item.monetizationVerified)))
        .catch(() => {});
    }, q ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [collabOpen, inviteQuery]);

  const openCollab = async () => {
    setCollabOpen(true);
    try {
      const res = await api.get(`/live/${id}/invites`);
      setCollabInvites(res.invites || []);
      setCollabCohosts(res.cohosts || []);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const pulseCollab = (userId) => {
    setCollabPulseId(userId);
    if (collabPulseTimer.current) window.clearTimeout(collabPulseTimer.current);
    collabPulseTimer.current = window.setTimeout(() => {
      collabPulseTimer.current = null;
      if (mounted.current) setCollabPulseId(null);
    }, 1100);
  };

  const animateRowOut = (key, apply) => {
    setCollabLeaving((current) => ({ ...current, [key]: true }));
    window.setTimeout(() => {
      if (!mounted.current) return;
      setCollabLeaving((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      apply();
    }, 280);
  };

  const inviteUser = async (user) => {
    if (collabBusy) return;
    setCollabBusy(user.id);
    try {
      const res = await api.post(`/live/${id}/invite`, { userId: user.id });
      setCollabInvites((current) => [res.invite, ...current.filter((item) => item.user.id !== user.id)]);
      pulseCollab(user.id);
      toast(`Invite bhej diya @${user.username} ko`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setCollabBusy(null);
    }
  };

  const cancelInvite = async (invite) => {
    if (collabBusy) return;
    setCollabBusy(invite.user.id);
    try {
      await api.delete(`/live/${id}/invite/${invite.user.id}`);
      animateRowOut(`invite-${invite.id}`, () => {
        setCollabInvites((current) => current.filter((item) => item.id !== invite.id));
      });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setCollabBusy(null);
    }
  };

  const removeCohost = async (user) => {
    if (collabBusy) return;
    setCollabBusy(user.id);
    try {
      await api.delete(`/live/${id}/cohost/${user.id}`);
      animateRowOut(`cohost-${user.id}`, () => {
        setCollabCohosts((current) => current.filter((item) => item.user.id !== user.id));
        setCollabInvites((current) => current.filter((item) => item.user.id !== user.id || item.status !== 'accepted'));
      });
      toast(`@${user.username} ko co-host se hata diya`, 'info');
      await load(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setCollabBusy(null);
    }
  };

  const sendSuper = async () => {
    if (chatBusy || data?.liveEnded) return;
    const amount = Number(superAmount);
    if (!(amount >= 5)) {
      toast('Super Chat kam az kam 5 EFY ka hota hai.', 'error');
      return;
    }
    setChatBusy(true);
    try {
      const res = await api.post(`/live/${id}/superchat`, { body: superBody.trim(), amount });
      setBalance(res.balance);
      setSuperOpen(false);
      setSuperBody('');
      stickBottom.current = true;
      setData((current) => (current
        ? {
            ...current,
            messages: [...(current.messages || []), res.message],
            superChats: [res.message, ...(current.superChats || [])].slice(0, 3),
          }
        : current));
      toast(`Super Chat ${amount} EFY sent ⚡`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setChatBusy(false);
    }
  };

  const startChallenge = async (payload) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/live/${id}/challenge`, payload);
      toast(`Challenge started — ${payload.title} 🎯`, 'success');
      setChallengeOpen(false);
      await load(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const stopChallenge = async () => {
    try {
      await api.delete(`/live/${id}/challenge`);
      toast('Challenge ended.', 'info');
      await load(true);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const startRace = async () => {
    if (raceBusy) return;
    const cohostList = data?.cohosts || [];
    const opponentId = raceOpponentId || cohostList[0]?.user.id;
    if (!opponentId) {
      toast('Gift Race ke liye pehle co-host join karayein.', 'error');
      return;
    }
    setRaceBusy(true);
    try {
      const res = await api.post(`/live/${id}/race`, { durationSeconds: raceDuration, opponentId });
      applyRace(res.race);
      toast(`Gift Race invite @${res.race.opponent.user.username} ko bhej diya 🏁`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setRaceBusy(false);
    }
  };

  const cancelRace = async () => {
    if (raceBusy) return;
    setRaceBusy(true);
    try {
      const res = await api.delete(`/live/${id}/race`);
      applyRace(res.race ?? null);
      toast(race?.status === 'active' ? 'Gift Race end & settle ho gayi.' : 'Gift Race invite cancel ho gaya.', 'info');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setRaceBusy(false);
    }
  };

  const openGiftFor = (side) => {
    setGiftSide(side);
    setGiftOpen(true);
  };

  const applyFilter = async (key) => {
    try {
      setData((current) => (current ? { ...current, post: { ...current.post, liveFilter: key } } : current));
      liveSession.setHostLens?.(findLens(lenses, key));
      await api.patch(`/live/${id}/filter`, { filter: key });
    } catch (err) {
      toast(err.message, 'error');
    }
    setFilterOpen(false);
  };

  const endLive = async () => {
    setBusy(true);
    try {
      stopHostBroadcast();
      await api.post(`/live/${id}/end`);
      toast('Live ended. Thanks for going live!', 'success');
      await load(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (giftOpen || challengeOpen || filterOpen || boardOpen || superOpen || collabOpen || toolsOpen) {
        setGiftOpen(false);
        setChallengeOpen(false);
        setFilterOpen(false);
        setBoardOpen(false);
        setSuperOpen(false);
        setCollabOpen(false);
        setToolsOpen(false);
      } else {
        navigate(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [giftOpen, challengeOpen, filterOpen, boardOpen, superOpen, collabOpen, toolsOpen, navigate]);

  useEffect(() => {
    if (!toolsOpen) return undefined;
    const read = () => {
      try { setHostStats(liveSession.getHostStats?.() || null); } catch { setHostStats(null); }
      try {
        const media = liveSession.getHostMedia?.();
        if (media) setHostMedia((m) => ({ ...m, ...media }));
      } catch { /* ignore */ }
    };
    read();
    const timer = window.setInterval(read, 1000);
    return () => window.clearInterval(timer);
  }, [toolsOpen]);

  useEffect(() => () => {
    if (collabPulseTimer.current) window.clearTimeout(collabPulseTimer.current);
    if (collabNoticeTimer.current) window.clearTimeout(collabNoticeTimer.current);
    if (hostOrientTimer.current) window.clearTimeout(hostOrientTimer.current);
  }, []);

  const chooseView = (mode) => {
    setViewMode(mode);
    try { localStorage.setItem('earnify.liveViewMode', mode); } catch { /* ignore */ }
  };

  const tapLandscape = () => {
    if (viewMode === 'landscape') {
      setFlipLandscape((value) => {
        const next = !value;
        try { localStorage.setItem('earnify.liveFlip', next ? '1' : '0'); } catch { /* ignore */ }
        return next;
      });
      return;
    }
    chooseView('landscape');
  };

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        const result = exit?.call(document);
        if (result?.catch) result.catch(() => {});
      } else {
        const request = el.requestFullscreen || el.webkitRequestFullscreen;
        const result = request?.call(el);
        if (result?.catch) result.catch(() => toast('Fullscreen is device par available nahi', 'info'));
      }
    } catch { /* ignore */ }
  };

  useEffect(() => {
    const list = data?.cohosts;
    if (!Array.isArray(list)) return;
    const next = list.map((entry) => ({
      id: entry.user.id,
      name: entry.user.displayName || entry.user.username || 'User',
      username: entry.user.username || '',
    }));
    const prev = prevCohostList.current;
    prevCohostList.current = next;
    if (!prev || !mounted.current) return;
    const added = next.find((entry) => !prev.some((p) => p.id === entry.id));
    const removed = prev.find((entry) => !next.some((n) => n.id === entry.id));
    const changed = added || removed;
    if (!changed) return;
    setCollabNotice({
      key: `${changed.id}-${Date.now()}`,
      type: added ? 'join' : 'leave',
      text: added
        ? `@${added.username} co-host ban gaye 🎉`
        : `@${removed.username} co-host se hat gaye`,
    });
    if (collabNoticeTimer.current) window.clearTimeout(collabNoticeTimer.current);
    collabNoticeTimer.current = window.setTimeout(() => {
      collabNoticeTimer.current = null;
      if (mounted.current) setCollabNotice(null);
    }, 2800);
  }, [data?.cohosts]);

  if (error && !data) {
    return (
      <div className="live-room live-room-error">
        <div className="lr-error-card">
          <Radio size={26} />
          <strong>{error.message || 'Live room unavailable'}</strong>
          <button type="button" className="btn" onClick={() => { setError(null); load(); }}>Retry</button>
          <button type="button" className="btn" onClick={() => navigate('/')}>Back to feed</button>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="live-room"><div className="lr-loading">Joining live…</div></div>;
  }

  const { post, isHost, liveEnded, viewers, challenge, topSupporters, totals, gifts } = data;
  const cohosts = data.cohosts || [];
  const iAmCohost = !isHost && cohosts.some((entry) => entry.user.id === data.me?.id);
  const streamCohosts = isHost ? liveCohosts : viewerCohosts;
  const streamByUser = new Map(streamCohosts.map((entry) => [entry.userId, entry.stream]));
  const cohostTiles = new Map();
  for (const entry of cohosts) {
    cohostTiles.set(entry.user.id, {
      user: entry.user,
      stream: streamByUser.get(entry.user.id) || null,
      videoUrl: entry.videoUrl || null,
    });
  }
  for (const entry of streamCohosts) {
    if (cohostTiles.has(entry.userId)) continue;
    cohostTiles.set(entry.userId, {
      user: entry.user || { id: entry.userId, displayName: 'Co-host', username: 'cohost', avatarUrl: null, avatarColor: null },
      stream: entry.stream,
      videoUrl: null,
    });
  }
  const cohostTileList = [...cohostTiles.values()];
  const raceActive = race?.status === 'active';
  const raceHostScore = Number(race?.host?.score || 0);
  const raceOppScore = Number(race?.opponent?.score || 0);
  const raceTotalScore = raceHostScore + raceOppScore;
  const raceHostPct = raceTotalScore > 0 ? Math.round((raceHostScore / raceTotalScore) * 100) : 50;
  const raceOppPct = 100 - raceHostPct;
  const raceOpponentChoice = raceOpponentId || cohosts[0]?.user.id || '';
  const filterCss = findLens(lenses, post.liveFilter || '').cssFilter || 'none';
  const sourceLandscape = sourceDims.w > sourceDims.h * 1.05;
  const sourceSquare = sourceDims.w > 0 && Math.abs(sourceDims.w - sourceDims.h) <= sourceDims.w * 0.05;
  const effectiveView = viewMode === 'auto' ? (sourceLandscape ? 'landscape' : 'auto') : viewMode;
  const challengePct = challenge ? Math.min(100, Math.round((challenge.progressEfy / challenge.goalEfy) * 100)) : 0;
  const serverMessages = data.messages || [];
  const superChats = data.superChats || [];
  const chatMessages = (() => {
    const seen = new Set();
    const out = [];
    for (const msg of [...older, ...serverMessages]) {
      if (!seen.has(msg.id)) {
        seen.add(msg.id);
        out.push(msg);
      }
    }
    return out;
  })();

  return (
    <div className="live-room">
      <div
        ref={stageRef}
        className={cx(
          'lr-stage',
          `lr-filter-${post.liveFilter || 'none'}`,
          effectiveView === 'portrait' && 'view-portrait',
          effectiveView === 'landscape' && 'view-landscape',
          effectiveView === 'landscape' && flipLandscape && 'is-flip',
          isFullscreen && 'is-fullscreen',
        )}
      >
        <div
          className="lr-bg"
          style={post.thumbnailUrl ? { backgroundImage: `url(${post.thumbnailUrl})` } : undefined}
        />
        {post.videoUrl ? (
          <video
            className="lr-video"
            src={post.videoUrl}
            poster={post.thumbnailUrl || undefined}
            muted
            loop
            playsInline
            autoPlay
            style={{ filter: filterCss }}
          />
        ) : (
          <>
            <video
              ref={streamVideoRef}
              className="lr-video"
              poster={post.thumbnailUrl || undefined}
              muted={isHost}
              playsInline
              autoPlay
            />
            {streamStatus === 'muted' && (
              <button
                type="button"
                className="lr-unmute"
                onClick={() => streamCtrlRef.current?.enableSound?.()}
              >
                <Volume2 size={14} /> Tap for sound
              </button>
            )}
            {streamStatus !== 'live' && streamStatus !== 'hosting' && streamStatus !== 'muted' && (
              <div
                className={cx('lr-stream-state', (streamStatus === 'tap' || streamStatus === 'unsupported' || streamStatus === 'waiting') && 'is-action')}
                role={streamStatus === 'tap' || streamStatus === 'waiting' ? 'button' : undefined}
                onClick={streamStatus === 'tap'
                  ? () => streamCtrlRef.current?.enableSound?.()
                  : streamStatus === 'waiting' ? () => streamCtrlRef.current?.retry?.() : undefined}
              >
                <Radio size={20} />
                <span>
                  {streamStatus === 'unsupported'
                    ? 'Is device par live playback support nahi — kisi dusre device se dekhein.'
                    : streamStatus === 'host-no-camera'
                      ? 'Camera stream sirf usi tab se chalti hai jahan se live start hui thi.'
                      : streamStatus === 'ended' || liveEnded
                        ? 'Live ended'
                        : streamStatus === 'tap'
                          ? 'Tap karein — live awaz ke sath chalayein'
                          : streamStatus === 'waiting' || (!data.streaming && !liveEnded)
                            ? 'Host disconnect ho gaya — reconnect ka intezar… (tap to retry)'
                            : 'Live connect ho rahi hai…'}
                </span>
              </div>
            )}
          </>
        )}
        <div className="lr-vignette" />

        {cohostTileList.length > 0 && (
          <div className="lr-cohost-stack">
            {cohostTileList.map((tile) => (
              <CoHostTile
                key={tile.user.id}
                stream={tile.stream}
                fallbackUrl={tile.videoUrl}
                user={tile.user}
                canUnmute={isHost || streamStatus === 'live'}
              />
            ))}
          </div>
        )}

        <div className="lr-hearts" aria-hidden="true">
          {hearts.map((heart) => (
            <span key={heart.id} className="lr-heart" style={{ left: `${heart.left}%`, animationDelay: `${heart.delay}ms` }}>
              <Heart size={18} fill="currentColor" />
            </span>
          ))}
        </div>

        <header className="lr-top">
          <button type="button" className="lr-icon-btn" onClick={() => navigate(-1)} aria-label="Leave live">
            <ArrowLeft size={18} />
          </button>
          <div className="lr-host">
            <Avatar src={post.author.avatarUrl} name={post.author.displayName} color={post.author.avatarColor} size="sm" ring />
            <div className="lr-host-meta">
              <strong>{post.author.displayName}</strong>
              <span>@{post.author.username}</span>
            </div>
          </div>
          <span className="lr-live-badge"><span className="lr-live-dot" /> LIVE</span>
          <span className="lr-viewers">{formatNumber(liveViewers ?? viewers)} watching</span>
          {isHost && (
            <>
              <span className="lr-stat" title="Total views"><Eye size={11} /> {formatNumber(post.views)}</span>
              <span className="lr-stat" title="Total likes"><Heart size={11} /> {formatNumber(likes)}</span>
            </>
          )}
          {isHost && <span className="lr-host-tag">You’re live</span>}
          {iAmCohost && <span className="lr-host-tag">Co-host</span>}
        </header>

        {isHost && !liveEnded && (
          <div className="lr-host-ctrls" aria-label="Host camera and mic controls">
            <button
              type="button"
              className={cx('lr-icon-btn', 'lr-ctrl-btn', !hostMedia.micOn && 'is-off')}
              onClick={toggleHostMic}
              aria-label={hostMedia.micOn ? 'Mute microphone' : 'Unmute microphone'}
              title={hostMedia.micOn ? 'Mic on — tap to mute' : 'Mic off — tap to unmute'}
            >
              {hostMedia.micOn ? <Mic size={17} /> : <MicOff size={17} />}
            </button>
            <button
              type="button"
              className={cx('lr-icon-btn', 'lr-ctrl-btn', hostMedia.cameraBusy && 'is-busy')}
              onClick={switchHostCamera}
              disabled={hostMedia.cameraBusy}
              aria-label="Switch camera"
              title={`Switch camera (${hostMedia.facing === 'user' ? 'front' : 'back'})`}
            >
              <SwitchCamera size={17} />
            </button>
          </div>
        )}

        {!post.videoUrl && !liveEnded && (
          <div className="lr-view-ctrls" role="group" aria-label="Video view mode">
            <button
              type="button"
              className={cx('lr-view-btn', viewMode === 'auto' && 'active')}
              onClick={() => chooseView('auto')}
              aria-label="Auto view"
              title="Auto — natural aspect"
            >
              <Ratio size={15} />
            </button>
            <button
              type="button"
              className={cx('lr-view-btn', viewMode === 'portrait' && 'active')}
              onClick={() => chooseView('portrait')}
              aria-label="Vertical fill view"
              title="Vertical — screen bhar ke"
            >
              <Smartphone size={15} />
            </button>
            <button
              type="button"
              className={cx('lr-view-btn', viewMode === 'landscape' && 'active')}
              onClick={tapLandscape}
              aria-label="Landscape view"
              title={viewMode === 'landscape' ? 'Landscape — tap to flip direction' : 'Landscape — rotate full screen'}
            >
              <RotateCw size={15} style={flipLandscape && viewMode === 'landscape' ? { transform: 'scaleX(-1)' } : undefined} />
            </button>
            {viewStats && !isHost && viewStats.mode !== 'connecting' && (
              <span className="lr-view-lag" title="Live edge se delay">
                {viewStats.mode === 'p2p' ? 'P2P ⚡' : `~${viewStats.delay.toFixed(1)}s`}
              </span>
            )}
            <span className="lr-view-sep" />
            <button
              type="button"
              className="lr-view-btn"
              onClick={toggleFullscreen}
              aria-label="Toggle fullscreen"
              title="Fullscreen"
            >
              {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
            </button>
          </div>
        )}

        {collabNotice && (
          <div key={collabNotice.key} className={cx('lr-collab-notice', collabNotice.type === 'leave' && 'is-leave')} role="status">
            <span className="lr-collab-notice-dot" />
            <span>{collabNotice.text}</span>
          </div>
        )}

        {hostWarn && !liveEnded && (
          <div className="lr-host-warn" role="alert">
            Broadcast server se connect nahi ho raha — internet check karein ya End Live kar ke dobara try karein.
          </div>
        )}

        {(challenge || (race && ['pending', 'active', 'completed'].includes(race.status))) && (
          <div className="lr-topcards">
            {challenge && (
              <div className={cx('lr-challenge', challenge.status === 'completed' && 'is-done', challenge.status === 'ended' && 'is-ended')}>
                <div className="lr-challenge-head">
                  <span className="lr-challenge-title"><Flame size={13} /> {challenge.title}</span>
                  <span className="lr-challenge-timer">
                    {challenge.status === 'active' ? <><Timer size={12} /> {timeLeft(challenge.endsAt)}</> : challenge.status === 'completed' ? 'Completed' : 'Ended'}
                  </span>
                </div>
                <div className="lr-challenge-bar">
                  <span style={{ width: `${challengePct}%` }} />
                </div>
                <div className="lr-challenge-meta">
                  <span>{challenge.progressEfy.toFixed(2)} / {challenge.goalEfy} EFY in gifts</span>
                  <span>{challengePct}%</span>
                </div>
              </div>
            )}
            {race && ['pending', 'active', 'completed'].includes(race.status) && (
              <div className={cx('lr-race', raceActive && 'is-active', race.status === 'completed' && 'is-done')}>
                <div className="lr-race-head">
                  <span className="lr-race-title"><Zap size={13} /> Gift Race</span>
                  <span className="lr-race-timer">
                    {raceActive
                      ? <><Timer size={12} /> {timeLeft(race.endsAt)}</>
                      : race.status === 'pending' ? 'Waiting accept…' : 'Finished'}
                  </span>
                </div>
                <div className="lr-race-sides">
                  <div className={cx('lr-race-side', raceActive && raceHostScore > raceOppScore && 'is-lead')}>
                    <Avatar src={race.host.user.avatarUrl} name={race.host.user.displayName} color={race.host.user.avatarColor} size="xs" />
                    <div className="lr-race-who">
                      <strong>{firstName(race.host.user)}{isHost ? ' (You)' : ''}</strong>
                      <em>{raceHostScore.toFixed(2)} EFY</em>
                    </div>
                  </div>
                  <span className="lr-race-vs">VS</span>
                  <div className={cx('lr-race-side is-right', raceActive && raceOppScore > raceHostScore && 'is-lead')}>
                    <div className="lr-race-who">
                      <strong>{firstName(race.opponent.user)}{iAmCohost ? ' (You)' : ''}</strong>
                      <em>{raceOppScore.toFixed(2)} EFY</em>
                    </div>
                    <Avatar src={race.opponent.user.avatarUrl} name={race.opponent.user.displayName} color={race.opponent.user.avatarColor} size="xs" />
                  </div>
                </div>
                <div className="lr-race-bars" aria-hidden="true">
                  <span className="is-host" style={{ width: `${raceHostPct}%` }} />
                  <span className="is-opp" style={{ width: `${raceOppPct}%` }} />
                </div>
                {raceActive && !isHost && (
                  <div className="lr-race-quick">
                    <button type="button" className="lr-race-vote" onClick={() => openGiftFor('host')}>
                      <Gift size={12} /> Support {firstName(race.host.user)}
                    </button>
                    <button type="button" className="lr-race-vote is-opp" onClick={() => openGiftFor('opponent')}>
                      <Gift size={12} /> Support {firstName(race.opponent.user)}
                    </button>
                  </div>
                )}
                {race.status === 'pending' && isHost && (
                  <div className="lr-race-pending">
                    <span>@{race.opponent.user.username} ke accept karne par race start hogi.</span>
                    <button type="button" className="lr-collab-action is-ghost" disabled={raceBusy} onClick={cancelRace}>
                      Cancel
                    </button>
                  </div>
                )}
                {race.status === 'pending' && !isHost && (
                  <div className="lr-race-pending">
                    <span>Race invite pending hai — co-host accept kare to shuru hogi.</span>
                  </div>
                )}
                {race.status === 'completed' && (
                  <div className="lr-race-result">
                    {race.winnerSide === 'tie' || !race.winnerSide
                      ? 'Tie — koi transfer nahi hua'
                      : <>🏆 <strong>@{race.winner?.username}</strong> jeete · +{Number(race.transferEfy).toFixed(2)} EFY prize</>}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="lr-bottom">
          <div className="lr-gift-total">
            <Gift size={12} /> {totals.count} gifts · {totals.efy.toFixed(2)} EFY
          </div>
          {post.caption && <p className="lr-caption">{post.caption}</p>}
          <GiftFeed items={gifts} />

          {superChats.length > 0 && (
            <div className="lr-super-pins">
              {superChats.map((msg) => (
                <div key={`pin-${msg.id}`} className="lr-super-pin">
                  <span className="lr-super-amount"><Coins size={10} /> {msg.amountEfy.toFixed(2)} EFY</span>
                  <span className="lr-super-body"><strong>{msg.author.displayName}</strong> {msg.body}</span>
                </div>
              ))}
            </div>
          )}

          <div className="lr-chat">
            <div className="lr-chat-scroll" ref={chatScrollRef} onScroll={onChatScroll}>
              {olderLoading && <span className="lr-chat-older">Purane messages load ho rahe hain…</span>}
              {!chatMessages.length && <span className="lr-chat-empty">Chat shuru karein — sab yahan dikhega.</span>}
              {chatMessages.map((msg) => (
                <div key={msg.id} className={cx('lr-msg', msg.kind === 'super' && 'is-super')}>
                  <Avatar src={msg.author.avatarUrl} name={msg.author.displayName} color={msg.author.avatarColor} size="xs" />
                  <span className="lr-msg-text">
                    {msg.kind === 'super' && <span className="lr-msg-amount"><Coins size={9} /> {msg.amountEfy.toFixed(2)} EFY</span>}
                    <strong>{msg.author.displayName}</strong> {msg.body}
                  </span>
                </div>
              ))}
            </div>
            <form className="lr-chat-bar" onSubmit={sendMessage}>
              <input
                value={chatInput}
                onChange={(event) => setChatInput(event.target.value)}
                placeholder={liveEnded ? 'Live ended' : 'Message likhein…'}
                maxLength={300}
                disabled={liveEnded || chatBusy}
                aria-label="Live chat message"
              />
              <button type="submit" className="lr-chat-send" disabled={liveEnded || chatBusy || !chatInput.trim()} aria-label="Send message">
                <Send size={15} />
              </button>
              {!isHost && (
                <button type="button" className="lr-chat-super" onClick={() => setSuperOpen(true)} disabled={liveEnded} aria-label="Send Super Chat">
                  <Coins size={14} /> Super
                </button>
              )}
            </form>
          </div>
        </div>

        <div className="lr-rail">
          {isHost ? (
            <>
              <button type="button" className="lr-rail-btn" onClick={() => setFilterOpen(true)} aria-label="Live filters">
                <span className="lr-rail-icon"><SlidersHorizontal size={18} /></span>
                Filter
              </button>
              <button type="button" className="lr-rail-btn" onClick={() => setChallengeOpen(true)} aria-label="Challenges">
                <span className="lr-rail-icon gold"><Zap size={18} /></span>
                Challenge
              </button>
              {!liveEnded && (
                <button type="button" className="lr-rail-btn" onClick={openCollab} aria-label="Invite co-host">
                  <span className="lr-rail-icon"><Users size={18} /></span>
                  Collab
                </button>
              )}
              <button type="button" className="lr-rail-btn" onClick={() => setBoardOpen(true)} aria-label="Top supporters">
                <span className="lr-rail-icon"><Trophy size={18} /></span>
                Top
              </button>
              {!liveEnded && (
                <button type="button" className="lr-rail-btn" onClick={() => {
                  setHostStats(liveSession.getHostStats?.() || null);
                  setToolsOpen(true);
                }} aria-label="Live tools">
                  <span className="lr-rail-icon"><Wrench size={17} /></span>
                  Tools
                </button>
              )}
              {!liveEnded && (
                <button type="button" className="lr-rail-btn danger" onClick={endLive} disabled={busy} aria-label="End live">
                  <span className="lr-rail-icon"><Square size={16} /></span>
                  End
                </button>
              )}
            </>
          ) : (
            <>
              <button type="button" className="lr-rail-btn" onClick={() => openGiftFor('host')} disabled={liveEnded} aria-label="Send gift">
                <span className="lr-rail-icon gold"><Gift size={19} /></span>
                Gifts
              </button>
              <button type="button" className="lr-rail-btn" onClick={sendLike} disabled={liveEnded} aria-label="Like live">
                <span className="lr-rail-icon rose"><Heart size={19} fill="currentColor" /></span>
                {likes > 0 ? formatNumber(likes) : 'Like'}
              </button>
              <button type="button" className="lr-rail-btn" onClick={() => setBoardOpen(true)} aria-label="Top supporters">
                <span className="lr-rail-icon"><Trophy size={18} /></span>
                Top
              </button>
            </>
          )}
        </div>

        {liveEnded && (
          <div className="lr-ended">
            <span className="lr-ended-emoji">📴</span>
            <strong>This live has ended</strong>
            <span>{totals.count} gifts · {totals.efy.toFixed(2)} EFY sent</span>
            <button type="button" className="btn" onClick={() => navigate(`/u/${post.author.username}`)}>
              View {post.author.username}
            </button>
          </div>
        )}

        {banner && (
          <div className="lr-banner" role="status">
            <Sparkles size={16} />
            <div>
              <strong>{banner.title} completed!</strong>
              <span>The {banner.goal} EFY gift goal was reached.</span>
            </div>
            <button type="button" className="lr-icon-btn" onClick={() => setBanner(null)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        )}

        {raceResult && (
          <div className="lr-banner lr-race-banner" role="status">
            <Trophy size={16} />
            <div>
              <strong>
                {raceResult.winnerSide === 'tie' || !raceResult.winnerSide
                  ? 'Gift Race tie ho gayi!'
                  : `@${raceResult.winner?.username} ne Gift Race jeeti!`}
              </strong>
              <span>
                {raceResult.winnerSide === 'tie' || !raceResult.winnerSide
                  ? `${Number(raceResult.host?.score || 0).toFixed(2)} vs ${Number(raceResult.opponent?.score || 0).toFixed(2)} EFY — koi transfer nahi.`
                  : `${Number(raceResult.winnerTotalEfy).toFixed(2)} vs ${Number(raceResult.loserTotalEfy).toFixed(2)} EFY · ${Number(raceResult.transferEfy).toFixed(2)} EFY transfer`}
              </span>
            </div>
            <button type="button" className="lr-icon-btn" onClick={() => setRaceResult(null)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {giftOpen && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close gifts" onClick={() => setGiftOpen(false)} />
          <div className="lr-sheet lr-gift-sheet" role="dialog" aria-label="Gift store">
            <div className="lr-sheet-head">
              <strong>Gift store</strong>
              <span className="lr-balance"><Zap size={11} /> {Number(balance).toFixed(2)} EFY</span>
              <button type="button" className="lr-icon-btn" onClick={() => setGiftOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            {raceActive && race && (
              <div className="lr-gift-side">
                <span className="lr-gift-side-label"><Zap size={11} /> Gift Race live — kisko gift bhejna hai?</span>
                <div className="lr-gift-side-btns">
                  <button
                    type="button"
                    className={cx('lr-side-btn', giftSide === 'host' && 'active')}
                    onClick={() => setGiftSide('host')}
                  >
                    <Avatar src={race.host.user.avatarUrl} name={race.host.user.displayName} color={race.host.user.avatarColor} size="xs" />
                    {firstName(race.host.user)}
                  </button>
                  <button
                    type="button"
                    className={cx('lr-side-btn', giftSide === 'opponent' && 'active')}
                    onClick={() => setGiftSide('opponent')}
                  >
                    <Avatar src={race.opponent.user.avatarUrl} name={race.opponent.user.displayName} color={race.opponent.user.avatarColor} size="xs" />
                    {firstName(race.opponent.user)}
                  </button>
                </div>
              </div>
            )}
            <div className="lr-qty">
              <span>Quantity</span>
              {[1, 5, 10].map((q) => (
                <button key={q} type="button" className={cx('lr-qty-btn', quantity === q && 'active')} onClick={() => setQuantity(q)}>
                  ×{q}
                </button>
              ))}
            </div>
            <div className="lr-gift-grid">
              {catalog.map((gift) => (
                <button
                  key={gift.id}
                  type="button"
                  className={cx('lr-gift-card', `tier-${gift.tier}`, sending === gift.id && 'is-sending')}
                  onClick={() => sendGift(gift)}
                  disabled={Boolean(sending)}
                >
                  <span className="lr-gift-emoji">{gift.emoji}</span>
                  <strong>{gift.name}</strong>
                  <span className="lr-gift-price">{(gift.priceEfy * quantity).toFixed(2)} EFY</span>
                </button>
              ))}
            </div>
            <button type="button" className="lr-topup" onClick={() => navigate('/wallet')}>
              Low balance? Open wallet to earn or top up EFY
            </button>
          </div>
        </>
      )}

      {superOpen && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close Super Chat" onClick={() => setSuperOpen(false)} />
          <div className="lr-sheet lr-super-sheet" role="dialog" aria-label="Super Chat">
            <div className="lr-sheet-head">
              <strong>Super Chat</strong>
              <span className="lr-balance"><Zap size={11} /> {Number(balance).toFixed(2)} EFY</span>
              <button type="button" className="lr-icon-btn" onClick={() => setSuperOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <p className="lr-super-hint">YouTube jaisa highlighted message — amount seedha host ko jata hai.</p>
            <div className="lr-super-amounts">
              {SUPER_PRESETS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={cx('lr-super-amt', Number(superAmount) === value && 'active')}
                  onClick={() => setSuperAmount(value)}
                >
                  <Coins size={11} /> {value}
                </button>
              ))}
              <input
                type="number"
                min={5}
                max={5000}
                value={superAmount}
                onChange={(event) => setSuperAmount(event.target.value)}
                aria-label="Custom Super Chat amount in EFY"
              />
            </div>
            <textarea
              className="lr-super-input"
              value={superBody}
              onChange={(event) => setSuperBody(event.target.value)}
              placeholder="Super Chat message likhein…"
              maxLength={200}
              rows={2}
            />
            <button
              type="button"
              className="btn btn-primary lr-super-send"
              disabled={chatBusy || !superBody.trim() || Number(superAmount) < 5}
              onClick={sendSuper}
            >
              <Coins size={14} /> Send {Number(superAmount) || 0} EFY
            </button>
          </div>
        </>
      )}

      {challengeOpen && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close challenges" onClick={() => setChallengeOpen(false)} />
          <div className="lr-sheet" role="dialog" aria-label="Challenges">
            <div className="lr-sheet-head">
              <strong>Gifted challenges</strong>
              <span className="lr-balance"><Zap size={11} /> Goal driven by gifts</span>
              <button type="button" className="lr-icon-btn" onClick={() => setChallengeOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <div className="lr-active-challenge lr-race-host">
              <strong className="lr-race-host-title"><Zap size={12} /> Gift Race (1v1)</strong>
              <span>
                Dono sides time limit me gifts lete hain. Jeetne wali side ko haari hui side ke total ka 50% milta hai — viewers ke gifts seedha unke wallets se transfer hote hain.
              </span>
              {race?.status === 'active' ? (
                <>
                  <span>
                    Race live: {firstName(race.host.user)} {raceHostScore.toFixed(2)} vs {raceOppScore.toFixed(2)} EFY {firstName(race.opponent.user)} · {timeLeft(race.endsAt)} baki
                  </span>
                  <button type="button" className="btn ghost" disabled={raceBusy} onClick={cancelRace}>
                    End &amp; settle now
                  </button>
                </>
              ) : race?.status === 'pending' ? (
                <>
                  <span>@{race.opponent.user.username} ke accept ka intezar hai…</span>
                  <button type="button" className="btn ghost" disabled={raceBusy} onClick={cancelRace}>
                    Cancel invite
                  </button>
                </>
              ) : cohosts.length === 0 ? (
                <span>Pehle Collab se co-host join karayein — Gift Race ke liye co-host zaroori hai.</span>
              ) : (
                <>
                  <div className="lr-race-opts">
                    {cohosts.map((entry) => (
                      <button
                        key={entry.user.id}
                        type="button"
                        className={cx('lr-qty-btn', raceOpponentChoice === entry.user.id && 'active')}
                        onClick={() => setRaceOpponentId(entry.user.id)}
                      >
                        @{entry.user.username}
                      </button>
                    ))}
                  </div>
                  <div className="lr-race-opts">
                    {RACE_DURATIONS.map((seconds) => (
                      <button
                        key={seconds}
                        type="button"
                        className={cx('lr-qty-btn', raceDuration === seconds && 'active')}
                        onClick={() => setRaceDuration(seconds)}
                      >
                        {seconds / 60} min
                      </button>
                    ))}
                  </div>
                  <button type="button" className="btn btn-primary" disabled={raceBusy} onClick={startRace}>
                    <Zap size={13} /> Start Gift Race → invite co-host
                  </button>
                </>
              )}
            </div>
            {challenge?.status === 'active' ? (
              <div className="lr-active-challenge">
                <span>{challenge.title} is running — {challenge.progressEfy.toFixed(2)} / {challenge.goalEfy} EFY</span>
                <button type="button" className="btn ghost" onClick={stopChallenge}>End current challenge</button>
              </div>
            ) : null}
            <div className="lr-presets">
              {CHALLENGE_PRESETS.map((preset) => (
                <button
                  key={preset.title}
                  type="button"
                  className="lr-preset"
                  disabled={busy}
                  onClick={() => startChallenge({ title: preset.title, goalEfy: preset.goalEfy, minutes: preset.minutes })}
                >
                  <span>{preset.emoji}</span>
                  <strong>{preset.title}</strong>
                  <small>{preset.goalEfy} EFY · {preset.minutes} min</small>
                </button>
              ))}
            </div>
            <div className="lr-custom">
              <span>Custom challenge</span>
              <div className="lr-custom-row">
                <input
                  value={custom.title}
                  onChange={(event) => setCustom((c) => ({ ...c, title: event.target.value }))}
                  placeholder="Title"
                  maxLength={60}
                />
                <input
                  value={custom.goal}
                  onChange={(event) => setCustom((c) => ({ ...c, goal: event.target.value }))}
                  placeholder="Goal EFY"
                  inputMode="numeric"
                />
                <select value={custom.minutes} onChange={(event) => setCustom((c) => ({ ...c, minutes: event.target.value }))}>
                  {[1, 3, 5, 10, 15, 30].map((m) => <option key={m} value={m}>{m} min</option>)}
                </select>
              </div>
              <button
                type="button"
                className="btn"
                disabled={busy || custom.title.trim().length < 2 || !(Number(custom.goal) > 0)}
                onClick={() => startChallenge({ title: custom.title.trim(), goalEfy: Number(custom.goal), minutes: Number(custom.minutes) })}
              >
                Start custom challenge
              </button>
            </div>
          </div>
        </>
      )}

      {filterOpen && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close filters" onClick={() => setFilterOpen(false)} />
          <div className="lr-sheet" role="dialog" aria-label="Live filters">
            <div className="lr-sheet-head">
              <strong>Live filter</strong>
              <span className="lr-balance">Viewers see it instantly</span>
              <button type="button" className="lr-icon-btn" onClick={() => setFilterOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <div className="lr-filter-grid">
              {lenses.map((item) => (
                <button
                  key={item.key || 'none'}
                  type="button"
                  className={cx('lr-filter-swatch', (post.liveFilter || '') === item.key && 'active')}
                  onClick={() => applyFilter(item.key)}
                  title={item.description || item.label}
                >
                  <span>{item.emoji}</span> {item.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {toolsOpen && isHost && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close live tools" onClick={() => setToolsOpen(false)} />
          <div className="lr-sheet lr-tools-sheet" role="dialog" aria-label="Advanced live tools">
            <div className="lr-sheet-head">
              <strong>Advanced live tools</strong>
              <span className="lr-balance"><Wrench size={11} /> Host</span>
              <button type="button" className="lr-icon-btn" onClick={() => setToolsOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            {hostStats ? (
              <>
                <div className="lr-tools-block">
                  <span className="lr-tools-label">Host controls</span>
                  <div className="lr-tools-actions">
                    <button
                      type="button"
                      className={cx('lr-tools-action', 'is-ghost', !hostMedia.micOn && 'is-off')}
                      onClick={toggleHostMic}
                    >
                      {hostMedia.micOn ? 'Mic ON · tap to mute' : 'Mic OFF · tap to unmute'}
                    </button>
                    <button
                      type="button"
                      className="lr-tools-action"
                      onClick={switchHostCamera}
                      disabled={hostMedia.cameraBusy}
                    >
                      {hostMedia.cameraBusy ? 'Switching camera…' : `Switch camera (${hostMedia.facing === 'user' ? 'front' : 'back'})`}
                    </button>
                  </div>
                  <span className="lr-tools-hint">Camera switch par stream 1-2 second me restart hoti hai — viewers khud reconnect ho jate hain.</span>
                </div>
                <div className="lr-tools-grid">
                  <div><span>Connection</span><strong>{hostStats.mode === 'http' ? 'HTTP fallback' : 'WebSocket'}</strong></div>
                  <div><span>WS state</span><strong>{hostStats.wsState}</strong></div>
                  <div><span>Quality</span><strong>{hostStats.auto ? 'Auto' : 'Manual'} · {hostStats.tierLabel || `${hostStats.shortSide || '?'}p`} · {hostStats.tierVideoKbps}k + {hostStats.tierAudioKbps}k</strong></div>
                  <div><span>Upload speed</span><strong>{hostStats.mode === 'http' ? `${hostStats.uploadKBps} KB/s (need ~${hostStats.neededKBps})` : `WebSocket live · ${hostStats.wsBufferedKB || 0} KB buffered`}</strong></div>
                  <div><span>Buffer queue</span><strong>{hostStats.queue}/{hostStats.queueMax}</strong></div>
                  <div><span>Chunks sent</span><strong>{hostStats.chunksSent} · {(hostStats.bytesSent / 1024).toFixed(0)} KB</strong></div>
                  <div><span>Stream restarts</span><strong>{hostStats.restarts} · overflow {hostStats.overflow}</strong></div>
                  <div><span>Viewers</span><strong>{viewers}</strong></div>
                  <div><span>Mic</span><strong>{hostMedia.micOn ? 'On' : 'Muted'}</strong></div>
                  <div><span>Camera</span><strong>{hostMedia.facing === 'user' ? 'Front' : 'Back'}</strong></div>
                  <div><span>Orientation</span><strong>{sourceDims.w ? `${sourceDims.w}×${sourceDims.h} · ${sourceLandscape ? 'Landscape' : sourceSquare ? 'Square' : 'Portrait'}` : '—'}</strong></div>
                </div>
                {hostStats.mode === 'http' && (
                  <p className="lr-tools-note">
                    WebSocket connect nahi ho raha, is liye stream HTTP fallback par chal raha hai. Auto mode slow upload par khud quality kam kar leta hai.
                  </p>
                )}
                <div className="lr-tools-block">
                  <span className="lr-tools-label">Video quality {hostStats.auto ? `(Auto · ${hostStats.tierLabel})` : '(Manual)'}</span>
                  <div className="lr-tools-chips">
                    <button type="button" className={cx('lr-qty-btn', hostStats.auto && 'active')} onClick={() => liveSession.setHostTier?.(null)}>Auto</button>
                    <button type="button" className={cx('lr-qty-btn', !hostStats.auto && hostStats.tier === 0 && 'active')} onClick={() => liveSession.setHostTier?.(0)}>1080p</button>
                    <button type="button" className={cx('lr-qty-btn', !hostStats.auto && hostStats.tier === 2 && 'active')} onClick={() => liveSession.setHostTier?.(2)}>720p</button>
                    <button type="button" className={cx('lr-qty-btn', !hostStats.auto && hostStats.tier === 4 && 'active')} onClick={() => liveSession.setHostTier?.(4)}>480p</button>
                    <button type="button" className={cx('lr-qty-btn', !hostStats.auto && hostStats.tier === 5 && 'active')} onClick={() => liveSession.setHostTier?.(5)}>360p</button>
                    <button type="button" className={cx('lr-qty-btn', !hostStats.auto && hostStats.tier === 7 && 'active')} onClick={() => liveSession.setHostTier?.(7)}>Saver</button>
                  </div>
                  <span className="lr-tools-hint">Auto mode internet fast ho to 1080p try karta hai, slow ho to khud 720p/480p/360p par aa jata hai. Manual me quality change par stream 1-2 second me restart hoti hai.</span>
                </div>
                <div className="lr-tools-actions">
                  <button
                    type="button"
                    className="lr-tools-action"
                    onClick={() => {
                      liveSession.restartHostStream?.();
                      toast('Stream restart ho rahi hai…', 'info');
                    }}
                  >
                    Restart stream
                  </button>
                  <button
                    type="button"
                    className="lr-tools-action is-ghost"
                    onClick={() => {
                      const lines = [
                        `post=${id}`,
                        `mode=${hostStats.mode}`,
                        `ws=${hostStats.wsState}`,
                        `tier=${hostStats.tier + 1}/${hostStats.tierCount} (${hostStats.tierLabel})`,
                        `video=${hostStats.tierVideoKbps}k audio=${hostStats.tierAudioKbps}k auto=${hostStats.auto}`,
                        `uploadKBps=${hostStats.uploadKBps} neededKBps=${hostStats.neededKBps} wsBufferedKB=${hostStats.wsBufferedKB || 0}`,
                        `queue=${hostStats.queue}/${hostStats.queueMax}`,
                        `chunks=${hostStats.chunksSent}`,
                        `restarts=${hostStats.restarts} overflow=${hostStats.overflow}`,
                        `viewers=${viewers}`,
                        `ua=${navigator.userAgent}`,
                      ].join('\n');
                      navigator.clipboard?.writeText(lines)
                        .then(() => toast('Diagnostics copy ho gaye', 'success'))
                        .catch(() => toast('Copy failed', 'error'));
                    }}
                  >
                    Copy diagnostics
                  </button>
                </div>
              </>
            ) : (
              <p className="lr-empty">Stream stats load nahi hue — live active hone ke baad try karein.</p>
            )}
          </div>
        </>
      )}

      {boardOpen && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close top supporters" onClick={() => setBoardOpen(false)} />
          <div className="lr-sheet" role="dialog" aria-label="Top supporters">
            <div className="lr-sheet-head">
              <strong>Top supporters</strong>
              <span className="lr-balance"><Gift size={11} /> {totals.efy.toFixed(2)} EFY</span>
              <button type="button" className="lr-icon-btn" onClick={() => setBoardOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            {topSupporters.length ? (
              <ol className="lr-board">
                {topSupporters.map((fan, index) => (
                  <li key={fan.username}>
                    <span className={cx('lr-rank', `rank-${index + 1}`)}>{index === 0 ? <Crown size={14} /> : index + 1}</span>
                    <Avatar src={fan.avatarUrl} name={fan.displayName} color={fan.avatarColor} size="sm" />
                    <span className="lr-fan">
                      <strong>{fan.displayName}</strong>
                      <span>@{fan.username}</span>
                    </span>
                    <em>{fan.total.toFixed(2)} EFY</em>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="lr-empty">No gifts yet — be the first supporter!</p>
            )}
          </div>
        </>
      )}

      {collabOpen && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close collab" onClick={() => setCollabOpen(false)} />
          <div className="lr-sheet lr-collab-sheet" role="dialog" aria-label="Live collab">
            <div className="lr-sheet-head">
              <strong>Live collab</strong>
              <span className="lr-balance"><Users size={11} /> Verified creators</span>
              <button type="button" className="lr-icon-btn" onClick={() => setCollabOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <p className="lr-collab-hint">
              Verified user ko invite karein — accept karke Collab Studio join karte hi aapki real-time video call shuru: aap unko dekhte/sunte hain aur unka camera+awaz viewers ko bhi live dikhti hai.
            </p>
            <div className="lr-collab-search">
              <Search size={14} />
              <input
                value={inviteQuery}
                onChange={(event) => setInviteQuery(event.target.value)}
                placeholder="Verified creator search karein…"
                maxLength={40}
              />
            </div>
            <div className="lr-collab-list">
              {inviteResults.length === 0 && <span className="lr-collab-empty">Koi verified creator nahi mila.</span>}
              {inviteResults.map((user) => {
                const invited = collabInvites.find((item) => item.user.id === user.id);
                const isCohost = collabCohosts.some((item) => item.user.id === user.id);
                return (
                  <div key={user.id} className={cx('lr-collab-row', collabPulseId === user.id && 'is-pulse')}>
                    <Avatar src={user.avatarUrl} name={user.displayName} color={user.avatarColor} size="sm" />
                    <span className="lr-collab-meta">
                      <strong>{user.displayName}</strong>
                      <span>@{user.username}</span>
                    </span>
                    {isCohost ? (
                      <span className="lr-collab-state">Co-host</span>
                    ) : invited?.status === 'pending' ? (
                      <span className="lr-collab-state is-pending">Invited</span>
                    ) : (
                      <button
                        type="button"
                        className="lr-collab-action"
                        disabled={collabBusy === user.id}
                        onClick={() => inviteUser(user)}
                      >
                        <UserPlus size={12} /> Invite
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {collabInvites.filter((item) => item.status === 'pending').length > 0 && (
              <div className="lr-collab-block">
                <span className="lr-collab-title">Pending invites</span>
                {collabInvites.filter((item) => item.status === 'pending').map((invite) => (
                  <div key={invite.id} className={cx('lr-collab-row', 'is-entering', collabPulseId === invite.user.id && 'is-pulse', collabLeaving[`invite-${invite.id}`] && 'is-leaving')}>
                    <Avatar src={invite.user.avatarUrl} name={invite.user.displayName} color={invite.user.avatarColor} size="sm" />
                    <span className="lr-collab-meta">
                      <strong>{invite.user.displayName}</strong>
                      <span>@{invite.user.username}</span>
                    </span>
                    <button
                      type="button"
                      className="lr-collab-action is-ghost"
                      disabled={collabBusy === invite.user.id}
                      onClick={() => cancelInvite(invite)}
                    >
                      Cancel
                    </button>
                  </div>
                ))}
              </div>
            )}
            {collabCohosts.length > 0 && (
              <div className="lr-collab-block">
                <span className="lr-collab-title">Co-hosts</span>
                {collabCohosts.map((entry) => (
                  <div key={entry.user.id} className={cx('lr-collab-row', 'is-entering', collabLeaving[`cohost-${entry.user.id}`] && 'is-leaving')}>
                    <Avatar src={entry.user.avatarUrl} name={entry.user.displayName} color={entry.user.avatarColor} size="sm" />
                    <span className="lr-collab-meta">
                      <strong>{entry.user.displayName}</strong>
                      <span>@{entry.user.username}{streamByUser.has(entry.user.id) ? ' · live video call' : entry.videoUrl ? ' · camera live' : ' · camera setup'}</span>
                    </span>
                    <button
                      type="button"
                      className="lr-collab-action is-ghost"
                      disabled={collabBusy === entry.user.id}
                      onClick={() => removeCohost(entry.user)}
                      aria-label={`Remove ${entry.user.username} as co-host`}
                    >
                      <UserMinus size={12} /> Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
