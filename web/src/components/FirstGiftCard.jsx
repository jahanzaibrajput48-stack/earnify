import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Gift, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { formatEfy } from '../lib/format.js';

export function FirstGiftCard() {
  const { user } = useApp();
  const [info, setInfo] = useState(null);
  const [hidden, setHidden] = useState(false);

  const dismissKey = user ? `earnify.firstGiftDismissed:${user.id}` : '';

  useEffect(() => {
    if (!user || !dismissKey) return undefined;
    try {
      if (localStorage.getItem(dismissKey) === '1') {
        setHidden(true);
        return undefined;
      }
    } catch { /* storage unavailable */ }
    let alive = true;
    api.get('/live/gifts')
      .then((res) => {
        if (!alive) return;
        const items = (res.items || []).filter((item) => item.currency !== 'diamond');
        const cheapest = items.reduce((min, item) => Math.min(min, Number(item.priceEfy) || 0), Infinity);
        setInfo({
          hasSentGift: Boolean(res.hasSentGift),
          balance: Number(res.balance) || 0,
          cheapest: Number.isFinite(cheapest) ? cheapest : 1,
          bonus: Number(res.firstGiftBonusEfy) || 30,
        });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [user, dismissKey]);

  if (!user || hidden || !info || info.hasSentGift || info.balance < info.cheapest) return null;

  const dismiss = () => {
    setHidden(true);
    try { localStorage.setItem(dismissKey, '1'); } catch { /* ignore */ }
  };

  return (
    <div className="firstgift-card">
      <span className="firstgift-icon"><Gift size={18} /></span>
      <div className="firstgift-text">
        <strong>Send your first gift</strong>
        <span>
          Gifts start at just {formatEfy(info.cheapest)} EFY. Your first gift earns a {formatEfy(info.bonus)} EFY bonus!
        </span>
      </div>
      <Link to="/live" className="btn btn-primary btn-sm firstgift-cta" onClick={dismiss}>
        Watch a live
      </Link>
      <button type="button" className="firstgift-close" onClick={dismiss} aria-label="Dismiss first gift tip">
        <X size={14} />
      </button>
    </div>
  );
}
