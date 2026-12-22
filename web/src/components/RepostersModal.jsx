import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck, Repeat2 } from 'lucide-react';
import { Avatar } from './Avatar.jsx';
import { EmptyState, Modal, Spinner } from './ui.jsx';
import { useApp } from '../context/AppContext.jsx';
import { api } from '../lib/api.js';
import { cx, formatNumber, timeAgo } from '../lib/format.js';

export function RepostersModal({ post, open, onClose }) {
  const { user, toast } = useApp();
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!open || !post) return undefined;
    let cancelled = false;
    setLoading(true);
    setItems([]);
    api.get(`/posts/${post.id}/reposters`)
      .then((data) => {
        if (cancelled) return;
        setItems(data.items || []);
        setTotal(Number(data.total || 0));
      })
      .catch((error) => !cancelled && toast(error.message, 'error'))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [open, post, toast]);

  const toggleFollow = async (person) => {
    setBusy(person.id);
    try {
      if (person.isFollowing) await api.delete(`/users/${person.id}/follow`);
      else await api.post(`/users/${person.id}/follow`);
      setItems((current) => current.map((item) => (
        item.id === person.id
          ? { ...item, isFollowing: !item.isFollowing, followers: item.followers + (item.isFollowing ? -1 : 1) }
          : item
      )));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!post) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Reposted by"
      subtitle={`${formatNumber(total)} creator${total === 1 ? '' : 's'} shared this to their followers`}
    >
      {loading ? (
        <div className="col center" style={{ padding: 40 }}><Spinner /></div>
      ) : items.length === 0 ? (
        <EmptyState icon={Repeat2} title="No reposts yet">
          Hold the repost button on any video to see who has amplified it.
        </EmptyState>
      ) : (
        <div className="reposter-list">
          {items.map((person) => (
            <div key={person.id} className="reposter-row">
              <Link to={`/u/${person.username}`} className="reposter-avatar" onClick={onClose}>
                <Avatar src={person.avatarUrl} name={person.displayName} color={person.avatarColor} size="sm" />
              </Link>
              <div className="meta">
                <Link to={`/u/${person.username}`} onClick={onClose}>
                  <strong>
                    {person.displayName}
                    {person.monetizationVerified && <BadgeCheck size={11} className="verified-tick" />}
                  </strong>
                </Link>
                <span>@{person.username} · {formatNumber(person.followers)} followers · {timeAgo(person.repostedAt)}</span>
              </div>
              {person.id !== user?.id && (
                <button
                  type="button"
                  className={cx('btn btn-sm btn-round', person.isFollowing ? 'btn-ghost' : 'btn-primary')}
                  onClick={() => toggleFollow(person)}
                  disabled={busy === person.id}
                >
                  {busy === person.id ? <Spinner /> : person.isFollowing ? 'Following' : 'Follow'}
                </button>
              )}
            </div>
          ))}
          {total > items.length && (
            <p className="fs-10 muted center" style={{ paddingTop: 8 }}>
              Showing the latest {items.length} of {formatNumber(total)} reposts
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
