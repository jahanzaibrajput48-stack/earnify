import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';
import { CoinMark } from '../components/Coin.jsx';

export function NotFound() {
  return (
    <div className="not-found">
      <div className="nf-coin"><CoinMark size={64} /></div>
      <span className="nf-code mono">404</span>
      <h1>This reel slipped out of the feed.</h1>
      <p>The page you're looking for doesn't exist, was removed, or the link is incomplete.</p>
      <div className="row gap-8 wrap" style={{ justifyContent: 'center' }}>
        <Link to="/" className="btn btn-primary"><ArrowLeft size={15} /> Back home</Link>
        <Link to="/explore" className="btn btn-ghost"><Compass size={15} /> Explore instead</Link>
      </div>
    </div>
  );
}
