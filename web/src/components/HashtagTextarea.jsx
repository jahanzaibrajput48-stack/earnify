import { useEffect, useRef, useState } from 'react';
import { Flame, Hash } from 'lucide-react';
import { api } from '../lib/api.js';
import { cx, formatNumber } from '../lib/format.js';

const cache = new Map();
const CLOSED = { open: false, query: '', start: 0, end: 0 };

function detectTag(text, cursor) {
  const before = text.slice(0, cursor);
  const match = before.match(/(^|[\s([{])#([\p{L}\p{N}_]{0,40})$/u);
  if (!match) return null;
  const query = match[2];
  return { query, start: cursor - query.length - 1, end: cursor };
}

export function HashtagTextarea({ value, onValueChange, className = '', ...props }) {
  const ref = useRef(null);
  const reqSeq = useRef(0);
  const [state, setState] = useState(CLOSED);
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!state.open) return undefined;
    const q = state.query.toLowerCase();
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cache.has(q)) {
        setItems(cache.get(q));
        setActive(0);
        return;
      }
      setLoading(true);
      const seq = ++reqSeq.current;
      try {
        const data = await api.get(`/hashtags/suggest?q=${encodeURIComponent(q)}`);
        if (cancelled || seq !== reqSeq.current) return;
        const list = data.items || [];
        cache.set(q, list);
        setItems(list);
        setActive(0);
      } catch {
        if (!cancelled && seq === reqSeq.current) setItems([]);
      } finally {
        if (!cancelled && seq === reqSeq.current) setLoading(false);
      }
    }, q ? 140 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state.open, state.query]);

  const syncFromCursor = (text, cursor) => {
    const hit = detectTag(text, cursor);
    if (!hit) {
      setState((prev) => (prev.open ? CLOSED : prev));
      return;
    }
    setState((prev) => (prev.open && prev.query === hit.query && prev.start === hit.start ? prev : { open: true, ...hit }));
  };

  const handleChange = (event) => {
    const next = event.target.value;
    onValueChange(next);
    syncFromCursor(next, event.target.selectionStart ?? next.length);
  };

  const handleSelect = (event) => {
    const node = event.currentTarget;
    if (node.selectionStart !== node.selectionEnd) return;
    syncFromCursor(node.value, node.selectionStart);
  };

  const choose = (item) => {
    if (!item) return;
    const node = ref.current;
    const current = node ? node.value : value;
    const next = `${current.slice(0, state.start)}#${item.tag} ${current.slice(state.end)}`;
    onValueChange(next);
    setState(CLOSED);
    requestAnimationFrame(() => {
      if (!node) return;
      const pos = state.start + item.tag.length + 2;
      node.focus();
      node.setSelectionRange(pos, pos);
    });
  };

  const handleKeyDown = (event) => {
    if (event.nativeEvent?.isComposing) return;
    if (!state.open || !items.length) {
      if (event.key === 'Escape' && state.open) setState(CLOSED);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (index + 1) % items.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (index - 1 + items.length) % items.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      choose(items[active] || items[0]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setState(CLOSED);
    }
  };

  const handleBlur = () => {
    window.setTimeout(() => setState(CLOSED), 140);
  };

  const showList = state.open && (items.length > 0 || loading);

  return (
    <div className="hashtag-field">
      <textarea
        ref={ref}
        {...props}
        className={className}
        value={value}
        onChange={handleChange}
        onSelect={handleSelect}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
      />
      {showList && (
        <div className="hashtag-suggest" role="listbox" aria-label="Hashtag suggestions">
          <div className="hashtag-suggest-head">
            <Flame size={11} />
            {state.query ? <>Top hashtags for #{state.query}</> : 'Top hashtags'}
          </div>
          {items.map((item, index) => (
            <button
              key={item.tag}
              type="button"
              role="option"
              aria-selected={index === active}
              className={cx('hashtag-suggest-item', index === active && 'active')}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(item)}
            >
              <span className="tag"><Hash size={12} />{item.tag}</span>
              <span className="count">{formatNumber(item.postCount)} posts</span>
            </button>
          ))}
          {!items.length && loading && <div className="hashtag-suggest-empty">Finding hashtags…</div>}
        </div>
      )}
    </div>
  );
}
