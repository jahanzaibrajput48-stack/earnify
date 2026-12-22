import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from './Avatar.jsx';
import { Skeleton } from './ui.jsx';
import { StoryComposer } from './StoryComposer.jsx';
import { StoryViewer } from './StoryViewer.jsx';
import { cx } from '../lib/format.js';

export function StoriesRow() {
  const { user } = useApp();
  const navigate = useNavigate();
  const [groups, setGroups] = useState(null);
  const [liveUsers, setLiveUsers] = useState([]);
  const [viewIndex, setViewIndex] = useState(null);
  const [composerOpen, setComposerOpen] = useState(false);

  const load = useCallback(() => {
    api.get('/stories')
      .then((data) => {
        setGroups(data.groups || []);
        setLiveUsers(data.liveUsers || []);
      })
      .catch(() => setGroups([]));
  }, []);

  useEffect(load, [load]);

  const ownIndex = groups?.findIndex((group) => group.user.id === user?.id) ?? -1;
  const own = ownIndex >= 0 ? groups[ownIndex] : null;
  const liveIds = new Set(liveUsers.map((entry) => entry.user.id));
  const others = groups?.filter((group) => group.user.id !== user?.id && !liveIds.has(group.user.id)) ?? [];

  const openOwn = () => {
    if (own) setViewIndex(ownIndex);
    else setComposerOpen(true);
  };

  return (
    <>
      <div className="home-stories" aria-label="Stories">
        <div className="story-item">
          <button type="button" className={cx('story-ring', !own && 'story-ring-add', 'story-own')} onClick={openOwn} aria-label={own ? 'View your story' : 'Add a story'}>
            <Avatar src={user?.avatarUrl} name={user?.displayName} color={user?.avatarColor} size="lg" />
            <span className="story-plus"><Plus size={11} /></span>
          </button>
          <button type="button" className="story-name story-name-btn" onClick={own ? openOwn : () => setComposerOpen(true)}>
            Your story
          </button>
        </div>

        {groups === null && [0, 1, 2, 3, 4].map((index) => (
          <span key={index} className="story-item">
            <Skeleton style={{ width: 58, height: 58, borderRadius: '50%' }} />
            <Skeleton style={{ width: 44, height: 9, marginTop: 6 }} />
          </span>
        ))}

        {liveUsers.map((entry) => (
          <button
            key={`live-${entry.postId}`}
            type="button"
            className="story-item story-item-btn story-item-live"
            onClick={() => navigate(`/live/${entry.postId}`)}
            aria-label={`${entry.user.displayName} is live — tap to watch`}
          >
            <span className="story-ring is-live">
              <Avatar src={entry.user.avatarUrl} name={entry.user.displayName} color={entry.user.avatarColor} size="lg" />
              <span className="story-live-tag">LIVE</span>
            </span>
            <span className="story-name">{entry.user.displayName.split(' ')[0]}</span>
          </button>
        ))}

        {others.map((group) => {
          const index = groups.findIndex((entry) => entry.user.id === group.user.id);
          return (
            <button
              key={group.user.id}
              type="button"
              className="story-item story-item-btn"
              onClick={() => setViewIndex(index)}
              aria-label={`Open ${group.user.displayName}'s story`}
            >
              <span className={cx('story-ring', group.seenAll && 'seen')}>
                <Avatar src={group.user.avatarUrl} name={group.user.displayName} color={group.user.avatarColor} size="lg" />
              </span>
              <span className="story-name">{group.user.displayName.split(' ')[0]}</span>
            </button>
          );
        })}

      </div>

      {viewIndex !== null && groups && groups[viewIndex] && (
        <StoryViewer
          groups={groups}
          startIndex={viewIndex}
          onClose={() => setViewIndex(null)}
          onChanged={(next) => setGroups(next)}
        />
      )}

      <StoryComposer
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onPosted={() => { load(); setViewIndex(null); }}
      />
    </>
  );
}
