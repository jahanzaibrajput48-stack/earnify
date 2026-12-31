import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Check, Copy, Info, LogOut, Pencil, Plus, Search, Send, Trash2, Users, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { Spinner } from '../components/ui.jsx';
import { copyText } from '../lib/clipboard.js';
import { cx } from '../lib/format.js';

const QUICK_EMOJIS = ['❤️', '😂', '🔥', '👏', '😮', '🙏', '💯'];
const EDIT_WINDOW_MS = 15 * 60 * 1000;

function dayLabel(value) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function canEditMessage(message) {
  return Boolean(
    message
    && message.mine
    && !message.deleted
    && Date.now() - new Date(message.createdAt).getTime() < EDIT_WINDOW_MS,
  );
}

export function GroupThread({ groupId, onBack, onGroupsChanged, onLeft }) {
  const { user, toast } = useApp();
  const [group, setGroup] = useState(null);
  const [members, setMembers] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [firstUnreadAt, setFirstUnreadAt] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState(null);
  const [editBusy, setEditBusy] = useState(false);
  const [activeActionId, setActiveActionId] = useState(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [addResults, setAddResults] = useState([]);
  const [addSearching, setAddSearching] = useState(false);
  const [addBusy, setAddBusy] = useState('');
  const [removeBusy, setRemoveBusy] = useState('');
  const [leaveBusy, setLeaveBusy] = useState(false);
  const bodyRef = useRef(null);
  const textareaRef = useRef(null);
  const pendingDraftLoad = useRef(false);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const groupsChangedRef = useRef(onGroupsChanged);
  groupsChangedRef.current = onGroupsChanged;

  const loadGroup = useCallback(async ({ silent = false } = {}) => {
    if (!groupId) return;
    if (!silent) setLoading(true);
    try {
      const data = await api.get(`/groups/${groupId}`);
      setGroup(data.group);
      setMembers(data.members || []);
      setItems(data.items || []);
      if (!silent) {
        setFirstUnreadAt(data.firstUnreadAt || null);
        setError('');
        setRenameValue(data.group?.name || '');
        groupsChangedRef.current?.({ silent: true });
      }
    } catch (err) {
      if (!silent) {
        setError(err.message || 'Could not load the group.');
        setGroup(null);
        setMembers([]);
        setItems([]);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    if (!groupId) return undefined;
    setGroup(null);
    setMembers([]);
    setItems([]);
    setError('');
    setInfoOpen(false);
    setEditing(null);
    setActiveActionId(null);
    setFirstUnreadAt(null);
    setAddQuery('');
    setAddResults([]);
    setRenameValue('');
    loadGroup();
    const timer = window.setInterval(() => loadGroup({ silent: true }), 9000);
    return () => window.clearInterval(timer);
  }, [groupId, loadGroup]);

  useEffect(() => {
    const node = bodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [items, loading]);

  const draftKey = groupId ? `earnify-group-draft-v1:${user?.id || 'anon'}:${groupId}` : '';
  useEffect(() => {
    if (!draftKey) {
      setText('');
      return;
    }
    let draft = '';
    try {
      draft = localStorage.getItem(draftKey) || '';
    } catch {
      draft = '';
    }
    pendingDraftLoad.current = true;
    setText(draft);
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey) return;
    if (pendingDraftLoad.current) {
      pendingDraftLoad.current = false;
      return;
    }
    try {
      if (text.trim()) localStorage.setItem(draftKey, text);
      else localStorage.removeItem(draftKey);
    } catch { /* storage unavailable */ }
  }, [text, draftKey]);

  useEffect(() => {
    const q = addQuery.trim();
    if (!q) {
      setAddResults([]);
      setAddSearching(false);
      return undefined;
    }
    setAddSearching(true);
    const timer = window.setTimeout(() => {
      api.get(`/users?search=${encodeURIComponent(q)}&limit=8`)
        .then((data) => {
          const memberIds = new Set(members.map((member) => member.id));
          setAddResults((data.items || []).filter((person) => person.id !== user?.id && !memberIds.has(person.id)));
        })
        .catch(() => setAddResults([]))
        .finally(() => setAddSearching(false));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [addQuery, members, user?.id]);

  const submit = async (event) => {
    event.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const data = await api.post(`/groups/${groupId}/messages`, { body });
      setItems((current) => [...current, data.message]);
      setText('');
      groupsChangedRef.current?.({ silent: true });
    } catch (err) {
      toastRef.current(err.message, 'error');
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit(event);
    }
  };

  const pickEmoji = (emoji) => setText((current) => `${current}${emoji}`);

  const saveEdit = async (message) => {
    if (!editing || editBusy) return;
    const body = editing.body.trim();
    if (!body) {
      toastRef.current('Message cannot be empty.', 'error');
      return;
    }
    setEditBusy(true);
    try {
      const data = await api.patch(`/groups/${groupId}/messages/${message.id}`, { body });
      setItems((current) => current.map((item) => (item.id === message.id ? data.message : item)));
      setEditing(null);
      toastRef.current('Message updated', 'success');
    } catch (err) {
      toastRef.current(err.message, 'error');
    } finally {
      setEditBusy(false);
    }
  };

  const deleteMessage = async (message) => {
    if (!window.confirm('Delete this message for everyone?')) return;
    try {
      await api.delete(`/groups/${groupId}/messages/${message.id}`);
      setItems((current) => current.map((item) => (item.id === message.id ? { ...item, deleted: true, body: '' } : item)));
      setActiveActionId(null);
      toastRef.current('Message deleted', 'info');
      groupsChangedRef.current?.({ silent: true });
    } catch (err) {
      toastRef.current(err.message, 'error');
    }
  };

  const copyMessage = async (message) => {
    if (!message.body) return;
    const ok = await copyText(message.body);
    toastRef.current(ok ? 'Message copied' : 'Clipboard unavailable in this browser.', ok ? 'info' : 'error');
    setActiveActionId(null);
  };

  const addMember = async (username) => {
    if (addBusy) return;
    setAddBusy(username);
    try {
      const data = await api.post(`/groups/${groupId}/members`, { usernames: [username] });
      setMembers(data.members || []);
      setAddQuery('');
      setAddResults([]);
      toastRef.current(`@${username} added to group`, 'success');
      groupsChangedRef.current?.({ silent: true });
    } catch (err) {
      toastRef.current(err.message, 'error');
    } finally {
      setAddBusy('');
    }
  };

  const removeMember = async (member) => {
    if (removeBusy) return;
    if (!window.confirm(`Remove ${member.displayName || `@${member.username}`} from this group?`)) return;
    setRemoveBusy(member.id);
    try {
      const data = await api.delete(`/groups/${groupId}/members/${member.id}`);
      setMembers(data.members || []);
      toastRef.current(`@${member.username} removed`, 'info');
      groupsChangedRef.current?.({ silent: true });
    } catch (err) {
      toastRef.current(err.message, 'error');
    } finally {
      setRemoveBusy('');
    }
  };

  const saveRename = async (event) => {
    event.preventDefault();
    const name = renameValue.trim();
    if (name.length < 2 || renameBusy || name === group?.name) return;
    setRenameBusy(true);
    try {
      const data = await api.patch(`/groups/${groupId}`, { name });
      setGroup((current) => (current ? { ...current, name: data.name } : current));
      toastRef.current('Group name updated', 'success');
      groupsChangedRef.current?.({ silent: true });
    } catch (err) {
      toastRef.current(err.message, 'error');
    } finally {
      setRenameBusy(false);
    }
  };

  const leaveGroup = async () => {
    if (leaveBusy) return;
    if (!window.confirm('Leave this group? You will stop receiving its messages.')) return;
    setLeaveBusy(true);
    try {
      await api.delete(`/groups/${groupId}/members/${user.id}`);
      toastRef.current('Group left', 'info');
      groupsChangedRef.current?.();
      onLeft?.();
    } catch (err) {
      toastRef.current(err.message, 'error');
    } finally {
      setLeaveBusy(false);
    }
  };

  if (loading && !group) {
    return <div className="msg-empty"><Spinner /><p>Opening group…</p></div>;
  }

  if (!group) {
    return (
      <div className="msg-empty">
        <span className="icon-wrap"><Users size={24} /></span>
        <h3>Group unavailable</h3>
        <p>{error || 'This group may have been deleted, or you are not a member.'}</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>Back to inbox</button>
      </div>
    );
  }

  const isManager = ['owner', 'admin'].includes(group.role);

  return (
    <>
      <header className="msg-thread-head group-head">
        <button type="button" className="icon-btn back" onClick={onBack} aria-label="Back to inbox">
          <ArrowLeft size={16} />
        </button>
        <span className="group-avatar"><Users size={18} /></span>
        <div className="meta">
          <strong>{group.name}</strong>
          <span>{members.length} {members.length === 1 ? 'member' : 'members'} · {group.role === 'owner' ? 'You are owner' : group.role === 'admin' ? 'You are admin' : 'Group chat'}</span>
        </div>
        <div className="actions">
          <button
            type="button"
            className={cx('icon-btn', infoOpen && 'active')}
            onClick={() => setInfoOpen((value) => !value)}
            aria-label="Group info"
          >
            <Info size={15} />
          </button>
        </div>
      </header>

      <div
        className="msg-body"
        ref={bodyRef}
        onClick={() => { setActiveActionId(null); }}
      >
        {items.length === 0 ? (
          <div className="msg-thread-empty">
            <Users size={34} />
            <strong>Welcome to {group.name}</strong>
            <span>Send the first message in this group — every member will see it.</span>
          </div>
        ) : (
          items.map((message, index) => {
            const previous = items[index - 1];
            const showDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
            const markerMs = firstUnreadAt ? new Date(firstUnreadAt).getTime() : null;
            const showUnread = Boolean(
              markerMs !== null
              && !message.mine
              && new Date(message.createdAt).getTime() >= markerMs
              && (!previous || new Date(previous.createdAt).getTime() < markerMs),
            );
            const isEditing = editing?.id === message.id;
            const canEdit = canEditMessage(message);
            const canDelete = message.mine && !message.deleted;
            const actionsOpen = activeActionId === message.id;
            return (
              <Fragment key={message.id}>
                {showDay && <div className="msg-day">{dayLabel(message.createdAt)}</div>}
                {showUnread && <div className="msg-day new"><span>New messages</span></div>}
                <div className={cx('msg-row', message.mine && 'me', actionsOpen && 'actions-open')}>
                  {!message.mine && (
                    <Avatar
                      src={message.sender.avatarUrl}
                      name={message.sender.displayName || message.sender.username}
                      color={message.sender.avatarColor}
                      size="sm"
                    />
                  )}
                  {!message.deleted && (
                    <div className="msg-float">
                      <div className="msg-actions">
                        {message.body && (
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
                            onClick={(event) => { event.stopPropagation(); setEditing({ id: message.id, body: message.body }); setActiveActionId(null); }}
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
                    </div>
                  )}
                  <div className="msg-stack">
                    <div
                      className={cx('msg-bubble', message.deleted && 'deleted', isEditing && 'editing')}
                      onClick={(event) => {
                        if (message.deleted || isEditing) return;
                        if (event.target.closest('a, button, textarea')) return;
                        event.stopPropagation();
                        setActiveActionId((current) => (current === message.id ? null : message.id));
                      }}
                    >
                      {!message.mine && !message.deleted && (
                        <div className="group-sender-name">{message.sender.displayName || `@${message.sender.username}`}</div>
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
                      ) : (
                        <span>{message.body}</span>
                      )}
                      {!isEditing && (
                        <time>
                          {new Date(message.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                          {message.editedAt && !message.deleted && <span className="msg-edited"> · edited</span>}
                        </time>
                      )}
                    </div>
                  </div>
                </div>
              </Fragment>
            );
          })
        )}
      </div>

      <form className="msg-composer" onSubmit={submit}>
        <div className="msg-emoji-row">
          {QUICK_EMOJIS.map((emoji) => (
            <button key={emoji} type="button" className="msg-emoji" onClick={() => pickEmoji(emoji)}>{emoji}</button>
          ))}
        </div>
        <div className="msg-composer-row">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={`Message ${group.name}…`}
            maxLength={2000}
          />
          <button type="submit" className="btn btn-primary btn-icon send-btn" disabled={!text.trim() || sending} aria-label="Send message">
            {sending ? <Spinner /> : <Send size={16} />}
          </button>
        </div>
      </form>

      {infoOpen && (
        <>
          <button type="button" className="msg-info-backdrop" onClick={() => setInfoOpen(false)} aria-label="Close group info" />
          <aside className="msg-info-panel group-info-panel">
            <div className="msg-info-head">
              <strong><Info size={14} /> Group info</strong>
              <button type="button" className="icon-btn" onClick={() => setInfoOpen(false)} aria-label="Close"><X size={14} /></button>
            </div>
            <div className="msg-info-body">
              <div className="msg-info-profile">
                <span className="group-avatar"><Users size={18} /></span>
                <div>
                  <strong>{group.name}</strong>
                  <span>{members.length} {members.length === 1 ? 'member' : 'members'} · {group.role}</span>
                </div>
              </div>

              {isManager && (
                <div className="msg-info-sec">
                  <span className="msg-info-label">Group name</span>
                  <form className="group-rename" onSubmit={saveRename}>
                    <input
                      className="input"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      maxLength={50}
                      placeholder="Group name"
                      aria-label="Group name"
                    />
                    <button
                      type="submit"
                      className="btn btn-ghost btn-sm"
                      disabled={renameBusy || renameValue.trim().length < 2 || renameValue.trim() === group.name}
                    >
                      {renameBusy ? <Spinner /> : 'Save'}
                    </button>
                  </form>
                </div>
              )}

              <div className="msg-info-sec">
                <span className="msg-info-label">Add members</span>
                <div className="search-input msg-search group-add-search">
                  <Search size={13} />
                  <input
                    className="input"
                    value={addQuery}
                    onChange={(event) => setAddQuery(event.target.value)}
                    placeholder="Search @username to add…"
                    aria-label="Search users to add"
                  />
                  {addQuery && (
                    <button type="button" className="icon-btn" onClick={() => { setAddQuery(''); setAddResults([]); }} aria-label="Clear search">
                      <X size={12} />
                    </button>
                  )}
                </div>
                {addSearching && <div className="msg-list-loading"><Spinner /></div>}
                {addQuery.trim() && !addSearching && addResults.length === 0 && (
                  <p className="group-hint">No new user found.</p>
                )}
                {addResults.map((person) => (
                  <div key={person.id} className="group-member-row">
                    <Avatar src={person.avatarUrl} name={person.displayName} color={person.avatarColor} size="sm" />
                    <span className="meta">
                      <strong>{person.displayName}</strong>
                      <span>@{person.username}</span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm group-mini-btn"
                      onClick={() => addMember(person.username)}
                      disabled={addBusy === person.username}
                    >
                      {addBusy === person.username ? <Spinner /> : <Plus size={12} />} Add
                    </button>
                  </div>
                ))}
              </div>

              <div className="msg-info-sec">
                <span className="msg-info-label">Members ({members.length})</span>
                {members.map((member) => {
                  const canRemove = member.role !== 'owner' && member.id !== user?.id && isManager;
                  return (
                    <div key={member.id} className="group-member-row">
                      <Avatar
                        src={member.avatarUrl}
                        name={member.displayName || member.username}
                        color={member.avatarColor}
                        size="sm"
                      />
                      <span className="meta">
                        <strong>
                          {member.displayName || `@${member.username}`}
                          {member.id === user?.id && <em className="group-you">You</em>}
                        </strong>
                        <span>@{member.username}</span>
                      </span>
                      {member.role !== 'member' && (
                        <span className={cx('group-role', member.role)}>{member.role}</span>
                      )}
                      {canRemove && (
                        <button
                          type="button"
                          className="icon-btn group-remove"
                          onClick={() => removeMember(member)}
                          disabled={removeBusy === member.id}
                          aria-label={`Remove ${member.displayName || member.username}`}
                          title="Remove from group"
                        >
                          {removeBusy === member.id ? <Spinner /> : <X size={13} />}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn btn-ghost btn-sm group-leave"
                onClick={leaveGroup}
                disabled={leaveBusy}
              >
                {leaveBusy ? <Spinner /> : <LogOut size={13} />} Leave group
              </button>
            </div>
          </aside>
        </>
      )}
    </>
  );
}
