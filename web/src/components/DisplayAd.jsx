import { ArrowUpRight, Megaphone } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';

export function DisplayAd({ ad }) {
  const { toast } = useApp();
  if (!ad) return null;

  const visit = async () => {
    try {
      const data = await api.post(`/ads/display/${ad.id}/click`);
      if (!data.ctaUrl) {
        toast('This offer has no link attached.', 'info');
        return;
      }
      const url = new URL(data.ctaUrl);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        window.open(url.href, '_blank', 'noopener,noreferrer');
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  return (
    <article className="display-ad">
      <header className="da-head">
        <span className="da-chip"><Megaphone size={11} /> Sponsored</span>
        <span className="da-advertiser">{ad.advertiser}</span>
      </header>
      <div
        className="da-visual"
        style={{
          backgroundImage: `url(${ad.thumbnailUrl || `https://picsum.photos/seed/ad-${ad.id}/1200/500`})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      >
        <span className="da-visual-shade" />
      </div>
      <div className="da-body">
        <strong>{ad.title}</strong>
        {ad.description && <p>{ad.description}</p>}
        <button type="button" className="btn btn-ghost btn-sm da-cta" onClick={visit}>
          Learn more <ArrowUpRight size={13} />
        </button>
      </div>
    </article>
  );
}
