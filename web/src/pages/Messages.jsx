import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, BadgeCheck, Ban, Banknote, Check, CheckCheck, ChevronRight, Copy, Info, MessageCircle,
  Pencil, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Pin, Plus, Reply, Search, Send,
  Share2, Smile, Sparkles, Trash2, User, UserCheck, UserPlus, Users, Video, Wallet, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { useCall } from '../context/CallContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { GroupThread } from '../components/GroupThread.jsx';
import { CoinMark } from '../components/Coin.jsx';
import { NetworkAd } from '../components/NetworkAd.jsx';
import { EmptyState, Spinner } from '../components/ui.jsx';
import { copyText } from '../lib/clipboard.js';
import { cx, formatEfy, timeAgo } from '../lib/format.js';

const CHAT_REACTIONS = ['❤️', '😂', '😮', '😢', '👏', '🔥', '🙏', '💯'];
const QUICK_EMOJIS = ['❤️', '😂', '🔥', '👏', '😮', '🙏', '💯'];
const EMOJI_GROUPS = [
  { label: 'Smileys', emojis: ['😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😅', '😢', '😭', '😡', '😱', '🥳', '😴', '🤝', '🙌'] },
  { label: 'Gestures', emojis: ['👍', '👎', '👏', '🙏', '💪', '👌', '✌️', '🤞', '👀', '🤗'] },
  { label: 'Hearts', emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '💯', '💥', '✨'] },
  { label: 'Earnify', emojis: ['🪙', '💰', '🔥', '🚀', '🎉', '🎁', '⚡', '🏆', '📈', '💎'] },
];
const RECENT_EMOJIS_KEY = 'earnify-msg-recent-emojis-v1';

function loadRecentEmojis() {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string').slice(0, 12) : [];
  } catch {
    return [];
  }
}

function dayLabel(value) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function previewOf(message) {
  if (!message) return 'Say hello';
  if (message.type === 'deleted') return message.mine ? 'You deleted a message' : 'Message deleted';
  if (message.type === 'call' && message.call) {
    const kind = message.call.kind === 'video' ? 'video call' : 'voice call';
    return `${message.call.mine ? 'Outgoing' : 'Incoming'} ${kind} · ${callSummary(message.call)}`;
  }
  if (message.type === 'request') {
    const amount = formatEfy(message.requestAmount);
    const who = message.mine ? 'You requested' : 'Requested';
    if (message.requestStatus === 'paid') return `${message.mine ? 'Request paid' : 'You paid'} · ${amount} EFY`;
    if (message.requestStatus === 'declined') return `${who} ${amount} EFY · declined`;
    if (message.requestStatus === 'cancelled') return `${who} ${amount} EFY · cancelled`;
    return `${who} ${amount} EFY`;
  }
  if (message.type === 'transfer') return `${message.mine ? 'You sent' : 'Received'} ${formatEfy(message.efyAmount)} EFY`;
  if (message.type === 'shared') return message.mine ? 'You shared a video' : 'Shared a video';
  return `${message.mine ? 'You: ' : ''}${message.body || ''}`;
}

function canEditMessage(message) {
  return Boolean(
    message
    && message.mine
    && !message.deleted
    && message.type === 'text'
    && Date.now() - new Date(message.createdAt).getTime() < 15 * 60 * 1000,
  );
}

function formatCallClock(totalSeconds) {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(secs / 60);
  const rest = secs % 60;
  return `${mins}:${String(rest).padStart(2, '0')}`;
}

function callSummary(call) {
  if (!call) return 'Call';
  if (call.status === 'ended' || call.status === 'accepted') {
    if (Number(call.durationSeconds) > 0) return `Call ended · ${formatCallClock(call.durationSeconds)}`;
    return 'Call ended';
  }
  if (call.status === 'ringing') return 'Ringing…';
  if (call.status === 'declined') return 'Declined';
  if (call.status === 'missed') return 'Missed call';
  if (call.status === 'cancelled') return 'Cancelled';
  return 'Call';
}

function CallBubble({ message, onCallBack }) {
  const call = message.call;
  const Icon = call.kind === 'video'
    ? Video
    : call.status === 'missed'
      ? PhoneMissed
      : call.mine
        ? PhoneOutgoing
        : PhoneIncoming;
  const canCallBack = call.status !== 'ringing' && call.status !== 'accepted';
  return (
    <div className={cx('msg-call', call.status)}>
      <span className="call-bubble-icon"><Icon size={16} /></span>
      <span className="call-bubble-meta">
        <strong>{call.kind === 'video' ? 'Video call' : 'Voice call'}</strong>
        <span>{call.mine ? 'Outgoing' : 'Incoming'} · {callSummary(call)}</span>
      </span>
      {canCallBack && (
        <button
          type="button"
          className="call-back-btn"
          onClick={(event) => { event.stopPropagation(); onCallBack(call.kind); }}
          aria-label="Call back"
          title="Call back"
        >
          {call.kind === 'video' ? <Video size={13} /> : <Phone size={13} />}
        </button>
      )}
    </div>
  );
}

export function Messages() {
  const { user, toast, refreshMe } = useApp();
  const { startCall, call: liveCall, incoming: liveIncoming } = useCall();
  const [searchParams, setSearchParams] = useSearchParams();
  const paramWith = searchParams.get('with') || '';
  const paramGroup = searchParams.get('group') || '';
  const [conversations, setConversations] = useState([]);
  const [convosLoading, setConvosLoading] = useState(true);
  const [groups, setGroups] = useState([]);
  const [groupsLoading, setGroupsLoading] = useState(true);
  const [active, setActive] = useState(paramWith);
  const [activeGroup, setActiveGroup] = useState(paramGroup);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [groupPeople, setGroupPeople] = useState([]);
  const [groupSearching, setGroupSearching] = useState(false);
  const [groupSelected, setGroupSelected] = useState([]);
  const [groupCreating, setGroupCreating] = useState(false);
  const [partner, setPartner] = useState(null);
  const [messages, setMessages] = useState([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState([]);
  const [searching, setSearching] = useState(false);
  const [showThreadMobile, setShowThreadMobile] = useState(Boolean(paramWith || paramGroup));
  const [tipOpen, setTipOpen] = useState(false);
  const [tipAmount, setTipAmount] = useState('5');
  const [tipping, setTipping] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [threadSearch, setThreadSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [inboxFilter, setInboxFilter] = useState('all');
  const [activeActionId, setActiveActionId] = useState(null);
  const [reactPickerFor, setReactPickerFor] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editBusy, setEditBusy] = useState(false);
  const [requestBusy, setRequestBusy] = useState('');
  const [requestOpen, setRequestOpen] = useState(false);
  const [reqAmount, setReqAmount] = useState('10');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [recentEmojis, setRecentEmojis] = useState(loadRecentEmojis);
  const [unreadMarker, setUnreadMarker] = useState(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [tipLimit, setTipLimit] = useState(null);
  const bodyRef = useRef(null);
  const textareaRef = useRef(null);
  const pendingDraftLoad = useRef(false);

  const loadConversations = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setConvosLoading(true);
    try {
      const data = await api.get('/messages/conversations');
      setConversations(data.items || []);
      return data.items || [];
    } catch (error) {
      if (!silent) toast(error.message, 'error');
      return [];
    } finally {
      if (!silent) setConvosLoading(false);
    }
  }, [toast]);

  const loadGroups = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setGroupsLoading(true);
    try {
      const data = await api.get('/groups');
      const items = data.items || [];
      setGroups(items);
      return items;
    } catch (error) {
      if (!silent) toast(error.message, 'error');
      return [];
    } finally {
      if (!silent) setGroupsLoading(false);
    }
  }, [toast]);

  const loadThread = useCallback(async (username, { silent = false } = {}) => {
    if (!username) return;
    if (!silent) setThreadLoading(true);
    try {
      const data = await api.get(`/messages/${username}`);
      setPartner(data.partner);
      setMessages(data.items || []);
      setTipLimit(data.tipLimit || null);
      if (!silent) {
        setUnreadMarker(data.firstUnreadAt || null);
        setActiveActionId(null);
        setReactPickerFor(null);
        setEditing(null);
        setInfoOpen(false);
      }
      setConversations((current) => current.map((item) => (item.user.username === username ? { ...item, unread: 0 } : item)));
    } catch (error) {
      if (!silent) {
        toast(error.message, 'error');
        setPartner(null);
        setMessages([]);
        setTipLimit(null);
      }
    } finally {
      if (!silent) setThreadLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [items] = await Promise.all([loadConversations(), loadGroups()]);
      if (cancelled) return;
      if (!active && !activeGroup) {
        const fallback = paramWith || items[0]?.user?.username;
        if (fallback) setActive(fallback);
      }
    })();
    const timer = window.setInterval(() => {
      loadConversations({ silent: true });
      loadGroups({ silent: true });
    }, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadConversations, loadGroups]);

  useEffect(() => {
    if (paramWith && paramWith !== active) {
      setActive(paramWith);
      setActiveGroup('');
      setShowThreadMobile(true);
    }
  }, [paramWith, active]);

  useEffect(() => {
    if (paramGroup && paramGroup !== activeGroup) {
      setActiveGroup(paramGroup);
      setActive('');
      setShowThreadMobile(true);
    }
  }, [paramGroup, activeGroup]);

  useEffect(() => {
    if (!active || activeGroup) return undefined;
    loadThread(active);
    const timer = window.setInterval(() => loadThread(active, { silent: true }), 9000);
    return () => window.clearInterval(timer);
  }, [active, activeGroup, loadThread]);

  useEffect(() => {
    const onCallUpdated = () => {
      loadConversations({ silent: true });
      if (active && !activeGroup) loadThread(active, { silent: true });
      if (activeGroup) loadGroups({ silent: true });
    };
    window.addEventListener('earnify:call-updated', onCallUpdated);
    return () => window.removeEventListener('earnify:call-updated', onCallUpdated);
  }, [active, activeGroup, loadConversations, loadGroups, loadThread]);

  useEffect(() => {
    const node = bodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, threadLoading]);

  // Drafts: load per conversation when switched, then auto-save while typing.
  const draftStorageKey = active ? `earnify-msg-draft-v1:${user?.id || 'anon'}:${active}` : '';
  useEffect(() => {
    if (!active) {
      setText('');
      return;
    }
    let draft = '';
    try {
      draft = localStorage.getItem(`earnify-msg-draft-v1:${user?.id || 'anon'}:${active}`) || '';
    } catch {
      draft = '';
    }
    pendingDraftLoad.current = true;
    setText(draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, user?.id]);

  useEffect(() => {
    if (!draftStorageKey) return;
    if (pendingDraftLoad.current) {
      pendingDraftLoad.current = false;
      return;
    }
    try {
      if (text.trim()) localStorage.setItem(draftStorageKey, text);
      else localStorage.removeItem(draftStorageKey);
    } catch { /* storage unavailable */ }
  }, [text, draftStorageKey]);

  useEffect(() => {
    const q = search.trim();
    if (!q) {
      setPeople([]);
      setSearching(false);
      return undefined;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      api.get(`/users?search=${encodeURIComponent(q)}&limit=8`)
        .then((data) => setPeople((data.items || []).filter((person) => person.id !== user?.id)))
        .catch(() => setPeople([]))
        .finally(() => setSearching(false));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [search, user?.id]);

  const openConversation = (username) => {
    setActive(username);
    setActiveGroup('');
    setSearch('');
    setShowThreadMobile(true);
    setTipOpen(false);
    setRequestOpen(false);
    setEmojiOpen(false);
    setReplyTo(null);
    setThreadSearch('');
    setSearchOpen(false);
    setInfoOpen(false);
    setTipLimit(null);
    setEditing(null);
    setActiveActionId(null);
    setReactPickerFor(null);
    setSearchParams({ with: username }, { replace: true });
    refreshMe();
  };

  const openGroup = (groupId) => {
    setActiveGroup(groupId);
    setActive('');
    setPartner(null);
    setMessages([]);
    setSearch('');
    setShowThreadMobile(true);
    setTipOpen(false);
    setRequestOpen(false);
    setEmojiOpen(false);
    setReplyTo(null);
    setThreadSearch('');
    setSearchOpen(false);
    setInfoOpen(false);
    setEditing(null);
    setActiveActionId(null);
    setReactPickerFor(null);
    setSearchParams({ group: groupId }, { replace: true });
    refreshMe();
  };

  const closeGroup = () => {
    setActiveGroup('');
    setShowThreadMobile(false);
    setSearchParams({}, { replace: true });
    loadGroups({ silent: true });
  };

  const handleGroupLeft = () => {
    setActiveGroup('');
    setActive('');
    setShowThreadMobile(false);
    setSearchParams({}, { replace: true });
    loadGroups();
  };

  const openGroupModal = () => {
    setGroupName('');
    setGroupSearch('');
    setGroupPeople([]);
    setGroupSelected([]);
    setGroupCreating(false);
    setGroupModalOpen(true);
  };

  const closeGroupModal = () => {
    if (groupCreating) return;
    setGroupModalOpen(false);
  };

  const toggleGroupPerson = (person) => {
    setGroupSelected((current) => {
      if (current.some((item) => item.id === person.id)) {
        return current.filter((item) => item.id !== person.id);
      }
      if (current.length >= 49) {
        toast('A group can have at most 50 members.', 'error');
        return current;
      }
      return [...current, person];
    });
  };

  const createGroup = async (event) => {
    event.preventDefault();
    const name = groupName.trim();
    if (name.length < 2) {
      toast('Group name at least 2 characters.', 'error');
      return;
    }
    if (groupSelected.length === 0) {
      toast('Add at least one member.', 'error');
      return;
    }
    if (groupCreating) return;
    setGroupCreating(true);
    try {
      const data = await api.post('/groups', { name, usernames: groupSelected.map((person) => person.username) });
      toast('Group created', 'success');
      setGroupModalOpen(false);
      await loadGroups({ silent: true });
      openGroup(data.group.id);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setGroupCreating(false);
    }
  };

  useEffect(() => {
    const q = groupSearch.trim();
    if (!q) {
      setGroupPeople([]);
      setGroupSearching(false);
      return undefined;
    }
    setGroupSearching(true);
    const timer = window.setTimeout(() => {
      api.get(`/users?search=${encodeURIComponent(q)}&limit=8`)
        .then((data) => setGroupPeople((data.items || []).filter((person) => person.id !== user?.id)))
        .catch(() => setGroupPeople([]))
        .finally(() => setGroupSearching(false));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [groupSearch, user?.id]);

  const sendMessage = async (payload) => {
    if (!active || sending) return false;
    setSending(true);
    try {
      const data = await api.post('/messages', { toUsername: active, ...payload });
      setMessages((current) => [...current, data.message]);
      await loadConversations({ silent: true });
      refreshMe();
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    } finally {
      setSending(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    const ok = await sendMessage({ body, ...(replyTo ? { replyToId: replyTo.id } : {}) });
    if (ok) {
      setText('');
      setReplyTo(null);
    }
  };

  const sendTip = async () => {
    const amount = Number(tipAmount);
    if (!Number.isFinite(amount) || amount <= 0 || tipping) return;
    if (tipLimit) {
      if (!tipLimit.enabled) {
        toast('Tipping is currently disabled.', 'error');
        return;
      }
      if (amount > Number(tipLimit.remaining || 0)) {
        toast(`Daily tip limit: ${formatEfy(tipLimit.remaining)} EFY left today.`, 'error');
        return;
      }
    }
    setTipping(true);
    const ok = await sendMessage({ efyAmount: tipAmount, body: `Sent you ${tipAmount} EFY` });
    setTipping(false);
    if (ok) {
      setTipOpen(false);
      toast(`Sent ${tipAmount} EFY to @${active}`);
      loadThread(active, { silent: true });
    }
  };

  const openTipPanel = () => {
    if (partner?.blocked || partner?.blockedMe) return;
    setRequestOpen(false);
    setEmojiOpen(false);
    setTipOpen((value) => !value);
  };

  const openRequestPanel = () => {
    if (partner?.blocked || partner?.blockedMe) return;
    setTipOpen(false);
    setEmojiOpen(false);
    setRequestOpen((value) => !value);
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const sendRequest = async () => {
    const amount = Number(reqAmount);
    if (!Number.isFinite(amount) || amount <= 0 || sending) return;
    const note = text.trim() || `Requesting ${formatEfy(reqAmount)} EFY`;
    const ok = await sendMessage({
      requestAmount: reqAmount,
      body: note,
      ...(replyTo ? { replyToId: replyTo.id } : {}),
    });
    if (ok) {
      setText('');
      setReplyTo(null);
      setRequestOpen(false);
      toast(`Requested ${formatEfy(reqAmount)} EFY from @${active}`, 'success');
    }
  };

  const respondRequest = async (message, action) => {
    if (requestBusy) return;
    setRequestBusy(`${message.id}:${action}`);
    try {
      const data = await api.post(`/messages/item/${message.id}/request`, { action });
      if (data.message) {
        setMessages((current) => current.map((item) => (item.id === message.id ? data.message : item)));
      }
      if (action === 'pay') toast(`Paid ${formatEfy(message.request?.amount)} EFY to @${partner?.username || 'creator'}`, 'success');
      else if (action === 'decline') toast('Request declined', 'info');
      else toast('Request cancelled', 'info');
      refreshMe();
      loadConversations({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setRequestBusy('');
    }
  };

  const toggleReaction = async (message, emoji) => {
    try {
      const data = await api.post(`/messages/item/${message.id}/react`, { emoji });
      setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, reactions: data.reactions || [] } : item)));
    } catch (error) {
      toast(error.message, 'error');
    }
    setReactPickerFor(null);
    setActiveActionId(null);
  };

  const saveEdit = async (message) => {
    if (!editing || editBusy) return;
    const body = editing.body.trim();
    if (!body) {
      toast('Message cannot be empty.', 'error');
      return;
    }
    setEditBusy(true);
    try {
      const data = await api.patch(`/messages/item/${message.id}`, { body });
      setMessages((current) => current.map((item) => (item.id === message.id ? data.message : item)));
      setEditing(null);
      toast('Message updated', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setEditBusy(false);
    }
  };

  const deleteMessage = async (message) => {
    if (!window.confirm('Delete this message for everyone?')) return;
    try {
      await api.delete(`/messages/item/${message.id}`);
      setMessages((current) => current.map((item) => (item.id === message.id
        ? { ...item, deleted: true, type: 'deleted', body: '', efyAmount: null, request: null, sharedPost: null, reactions: [] }
        : item)));
      if (replyTo?.id === message.id) setReplyTo(null);
      setActiveActionId(null);
      setReactPickerFor(null);
      toast('Message deleted', 'info');
      loadConversations({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const copyMessage = async (message) => {
    if (message.type !== 'text' || !message.body) return;
    const ok = await copyText(message.body);
    toast(ok ? 'Message copied' : 'Clipboard unavailable in this browser.', ok ? 'info' : 'error');
    setActiveActionId(null);
  };

  const pickEmoji = (emoji) => {
    setText((current) => `${current}${emoji}`);
    setRecentEmojis((current) => {
      const next = [emoji, ...current.filter((item) => item !== emoji)].slice(0, 12);
      try { localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const togglePin = async () => {
    if (!active || pinBusy) return;
    setPinBusy(true);
    try {
      const pinned = Boolean(activeConversation?.pinned);
      if (pinned) await api.delete(`/messages/${active}/pin`);
      else await api.post(`/messages/${active}/pin`);
      setConversations((current) => current
        .map((item) => (item.user.username === active ? { ...item, pinned: !pinned } : item))
        .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (new Date(b.lastMessage?.createdAt) - new Date(a.lastMessage?.createdAt))));
      toast(pinned ? 'Chat unpinned' : 'Chat pinned to the top', 'info');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setPinBusy(false);
    }
  };

  const toggleBlock = async () => {
    if (!active || blockBusy || !partner) return;
    const next = !partner.blocked;
    if (next && !window.confirm(`Block @${partner.username}? They won't be able to message or call you.`)) return;
    setBlockBusy(true);
    try {
      const data = next
        ? await api.post(`/messages/${active}/block`)
        : await api.delete(`/messages/${active}/block`);
      setPartner((current) => (current ? { ...current, blocked: Boolean(data.blocked) } : current));
      toast(next ? `Blocked @${partner.username}` : `Unblocked @${partner.username}`, 'info');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBlockBusy(false);
    }
  };

  const shareProfile = async () => {
    if (!partner) return;
    const url = `${window.location.origin}/u/${partner.username}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${partner.displayName} on Earnify`, text: `Check out @${partner.username} on Earnify`, url });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(url);
    toast(ok ? 'Profile link copied' : 'Clipboard unavailable in this browser.', ok ? 'info' : 'error');
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit(event);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((conversation) => {
      if (inboxFilter === 'unread' && !(conversation.unread > 0)) return false;
      if (inboxFilter === 'pinned' && !conversation.pinned) return false;
      if (!q) return true;
      return conversation.user.username.toLowerCase().includes(q)
        || conversation.user.displayName.toLowerCase().includes(q);
    });
  }, [conversations, search, inboxFilter]);

  const filteredGroups = useMemo(() => {
    if (inboxFilter === 'pinned') return [];
    const q = search.trim().toLowerCase();
    return groups.filter((group) => {
      if (inboxFilter === 'unread' && !(group.unread > 0)) return false;
      if (!q) return true;
      return group.name.toLowerCase().includes(q);
    });
  }, [groups, search, inboxFilter]);

  const searchGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return groups.filter((group) => group.name.toLowerCase().includes(q));
  }, [groups, search]);

  const activeConversation = conversations.find((conversation) => conversation.user.username === active);
  const unreadTotal = useMemo(
    () => conversations.reduce((sum, item) => sum + Number(item.unread || 0), 0)
      + groups.reduce((sum, item) => sum + Number(item.unread || 0), 0),
    [conversations, groups],
  );
  const showSearchPanel = search.trim().length > 0;
  const visibleMessages = threadSearch.trim()
    ? messages.filter((message) => (
        (message.body || '').toLowerCase().includes(threadSearch.trim().toLowerCase())
        || (message.sharedPost?.caption || '').toLowerCase().includes(threadSearch.trim().toLowerCase())
      ))
    : messages;

  const infoStats = useMemo(() => {
    const shared = messages.filter((message) => message.type === 'shared' && message.sharedPost && !message.deleted);    const efyActivity = messages
      .filter((message) => message.type === 'transfer' || message.type === 'request')
      .slice(-8)
      .reverse();
    const efyTotal = messages.reduce((sum, message) => {
      if (message.type === 'transfer' && message.efyAmount) return sum + Number(message.efyAmount);
      if (message.type === 'request' && message.request?.status === 'paid') return sum + Number(message.request.amount || 0);
      return sum;
    }, 0);
    const requests = messages.filter((message) => message.type === 'request');
    return {
      shared,
      efyActivity,
      efyTotal,
      messageCount: messages.filter((message) => !message.deleted).length,
      requests,
    };
  }, [messages]);
  const chatBlocked = Boolean(partner?.blocked || partner?.blockedMe);
  const callBlocked = Boolean(liveCall || liveIncoming) || chatBlocked;

  return (
    <div className={cx('messages-shell', showThreadMobile && 'show-thread')}>
      <aside className="msg-list">
        <div className="msg-list-head">
          <div className="top">
            <h2>
              <MessageCircle size={16} /> Messages
              {unreadTotal > 0 && <span className="msg-unread-total">{unreadTotal > 99 ? '99+' : unreadTotal}</span>}
            </h2>
            <div className="msg-head-actions">
              <button type="button" className="icon-btn" onClick={openGroupModal} title="New group" aria-label="New group">
                <UserPlus size={15} />
              </button>
              <Link to="/explore" className="icon-btn" title="Find creators" aria-label="Find creators"><User size={15} /></Link>
            </div>
          </div>
          <div className="search-input msg-search">
            <Search size={14} />
            <input
              className="input"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search people or chats…"
              aria-label="Search people"
            />
          </div>
          {!showSearchPanel && (
            <div className="msg-inbox-filters" role="tablist" aria-label="Filter conversations">
              {[['all', 'All'], ['unread', 'Unread'], ['pinned', 'Pinned']].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={inboxFilter === key}
                  className={cx(inboxFilter === key && 'active')}
                  onClick={() => setInboxFilter(key)}
                >
                  {label}
                  {key === 'unread' && unreadTotal > 0 && <span>{unreadTotal > 9 ? '9+' : unreadTotal}</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="msg-convos">
          {showSearchPanel ? (
            <>
              {searchGroups.length > 0 && (
                <>
                  <div className="msg-sec-label"><Users size={11} /> Groups</div>
                  {searchGroups.map((group) => (
                    <button key={group.id} type="button" className="msg-convo" onClick={() => openGroup(group.id)}>
                      <span className="group-avatar sm"><Users size={15} /></span>
                      <span className="meta">
                        <span className="name-row">
                          <span className="name">{group.name}</span>
                        </span>
                        <span className="preview">{group.memberCount} members</span>
                      </span>
                      <ChevronRight size={14} className="muted" />
                    </button>
                  ))}
                </>
              )}
              <div className="msg-sec-label">People</div>
              {searching ? (
                <div className="msg-list-loading"><Spinner /></div>
              ) : people.length === 0 ? (
                <p className="msg-list-empty">No creators matched “{search}”.</p>
              ) : (
                people.map((person) => (
                  <button key={person.id} type="button" className="msg-convo" onClick={() => openConversation(person.username)}>
                    <Avatar src={person.avatarUrl} name={person.displayName} color={person.avatarColor} size="sm" />
                    <span className="meta">
                      <span className="name-row">
                        <span className="name">{person.displayName}{person.monetizationVerified && <BadgeCheck size={11} className="verified-tick" />}</span>
                      </span>
                      <span className="preview">@{person.username} · {person.followers} followers</span>
                    </span>
                    <ChevronRight size={14} className="muted" />
                  </button>
                ))
              )}
            </>
          ) : convosLoading || groupsLoading ? (
            <div className="msg-list-loading"><Spinner /></div>
          ) : conversations.length === 0 && groups.length === 0 ? (
            <div className="msg-list-empty">
              No conversations yet. Search above to DM a creator, start a group, or share a video from the feed.
            </div>
          ) : filteredConversations.length === 0 && filteredGroups.length === 0 ? (
            <p className="msg-list-empty">
              {inboxFilter === 'unread' ? 'All messages are read.' : inboxFilter === 'pinned' ? 'No pinned chat.' : 'Nothing matched that name.'}
            </p>
          ) : (
            <>
              {filteredGroups.length > 0 && (
                <>
                  <div className="msg-sec-label group-sec-label">
                    <span><Users size={11} /> Groups</span>
                    <button type="button" className="group-new-link" onClick={openGroupModal}><Plus size={11} /> New</button>
                  </div>
                  {filteredGroups.map((group) => {
                    const last = group.lastMessage;
                    const preview = !last
                      ? `${group.memberCount} ${group.memberCount === 1 ? 'member' : 'members'} · Say hello`
                      : last.deleted
                        ? (last.mine ? 'You deleted a message' : 'Message deleted')
                        : `${last.mine ? 'You' : (last.senderName || 'Member').split(' ')[0]}: ${last.body}`;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        className={cx('msg-convo', activeGroup === group.id && 'active')}
                        onClick={() => openGroup(group.id)}
                      >
                        <span className="group-avatar sm"><Users size={15} /></span>
                        <span className="meta">
                          <span className="name-row">
                            <span className="name">{group.name}</span>
                            <span className="time">{last ? timeAgo(last.createdAt) : ''}</span>
                          </span>
                          <span className="preview">{preview}</span>
                        </span>
                        {group.unread > 0 && <span className="unread-dot">{group.unread > 9 ? '9+' : group.unread}</span>}
                      </button>
                    );
                  })}
                </>
              )}
              {filteredConversations.length > 0 && (
                <>
                  {filteredGroups.length > 0 && <div className="msg-sec-label">Direct messages</div>}
                  {filteredConversations.map((conversation) => {
                    const last = conversation.lastMessage;
                    return (
                      <button
                        key={conversation.user.id}
                        type="button"
                        className={cx('msg-convo', active === conversation.user.username && !activeGroup && 'active', conversation.pinned && 'pinned')}
                        onClick={() => openConversation(conversation.user.username)}
                      >
                        <Avatar src={conversation.user.avatarUrl} name={conversation.user.displayName} color={conversation.user.avatarColor} size="sm" />
                        <span className="meta">
                          <span className="name-row">
                            <span className="name">
                              {conversation.user.displayName}
                              {conversation.user.monetizationVerified && <BadgeCheck size={11} className="verified-tick" />}
                            </span>
                            <span className="time">
                              {conversation.pinned && <Pin size={9} className="msg-pin-mark" />}
                              {last ? timeAgo(last.createdAt) : ''}
                            </span>
                          </span>
                          <span className="preview">
                            {last?.type === 'transfer' && <CoinMark size={11} />}
                            {last?.type === 'request' && <Banknote size={10} />}
                            {last?.type === 'shared' && <Share2 size={10} />}
                            {last?.type === 'call' && <Phone size={10} />}
                            {previewOf(last)}
                          </span>
                        </span>
                        {conversation.unread > 0 && <span className="unread-dot">{conversation.unread > 9 ? '9+' : conversation.unread}</span>}
                      </button>
                    );
                  })}
                </>
              )}
            </>
          )}
          <NetworkAd placement="messages" className="messages-network-ad" />
        </div>

        <div className="msg-list-foot">
          <CoinMark size={16} />
          <span>Send or request EFY in any chat. Instant, zero platform fee.</span>
        </div>
      </aside>

      <section className="msg-thread">
        {activeGroup ? (
          <GroupThread
            key={activeGroup}
            groupId={activeGroup}
            onBack={closeGroup}
            onGroupsChanged={loadGroups}
            onLeft={handleGroupLeft}
          />
        ) : !active ? (
          <div className="msg-empty">
            <span className="icon-wrap"><MessageCircle size={26} /></span>
            <h3>Your messages</h3>
            <p>Pick a conversation or search for a creator to start talking, sharing videos, sending EFY, and requesting payments.</p>
            <Link to="/explore" className="btn btn-ghost btn-sm">Find creators</Link>
          </div>
        ) : threadLoading && messages.length === 0 ? (
          <div className="msg-empty"><Spinner /><p>Opening conversation…</p></div>
        ) : !partner ? (
          <div className="msg-empty">
            <span className="icon-wrap"><User size={24} /></span>
            <h3>Conversation unavailable</h3>
            <p>This account may be inactive or the conversation could not be loaded.</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActive(conversations[0]?.user?.username || '')}>Back to inbox</button>
          </div>
        ) : (
          <>
            <header className="msg-thread-head">
              <button type="button" className="icon-btn back" onClick={() => setShowThreadMobile(false)} aria-label="Back to inbox">
                <ArrowLeft size={16} />
              </button>
              <Avatar src={partner.avatarUrl} name={partner.displayName} color={partner.avatarColor} />
              <div className="meta">
                <strong>
                  {partner.displayName}
                  {partner.monetizationVerified && <BadgeCheck size={12} className="verified-tick" />}
                </strong>
              </div>
              <div className="actions">
                <button type="button" className={cx('icon-btn', searchOpen && 'active')} onClick={() => { setSearchOpen((value) => !value); setThreadSearch(''); }} aria-label="Search this chat">
                  <Search size={15} />
                </button>
                <button type="button" className={cx('icon-btn', infoOpen && 'active')} onClick={() => setInfoOpen((value) => !value)} aria-label="Chat details" title="Chat details">
                  <Info size={15} />
                </button>
                <button type="button" className={cx('icon-btn pin-head-btn', activeConversation?.pinned && 'active')} onClick={togglePin} disabled={pinBusy} aria-label={activeConversation?.pinned ? 'Unpin chat' : 'Pin chat'} title={activeConversation?.pinned ? 'Unpin chat' : 'Pin chat'}>
                  <Pin size={15} />
                </button>
              </div>
            </header>

            {searchOpen && (
              <div className="msg-thread-search">
                <Search size={13} />
                <input
                  className="input"
                  autoFocus
                  value={threadSearch}
                  onChange={(event) => setThreadSearch(event.target.value)}
                  placeholder="Search messages in this chat"
                  aria-label="Search messages"
                />
                {threadSearch && <button type="button" className="icon-btn" onClick={() => setThreadSearch('')} aria-label="Clear search"><X size={13} /></button>}
                <span className="count">{visibleMessages.length} found</span>
              </div>
            )}

            <div className="msg-body" ref={bodyRef} onClick={() => { setActiveActionId(null); setReactPickerFor(null); }}>
              {messages.length === 0 ? (
                <div className="msg-thread-empty">
                  <CoinMark size={34} />
                  <strong>Say hi to {partner.displayName.split(' ')[0]}</strong>
                  <span>Share a reel, start a conversation, send an EFY tip, or request a payment.</span>
                </div>
              ) : visibleMessages.length === 0 && threadSearch.trim() ? (
                <div className="msg-search-empty"><Search size={18} /><span>No messages match “{threadSearch.trim()}”.</span></div>
              ) : (
                visibleMessages.map((message, index) => {
                  const previous = visibleMessages[index - 1];
                  const showDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
                  const markerMs = unreadMarker ? new Date(unreadMarker).getTime() : null;
                  const showUnread = Boolean(
                    markerMs !== null
                    && !threadSearch.trim()
                    && !message.mine
                    && new Date(message.createdAt).getTime() >= markerMs
                    && (!previous || new Date(previous.createdAt).getTime() < markerMs),
                  );
                  const reactions = message.reactions || [];
                  const isEditing = editing?.id === message.id;
                  const canDelete = message.mine && !message.deleted && (message.type === 'text' || message.type === 'shared');
                  const canEdit = canEditMessage(message);
                  const actionsOpen = activeActionId === message.id || reactPickerFor === message.id;
                  const replyLabel = message.replyTo
                    ? (message.replyTo.deleted
                      ? 'Deleted message'
                      : message.replyTo.efyAmount
                        ? `${formatEfy(message.replyTo.efyAmount)} EFY`
                        : (message.replyTo.body || 'Message'))
                    : '';
                  return (
                    <Fragment key={message.id}>
                      {showDay && <div className="msg-day">{dayLabel(message.createdAt)}</div>}
                      {showUnread && <div className="msg-day new"><span>New messages</span></div>}
                      <div className={cx('msg-row', message.mine && 'me', actionsOpen && 'actions-open')}>
                        {!message.deleted && message.type !== 'call' && (
                          <div className="msg-float">
                            {reactPickerFor === message.id ? (
                              <div className="msg-react-picker">
                                {CHAT_REACTIONS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={(event) => { event.stopPropagation(); toggleReaction(message, emoji); }}
                                    aria-label={`React ${emoji}`}
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="msg-actions">
                                {!isEditing && (
                                  <button
                                    type="button"
                                    onClick={(event) => { event.stopPropagation(); setReplyTo(message); setActiveActionId(null); textareaRef.current?.focus(); }}
                                    aria-label="Reply"
                                    title="Reply"
                                  >
                                    <Reply size={12} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(event) => { event.stopPropagation(); setReactPickerFor(message.id); setActiveActionId(message.id); }}
                                  aria-label="React"
                                  title="React"
                                >
                                  <Smile size={12} />
                                </button>
                                {message.type === 'text' && (
                                  <button
                                    type="button"
                                    onClick={(event) => { event.stopPropagation(); copyMessage(message); }}
                                    aria-label="Copy message"
                                    title="Copy"
                                  >
                                    <Copy size={12} />
                                  </button>
                                )}
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={(event) => { event.stopPropagation(); setEditing({ id: message.id, body: message.body }); setActiveActionId(null); setReactPickerFor(null); }}
                                    aria-label="Edit message"
                                    title="Edit"
                                  >
                                    <Pencil size={12} />
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    className="danger"
                                    onClick={(event) => { event.stopPropagation(); deleteMessage(message); }}
                                    aria-label="Delete message"
                                    title="Delete"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="msg-stack">
                          <div
                            className={cx('msg-bubble', message.deleted && 'deleted', message.type === 'request' && 'has-request', isEditing && 'editing')}
                            onClick={(event) => {
                              if (message.deleted || isEditing || message.type === 'call') return;
                              if (event.target.closest('a, button, textarea')) return;
                              event.stopPropagation();
                              setReactPickerFor(null);
                              setActiveActionId((current) => (current === message.id ? null : message.id));
                            }}
                          >
                            {message.replyTo && (
                              <div className="msg-reply-preview">
                                <strong>{message.replyTo.mine ? 'You' : partner.displayName.split(' ')[0]}</strong>
                                <span>{replyLabel}</span>
                              </div>
                            )}
                            {isEditing ? (
                              <div className="msg-edit-box">
                                <textarea
                                  value={editing.body}
                                  maxLength={2000}
                                  autoFocus
                                  onChange={(event) => setEditing((current) => (current ? { ...current, body: event.target.value } : current))}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter' && !event.shiftKey) {
                                      event.preventDefault();
                                      saveEdit(message);
                                    }
                                    if (event.key === 'Escape') setEditing(null);
                                  }}
                                />
                                <div className="msg-edit-actions">
                                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)} disabled={editBusy}>Cancel</button>
                                  <button type="button" className="btn btn-primary btn-sm" onClick={() => saveEdit(message)} disabled={editBusy || !editing.body.trim()}>
                                    {editBusy ? <Spinner /> : <Check size={12} />} Save
                                  </button>
                                </div>
                              </div>
                            ) : message.deleted ? (
                              <span className="msg-deleted"><Trash2 size={11} /> {message.mine ? 'You deleted this message' : 'This message was deleted'}</span>
                            ) : message.type === 'call' && message.call ? (
                              <CallBubble message={message} onCallBack={(kind) => startCall(partner, kind)} />
                            ) : message.type === 'transfer' ? (
                              <div className="msg-transfer">
                                <div className="t-label"><CoinMark size={13} /> EarnCoin transfer</div>
                                <div className="t-amount">{formatEfy(message.efyAmount)} <small>EFY</small></div>
                                {message.body && <div className="t-note">{message.body}</div>}
                                <div className="t-status"><Wallet size={11} /> Settled instantly · no fee</div>
                              </div>
                            ) : message.type === 'request' && message.request ? (
                              <div className={cx('msg-request', message.request.status)}>
                                <div className="rq-head"><Banknote size={13} /> EFY request</div>
                                <div className="rq-amount">{formatEfy(message.request.amount)} <small>EFY</small></div>
                                {message.body && <div className="rq-note">{message.body}</div>}
                                {message.request.status === 'pending' ? (
                                  message.mine ? (
                                    <div className="rq-actions">
                                      <span className="rq-wait">Waiting for @{partner.username}…</span>
                                      <button
                                        type="button"
                                        className="rq-btn ghost"
                                        onClick={(event) => { event.stopPropagation(); respondRequest(message, 'cancel'); }}
                                        disabled={Boolean(requestBusy)}
                                      >
                                        {requestBusy === `${message.id}:cancel` ? <Spinner /> : 'Cancel request'}
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="rq-actions">
                                      <button
                                        type="button"
                                        className="rq-btn pay"
                                        onClick={(event) => { event.stopPropagation(); respondRequest(message, 'pay'); }}
                                        disabled={Boolean(requestBusy)}
                                      >
                                        {requestBusy === `${message.id}:pay` ? <Spinner /> : <><Check size={12} /> Pay {formatEfy(message.request.amount)} EFY</>}
                                      </button>
                                      <button
                                        type="button"
                                        className="rq-btn ghost"
                                        onClick={(event) => { event.stopPropagation(); respondRequest(message, 'decline'); }}
                                        disabled={Boolean(requestBusy)}
                                      >
                                        {requestBusy === `${message.id}:decline` ? <Spinner /> : 'Decline'}
                                      </button>
                                    </div>
                                  )
                                ) : (
                                  <div className={cx('rq-status', message.request.status)}>
                                    {message.request.status === 'paid' ? <><Check size={12} /> Paid</> : message.request.status === 'declined' ? <><X size={12} /> Declined</> : <><X size={12} /> Cancelled</>}
                                  </div>
                                )}
                              </div>
                            ) : message.type === 'shared' && message.sharedPost ? (
                              <>
                                {message.body && <div className="msg-share-caption">{message.body}</div>}
                                <Link to={`/p/${message.sharedPost.id}`} className="msg-share-card">
                                  <span className="msg-share-thumb">
                                    {message.sharedPost.thumbnailUrl
                                      ? <img src={message.sharedPost.thumbnailUrl} alt="" />
                                      : <span style={{ display: 'block', width: '100%', height: '100%', background: 'linear-gradient(145deg,#7f1d3a,#1c1029)' }} />}
                                  </span>
                                  <span className="msg-share-meta">
                                    <strong>@{message.sharedPost.username}</strong>
                                    <span>{message.sharedPost.caption || 'Earnify video'}</span>
                                    <span className="open">Watch video <ChevronRight size={10} /></span>
                                  </span>
                                </Link>
                              </>
                            ) : (
                              <span>{message.body}</span>
                            )}
                            {!isEditing && (
                              <time>
                                {new Date(message.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                                {message.editedAt && !message.deleted && <span className="msg-edited"> · edited</span>}
                                {message.mine && !message.deleted && (
                                  <span className={cx('msg-ticks', message.readAt && 'read')}>
                                    {message.readAt ? <CheckCheck size={12} /> : <Check size={12} />}
                                  </span>
                                )}
                              </time>
                            )}
                          </div>
                          {reactions.length > 0 && !message.deleted && (
                            <div className="msg-reactions">
                              {reactions.map((reaction) => (
                                <button
                                  key={reaction.emoji}
                                  type="button"
                                  className={cx('msg-reaction', reaction.mine && 'mine')}
                                  onClick={() => toggleReaction(message, reaction.emoji)}
                                  title={reaction.mine ? 'Remove your reaction' : 'React'}
                                >
                                  <span>{reaction.emoji}</span>
                                  {reaction.count > 1 && <small>{reaction.count}</small>}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </Fragment>
                  );
                })
              )}
            </div>

            <form className="msg-composer" onSubmit={submit}>
              {partner.blocked && (
                <div className="msg-blocked-note">
                  <Ban size={13} /> You blocked @{partner.username}. Unblock from Chat details to message or call.
                </div>
              )}
              {partner.blockedMe && (
                <div className="msg-blocked-note">
                  <Ban size={13} /> @{partner.username} is not accepting messages or calls right now.
                </div>
              )}
              {tipOpen && (
                <div className="msg-tip-panel">
                  <div className="row between">
                    <span className="fs-11 gold-text"><Sparkles size={12} /> Send EFY tip</span>
                    <button type="button" className="fs-10 muted" onClick={() => setTipOpen(false)}>Cancel</button>
                  </div>
                  <div className="row gap-6" style={{ marginTop: 7 }}>
                    <div className="amount-input-wrap grow" style={{ flex: 1 }}>
                      <input
                        inputMode="decimal"
                        value={tipAmount}
                        onChange={(event) => setTipAmount(event.target.value.replace(/[^\d.]/g, ''))}
                        aria-label="Tip amount"
                        disabled={chatBlocked}
                      />
                      <span className="unit">EFY</span>
                    </div>
                    <button type="button" className="btn btn-gold btn-sm" onClick={sendTip} disabled={tipping || sending || chatBlocked || !(Number(tipAmount) > 0)}>
                      {tipping ? <Spinner /> : <Send size={12} />} Tip
                    </button>
                  </div>
                  {tipLimit && (
                    <div className="fs-9 muted" style={{ marginTop: 5 }}>
                      {tipLimit.enabled
                        ? `Daily tip limit: ${formatEfy(tipLimit.limit)} EFY · ${formatEfy(tipLimit.remaining)} EFY left today`
                        : 'Tipping is currently disabled.'}
                    </div>
                  )}
                  <div className="row between fs-9 muted" style={{ marginTop: 5 }}>
                    <span>Transfers settle instantly · zero fee</span>
                    <span className="row gap-4">
                      {[5, 10, 25].map((value) => (
                        <button key={value} type="button" className="tip-quick" disabled={chatBlocked} onClick={() => setTipAmount(String(value))}>{value}</button>
                      ))}
                    </span>
                  </div>
                </div>
              )}
              {requestOpen && (
                <div className="msg-tip-panel msg-request-panel">
                  <div className="row between">
                    <span className="fs-11 gold-text"><Banknote size={12} /> Request EFY payment</span>
                    <button type="button" className="fs-10 muted" onClick={() => setRequestOpen(false)}>Cancel</button>
                  </div>
                  <div className="row gap-6" style={{ marginTop: 7 }}>
                    <div className="amount-input-wrap grow" style={{ flex: 1 }}>
                      <input
                        inputMode="decimal"
                        value={reqAmount}
                        onChange={(event) => setReqAmount(event.target.value.replace(/[^\d.]/g, ''))}
                        aria-label="Request amount"
                      />
                      <span className="unit">EFY</span>
                    </div>
                    <button type="button" className="btn btn-gold btn-sm" onClick={sendRequest} disabled={sending || !(Number(reqAmount) > 0)}>
                      {sending ? <Spinner /> : <Send size={12} />} Request
                    </button>
                  </div>
                  <div className="row between fs-9 muted" style={{ marginTop: 5 }}>
                    <span>Your partner pays in one tap · add a note in the textarea</span>
                    <span className="row gap-4">
                      {[10, 25, 50].map((value) => (
                        <button key={value} type="button" className="tip-quick" onClick={() => setReqAmount(String(value))}>{value}</button>
                      ))}
                    </span>
                  </div>
                </div>
              )}
              {replyTo && (
                <div className="msg-reply-bar">
                  <Reply size={13} />
                  <div>
                    <strong>Replying to {replyTo.mine ? 'yourself' : partner.displayName.split(' ')[0]}</strong>
                    <span>{replyTo.efyAmount ? `${formatEfy(replyTo.efyAmount)} EFY` : (replyTo.body || 'Message')}</span>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X size={13} /></button>
                </div>
              )}
              <div className="msg-emoji-row">
                <button
                  type="button"
                  className={cx('msg-emoji-more', emojiOpen && 'active')}
                  onClick={() => setEmojiOpen((value) => !value)}
                  aria-label="Open emoji picker"
                  title="Emoji picker"
                >
                  <Smile size={14} />
                </button>
                {QUICK_EMOJIS.map((emoji) => (
                  <button key={emoji} type="button" className="msg-emoji" onClick={() => pickEmoji(emoji)}>{emoji}</button>
                ))}
              </div>
              {emojiOpen && (
                <div className="msg-emoji-picker">
                  {recentEmojis.length > 0 && (
                    <div className="msg-emoji-group">
                      <span>Recent</span>
                      <div>
                        {recentEmojis.map((emoji) => (
                          <button key={`recent-${emoji}`} type="button" onClick={() => pickEmoji(emoji)}>{emoji}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {EMOJI_GROUPS.map((group) => (
                    <div key={group.label} className="msg-emoji-group">
                      <span>{group.label}</span>
                      <div>
                        {group.emojis.map((emoji) => (
                          <button key={`${group.label}-${emoji}`} type="button" onClick={() => pickEmoji(emoji)}>{emoji}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="msg-composer-row">
                {partner.level?.name && (
                  <span className="msg-level-chip" title={`Creator level: ${partner.level.name}`}>{partner.level.name}</span>
                )}
                <button
                  type="button"
                  className="icon-btn call-toggle"
                  onClick={() => startCall(partner, 'voice')}
                  disabled={callBlocked}
                  aria-label={`Voice call ${partner.displayName}`}
                  title="Voice call"
                >
                  <Phone size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn call-toggle"
                  onClick={() => startCall(partner, 'video')}
                  disabled={callBlocked}
                  aria-label={`Video call ${partner.displayName}`}
                  title="Video call"
                >
                  <Video size={15} />
                </button>
                <button type="button" className={cx('icon-btn tip-toggle', tipOpen && 'on')} onClick={openTipPanel} disabled={chatBlocked} aria-label="Send EFY tip" title="Send EFY tip">
                  <CoinMark size={17} />
                </button>
                <button type="button" className={cx('icon-btn req-toggle', requestOpen && 'on')} onClick={openRequestPanel} disabled={chatBlocked} aria-label="Request EFY" title="Request EFY">
                  <Banknote size={16} />
                </button>
                <textarea
                  ref={textareaRef}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder={chatBlocked ? 'Messaging unavailable…' : 'Write a message…'}
                  maxLength={2000}
                  disabled={chatBlocked}
                />
                <button type="submit" className="btn btn-primary btn-icon send-btn" disabled={!text.trim() || sending || chatBlocked} aria-label="Send message">
                  {sending && !tipping ? <Spinner /> : <Send size={16} />}
                </button>
              </div>
            </form>

            {infoOpen && (
              <>
                <button type="button" className="msg-info-backdrop" onClick={() => setInfoOpen(false)} aria-label="Close chat details" />
                <aside className="msg-info-panel">
                  <div className="msg-info-head">
                    <strong><Info size={14} /> Chat details</strong>
                    <button type="button" className="icon-btn" onClick={() => setInfoOpen(false)} aria-label="Close"><X size={14} /></button>
                  </div>
                  <div className="msg-info-body">
                    <div className="msg-info-profile">
                      <Avatar src={partner.avatarUrl} name={partner.displayName} color={partner.avatarColor} />
                      <div>
                        <strong>{partner.displayName}{partner.monetizationVerified && <BadgeCheck size={11} className="verified-tick" />}</strong>
                        <span>@{partner.username}</span>
                      </div>
                      <Link to={`/u/${partner.username}`} className="icon-btn" aria-label="View profile"><ChevronRight size={14} /></Link>
                    </div>
                    <div className="msg-info-stats">
                      <div><strong>{infoStats.messageCount}</strong><span>Messages</span></div>
                      <div><strong>{formatEfy(infoStats.efyTotal)}</strong><span>EFY exchanged</span></div>
                      <div><strong>{infoStats.shared.length}</strong><span>Videos shared</span></div>
                      <div><strong>{infoStats.requests.length}</strong><span>EFY requests</span></div>
                    </div>
                    <div className="msg-info-actions">
                      <Link to={`/u/${partner.username}`} className="btn btn-ghost btn-sm" onClick={() => setInfoOpen(false)}>
                        <User size={13} /> Profile
                      </Link>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={shareProfile}>
                        <Share2 size={13} /> Share
                      </button>
                    </div>
                    <div className="msg-info-actions">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={togglePin} disabled={pinBusy}>
                        <Pin size={13} /> {activeConversation?.pinned ? 'Unpin chat' : 'Pin chat'}
                      </button>
                      <button
                        type="button"
                        className={cx('btn btn-sm', partner.blocked ? 'btn-ghost' : 'btn-danger')}
                        onClick={toggleBlock}
                        disabled={blockBusy}
                      >
                        {partner.blocked ? <><UserCheck size={13} /> Unblock</> : <><Ban size={13} /> Block</>}
                      </button>
                    </div>
                    {infoStats.shared.length > 0 && (
                      <div className="msg-info-sec">
                        <span className="msg-info-label">Shared videos</span>
                        {infoStats.shared.map((message) => (
                          <Link key={message.id} to={`/p/${message.sharedPost.id}`} className="msg-info-video" onClick={() => setInfoOpen(false)}>
                            <span className="thumb">{message.sharedPost.thumbnailUrl ? <img src={message.sharedPost.thumbnailUrl} alt="" /> : null}</span>
                            <span className="meta">
                              <strong>{message.mine ? 'You' : partner.displayName.split(' ')[0]}</strong>
                              <span>{message.sharedPost.caption || 'Earnify video'}</span>
                            </span>
                            <ChevronRight size={12} className="muted" />
                          </Link>
                        ))}
                      </div>
                    )}
                    {infoStats.efyActivity.length > 0 && (
                      <div className="msg-info-sec">
                        <span className="msg-info-label">EFY activity</span>
                        {infoStats.efyActivity.map((message) => (
                          <div key={message.id} className="msg-info-efy">
                            <span className={cx('ico', message.mine ? 'out' : 'in')}>
                              {message.type === 'request' ? <Banknote size={12} /> : <CoinMark size={12} />}
                            </span>
                            <span className="meta">
                              <strong>
                                {message.type === 'request'
                                  ? message.request?.status === 'paid'
                                    ? 'Request paid'
                                    : message.request?.status === 'declined'
                                      ? 'Request declined'
                                      : message.request?.status === 'cancelled'
                                        ? 'Request cancelled'
                                        : message.mine ? 'You requested' : 'Requested'
                                  : message.mine ? 'You sent' : 'Received'}
                              </strong>
                              <span>{timeAgo(message.createdAt)}</span>
                            </span>
                            <strong className="amt">{formatEfy(message.type === 'request' ? message.request?.amount : message.efyAmount)} EFY</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </aside>
              </>
            )}
          </>
        )}
      </section>

      {groupModalOpen && (
        <div className="group-modal-backdrop" role="dialog" aria-modal="true" aria-label="New group" onClick={closeGroupModal}>
          <form className="group-modal" onClick={(event) => event.stopPropagation()} onSubmit={createGroup}>
            <div className="group-modal-head">
              <strong><Users size={15} /> New group</strong>
              <button type="button" className="icon-btn" onClick={closeGroupModal} disabled={groupCreating} aria-label="Close">
                <X size={14} />
              </button>
            </div>
            <label className="group-field">
              <span>Group name</span>
              <input
                className="input"
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                maxLength={50}
                placeholder="e.g. Earnify Creators"
                autoFocus
              />
            </label>
            {groupSelected.length > 0 && (
              <div className="group-chips">
                {groupSelected.map((person) => (
                  <button key={person.id} type="button" className="group-chip" onClick={() => toggleGroupPerson(person)}>
                    {person.displayName} <X size={11} />
                  </button>
                ))}
              </div>
            )}
            <div className="group-field">
              <span>Add members</span>
              <div className="search-input msg-search group-add-search">
                <Search size={13} />
                <input
                  className="input"
                  value={groupSearch}
                  onChange={(event) => setGroupSearch(event.target.value)}
                  placeholder="Search @username to add…"
                  aria-label="Search users to add"
                />
              </div>
            </div>
            <div className="group-results">
              {groupSearching ? (
                <div className="msg-list-loading"><Spinner /></div>
              ) : groupSearch.trim() && groupPeople.length === 0 ? (
                <p className="group-hint">No user found.</p>
              ) : (
                groupPeople.map((person) => {
                  const selected = groupSelected.some((item) => item.id === person.id);
                  return (
                    <button
                      key={person.id}
                      type="button"
                      className={cx('group-result', selected && 'selected')}
                      onClick={() => toggleGroupPerson(person)}
                    >
                      <Avatar src={person.avatarUrl} name={person.displayName} color={person.avatarColor} size="sm" />
                      <span className="meta">
                        <strong>{person.displayName}</strong>
                        <span>@{person.username}</span>
                      </span>
                      <span className="group-result-check">{selected ? <Check size={13} /> : <Plus size={13} />}</span>
                    </button>
                  );
                })
              )}
            </div>
            <div className="group-modal-foot">
              <span className="muted fs-10">{groupSelected.length} selected · max 50 members</span>
              <div className="row gap-6">
                <button type="button" className="btn btn-ghost btn-sm" onClick={closeGroupModal} disabled={groupCreating}>Cancel</button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={groupCreating || groupName.trim().length < 2 || groupSelected.length === 0}
                >
                  {groupCreating ? <Spinner /> : <Users size={13} />} Create group
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
