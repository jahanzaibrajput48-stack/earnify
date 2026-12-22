import { useState } from 'react';
import { initials } from '../lib/format.js';

const sizeClass = {
  xs: 'avatar-xs',
  sm: 'avatar-sm',
  md: 'avatar-md',
  lg: 'avatar-lg',
  xl: 'avatar-xl',
  '2xl': 'avatar-2xl',
};

export function Avatar({
  src,
  name = '',
  color = '#F43F5E',
  size = 'md',
  className = '',
  ring = false,
}) {
  const [broken, setBroken] = useState(false);
  return (
    <span
      className={`avatar ${sizeClass[size] || 'avatar-md'} ${ring ? 'avatar-ring' : ''} ${className}`}
      style={{ background: `linear-gradient(145deg, ${color}, #1B1026 78%)` }}
      title={name}
    >
      {src && !broken ? (
        <img src={src} alt={name} loading="lazy" onError={() => setBroken(true)} />
      ) : (
        initials(name || 'E')
      )}
    </span>
  );
}

export function AvatarStack({ users = [], max = 4, size = 'sm' }) {
  return (
    <span className="avatar-stack">
      {users.slice(0, max).map((u, index) => (
        <Avatar key={u.id || `${u.name}-${index}`} src={u.avatarUrl} name={u.displayName || u.name} color={u.avatarColor || u.color} size={size} />
      ))}
    </span>
  );
}
