import { useCallback, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';

const KIND_TO_STAT = { like: 'likes', save: 'saves', repost: 'reposts' };
const KIND_TO_VIEWER = { like: 'liked', save: 'saved', repost: 'reposted' };

export function usePostActions(post, onUpdate) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(null);

  const toggle = useCallback(
    async (kind) => {
      if (busy) return;
      setBusy(kind);
      try {
        const { active, count } = await api.post(`/posts/${post.id}/${kind}`);
        const statKey = KIND_TO_STAT[kind];
        const viewerKey = KIND_TO_VIEWER[kind];
        onUpdate?.({
          ...post,
          stats: { ...post.stats, [statKey]: count },
          viewer: { ...post.viewer, [viewerKey]: active },
        });
        if (kind === 'repost' && active) toast('Reposted to your followers');
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        setBusy(null);
      }
    },
    [post, busy, onUpdate, toast],
  );

  const registerShare = useCallback(async () => {
    try {
      const { shares } = await api.post(`/posts/${post.id}/share`);
      onUpdate?.({ ...post, shares });
    } catch {
      /* sharing should never block the UX */
    }
  }, [post, onUpdate]);

  const toggleFollow = useCallback(async () => {
    if (busy) return;
    setBusy('follow');
    try {
      const following = !post.viewer.following;
      if (following) await api.post(`/users/${post.author.id}/follow`);
      else await api.delete(`/users/${post.author.id}/follow`);
      onUpdate?.({ ...post, viewer: { ...post.viewer, following } });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(null);
    }
  }, [post, busy, onUpdate, toast]);

  const setCommentCount = useCallback(
    (comments) => onUpdate?.({ ...post, stats: { ...post.stats, comments } }),
    [post, onUpdate],
  );

  return { busy, toggle, toggleFollow, registerShare, setCommentCount };
}
