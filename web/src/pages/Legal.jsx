import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, FileText, Mail, Megaphone, ShieldCheck, UsersRound,
} from 'lucide-react';
import { CoinMark } from '../components/Coin.jsx';

const CONTACT_EMAIL = 'jahanzaibrajput48@gmail.com';
const UPDATED = '16 December 2026';

function LegalLayout({ icon: Icon, eyebrow, title, intro, children }) {
  return (
    <div className="legal-shell">
      <header className="legal-top">
        <Link to="/" className="legal-brand">
          <CoinMark size={30} />
          <span>Earn<em>ify</em></span>
        </Link>
        <nav className="legal-nav" aria-label="Legal documents">
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/guidelines">Guidelines</Link>
          <Link to="/cookies">Cookies &amp; Ads</Link>
          <Link to="/contact">Contact</Link>
        </nav>
      </header>
      <main className="legal-main">
        <article className="legal-card">
          <div className="legal-head">
            <span className="eyebrow"><Icon size={12} /> {eyebrow}</span>
            <h1>{title}</h1>
            <p className="legal-intro">{intro}</p>
            <span className="legal-updated">Last updated: {UPDATED}</span>
          </div>
          <div className="legal-body">{children}</div>
          <div className="legal-foot">
            <Link to="/auth" className="btn btn-ghost btn-sm"><ArrowLeft size={13} /> Back to Earnify</Link>
            <span>Questions? Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></span>
          </div>
        </article>
      </main>
    </div>
  );
}

export function Terms() {
  return (
    <LegalLayout
      icon={FileText}
      eyebrow="Legal"
      title="Terms of Service"
      intro="These terms govern your use of Earnify, including creator tools and EarnCoin (EFY) balances. By creating an account you agree to them."
    >
      <h2>1. Who we are</h2>
      <p>
        Earnify is a creator-economy social platform operated from Pakistan ("Earnify", "we", "us").
        You can reach us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>

      <h2>2. Eligibility and accounts</h2>
      <ul>
        <li>You must be at least 18 years old, or the age of majority in your country, to use Earnify.</li>
        <li>You must provide accurate information and keep your Gmail address and password secure. You are responsible for activity on your account.</li>
        <li>One person should not operate multiple accounts to abuse rewards, referrals, boosts or giveaways.</li>
        <li>Gmail OTP verification is required to unlock wallets, transfers, trading and withdrawals.</li>
      </ul>

      <h2>3. EarnCoin (EFY) is a platform reward unit</h2>
      <ul>
        <li>EFY is a virtual unit used inside Earnify to reward engagement, referrals and creator activity. It is not a bank deposit, security, investment or legal tender.</li>
        <li>EFY balances, conversion rates, fees, bonuses, ad rewards and withdrawal availability are controlled by Earnify and may change or pause to prevent abuse or comply with law.</li>
        <li>Withdrawals are subject to verification, limits and review. Earnify may reject or reverse transactions that appear fraudulent, duplicated, collusive or abusive.</li>
        <li>You are responsible for any taxes that apply to rewards or payouts you receive.</li>
      </ul>

      <h2>4. Your content and licence</h2>
      <ul>
        <li>You keep ownership of the photos, videos, captions, comments, live streams and other content you upload ("Your Content").</li>
        <li>You grant Earnify a worldwide, non-exclusive, royalty-free licence to host, store, reproduce, resize, display and distribute Your Content on Earnify so we can operate the service.</li>
        <li>You confirm you own Your Content or have permission to post it. Do not download or re-upload other people's content without permission or without removing someone else's watermark.</li>
        <li>If you believe content infringes your rights, email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> with the link, a description of the work and your contact details. We remove or restrict reported content while we review it.</li>
      </ul>

      <h2>5. Acceptable use</h2>
      <p>
        Your use of Earnify must follow our <Link to="/guidelines">Community Guidelines</Link>. In addition you agree not to:
      </p>
      <ul>
        <li>Scrape, reverse engineer, overload or disrupt the platform, or bypass verification, rate limits or moderation.</li>
        <li>Use bots, scripts, fake accounts or coordinated schemes to inflate views, likes, follows, rewards or referrals.</li>
        <li>Wash-trade EFY, or engineer transfers or gift races to move funds between accounts you control.</li>
        <li>Upload malware, phishing links, spam or content that is illegal under Pakistani law or the law where you live.</li>
      </ul>

      <h2>6. Moderation and enforcement</h2>
      <p>
        We may label, limit, remove content or suspend or delete accounts that break these terms or our guidelines.
        Content flagged by our automated safety checks may be restricted while it is reviewed.
        Serious violations — especially content involving minors — may be reported to law enforcement.
      </p>

      <h2>7. Suspension, termination and account deletion</h2>
      <p>
        You can delete your account at any time from Settings → Privacy &amp; data → Delete account.
        Deletion permanently removes your profile, posts, stories, messages, wallet and transaction history from the active platform, and revokes your sessions. We may keep limited records where required by law or to resolve fraud and security incidents.
        We may suspend or terminate accounts that violate these terms.
      </p>

      <h2>8. Disclaimers</h2>
      <p>
        Earnify is provided "as is" and "as available". We do not guarantee uninterrupted availability, error-free operation, a particular number of views or earnings, or that any content will stay online.
        Nothing on Earnify is financial, legal or tax advice.
      </p>

      <h2>9. Limitation of liability</h2>
      <p>
        To the maximum extent permitted by law, Earnify is not liable for indirect, incidental or consequential losses, loss of profits, data or goodwill arising from your use of the platform. Our total liability for any claim is limited to the amount of EFY involved in the disputed transaction.
      </p>

      <h2>10. Changes and governing law</h2>
      <p>
        We may update these terms as the platform changes; the updated date above will change. Continued use after an update means you accept the revised terms. These terms are governed by the laws of Pakistan, and courts in Pakistan have jurisdiction over disputes.
      </p>
    </LegalLayout>
  );
}

export function Privacy() {
  return (
    <LegalLayout
      icon={ShieldCheck}
      eyebrow="Privacy"
      title="Privacy Policy"
      intro="This policy explains what Earnify collects, why we collect it, and the choices you have — including deleting your account and data."
    >
      <h2>1. What we collect</h2>
      <ul>
        <li><strong>Account details:</strong> username, display name, Gmail address, mobile number, password hash (never plain text) and account type.</li>
        <li><strong>Content:</strong> posts, reels, stories, live streams, messages, comments, profile photo and banner, and the media you upload.</li>
        <li><strong>Activity:</strong> likes, comments, follows, views, watch-to-earn ad rewards, referrals, EFY wallet transactions, boosts and reports you send.</li>
        <li><strong>Technical and safety data:</strong> IP address used for admin audit logs, rate limiting and security, device/browser information, and automated 18+ content detection results.</li>
        <li><strong>Local storage:</strong> theme and playback preferences, and on your own device a saved-accounts list used by the multi-account switcher. The login session itself is an HttpOnly cookie.</li>
      </ul>

      <h2>2. How we use it</h2>
      <ul>
        <li>To create and secure your account, send Gmail OTP codes and keep you signed in.</li>
        <li>To run feeds, reels, stories, live streams, messaging and notifications.</li>
        <li>To calculate EFY rewards, referral commissions, boosts, payouts and platform fees.</li>
        <li>To detect abuse, fake engagement, adult content, fraud and security threats.</li>
        <li>To operate admin tools with an audit trail of administrative actions.</li>
      </ul>

      <h2>3. Cookies, storage and ads</h2>
      <p>
        We use strictly necessary cookies: an HttpOnly login cookie, a short-lived admin verification cookie for the control room, and an admin IP allowlist check. We also store a few preferences in your browser's local storage (theme, playback and volume settings, saved accounts on your device).
      </p>
      <p>
        Earnify shows sponsored posts from brands on the platform and may also use third-party advertising partners such as Google AdSense to display ads. When third-party ads are enabled and you allow ads, Google and its partners may use cookies and similar technologies to serve and measure ads, including personalised ads based on your interests. You can change your ad choice at any time in Settings → Privacy &amp; data → Ad preferences and read the details in our <Link to="/cookies">Cookie &amp; Advertising Policy</Link>. We do not sell your personal data.
      </p>

      <h2>4. Sharing and processors</h2>
      <ul>
        <li><strong>Email delivery:</strong> Gmail SMTP is used to deliver verification codes.</li>
        <li><strong>Network delivery:</strong> Cloudflare provides DNS and encrypted tunnel connectivity to our server.</li>
        <li><strong>Optional verification providers:</strong> Firebase/Twilio may be used if a sign-in method requires them.</li>
        <li><strong>Advertising partners:</strong> when third-party ads are enabled and you allow them, Google AdSense and its ad partners may receive technical data (such as IP address, device and browser information, and cookie identifiers) to serve and measure ads. You can decline these ads without losing access to Earnify.</li>
        <li><strong>Legal requests:</strong> We may disclose data if required by valid law or to protect users from serious harm.</li>
      </ul>
      <p>We do not sell personal data.</p>

      <h2>5. Security</h2>
      <p>
        Passwords are hashed with bcrypt, sessions use signed HttpOnly cookies that can be revoked, uploads are content-checked, and admin actions are written to an append-only audit log. No system is perfectly secure, so use a strong password and never share your Gmail OTP code.
      </p>

      <h2>6. Retention and deletion</h2>
      <p>
        We keep your data while your account is active. When you use <strong>Settings → Privacy &amp; data → Delete account</strong>, your account and associated content, wallet, messages, follows and engagement records are permanently deleted, and your sessions are revoked. Login codes expire automatically after 10 minutes. Some security and audit records may be retained for a limited period where needed to investigate fraud or meet legal obligations.
      </p>

      <h2>7. Your choices</h2>
      <ul>
        <li>Edit your profile, privacy and content-safety preferences in the app.</li>
        <li>Manage saved accounts on your own device; removing one only clears it from that device.</li>
        <li>Delete your account at any time from Settings → Privacy &amp; data.</li>
        <li>Contact <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> for privacy questions.</li>
      </ul>

      <h2>8. Children</h2>
      <p>Earnify is not intended for anyone under 18. If we learn that a child has created an account, we will remove it.</p>

      <h2>9. Changes</h2>
      <p>We may update this policy as the platform evolves. Material changes will be reflected by the "Last updated" date.</p>
    </LegalLayout>
  );
}

export function Guidelines() {
  return (
    <LegalLayout
      icon={UsersRound}
      eyebrow="Safety"
      title="Community Guidelines"
      intro="Earnify is a home for creators and brands. These rules keep it safe, honest and worth spending time on."
    >
      <h2>Respect people</h2>
      <ul>
        <li>No harassment, bullying, threats, doxxing or hate speech against anyone based on identity or belief.</li>
        <li>No impersonation of other creators, brands or Earnify itself.</li>
        <li>No private information of others — phone numbers, addresses, IDs — posted without consent.</li>
      </ul>

      <h2>Zero tolerance for child sexual abuse material</h2>
      <p>
        Any content that sexualises or exploits minors is strictly prohibited. We use automated checks and reports, remove such content immediately, suspend the account and report it to law enforcement. If you see it, report it and email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>

      <h2>Adult and sensitive content</h2>
      <ul>
        <li>Sexually explicit content and nudity are not allowed.</li>
        <li>Content that is sensitive must stay behind the platform's 18+ gate where enabled.</li>
        <li>No glorifying violence, self-harm, terrorism or illegal drugs; no graphic gore.</li>
      </ul>

      <h2>Stay honest</h2>
      <ul>
        <li>No spam, scams, phishing, fake giveaways or misleading money schemes.</li>
        <li>No bought or bot engagement, fake accounts, or coordinated like/follow rings to game rewards or referrals.</li>
        <li>No collusive trading, wash trading or gift-race recycling to move EFY between accounts you control.</li>
        <li>Label paid partnerships honestly when a brand pays you.</li>
      </ul>

      <h2>Respect intellectual property</h2>
      <ul>
        <li>Only upload content you created or have permission to use.</li>
        <li>Do not download or re-upload other platforms' content without permission, and do not strip watermarks.</li>
        <li>Use official embeds, licensed stock or credited reposts with the original creator's permission instead.</li>
      </ul>

      <h2>Reporting and enforcement</h2>
      <p>
        Use the in-app report options or email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> with a link and short description. Reports are reviewed by moderators. Depending on severity we may label content, limit distribution, remove it, or warn, suspend or delete the account. You can appeal a decision by replying to the same email.
      </p>
    </LegalLayout>
  );
}

export function CookieAds() {
  return (
    <LegalLayout
      icon={Megaphone}
      eyebrow="Legal"
      title="Cookie & Advertising Policy"
      intro="How Earnify uses cookies, local storage and advertising — including third-party ads — and how you stay in control."
    >
      <h2>1. What we store on your device</h2>
      <ul>
        <li><strong>Login cookie (strictly necessary):</strong> an HttpOnly, SameSite session cookie that keeps you signed in. It cannot be read by page scripts.</li>
        <li><strong>Admin cookie (strictly necessary):</strong> a short-lived cookie for the admin control room verification.</li>
        <li><strong>Preferences (local storage):</strong> theme, playback speed, reel volume, saved accounts on your device and your ad choice.</li>
      </ul>

      <h2>2. Ads on Earnify</h2>
      <ul>
        <li><strong>Sponsored posts:</strong> brands can run clearly labelled "Sponsored" posts and rewarded ad drops that pay EFY rewards. Rewards are always shown with the exact gross, fee and net amount before you claim.</li>
        <li><strong>Third-party ads (Google AdSense):</strong> when enabled by Earnify, Google AdSense may show display ads in the feed, post pages and Explore. These ads are marked "Ad". AdSense and its partners may use cookies and similar technologies to serve, personalise and measure ads.</li>
        <li><strong>Your choice:</strong> third-party ad scripts load only after you choose <em>Allow ads</em> in the consent bar. If you choose <em>No thanks</em>, Earnify still works normally and you can change your choice any time in Settings → Privacy &amp; data → Ad preferences.</li>
      </ul>

      <h2>3. Third-party advertising partners</h2>
      <p>
        When third-party ads are enabled, Google and its partners may process technical data such as your IP address, device and browser information, and cookie identifiers to deliver and measure ads. Google's use of advertising cookies is described in Google's own Privacy &amp; Terms and Ads Settings pages. Where required by law, we ask for your consent before personalised ads are shown.
      </p>
      <ul>
        <li>You can opt out of personalised Google ads through Google Ads Settings.</li>
        <li>You can withdraw or change your Earnify ad choice from Settings → Privacy &amp; data → Ad preferences.</li>
        <li>Blocking ads does not block Earnify features or your account.</li>
      </ul>

      <h2>4. No sale of personal data</h2>
      <p>We do not sell your personal data. We only share the technical data described above with advertising partners when third-party ads are enabled and you have allowed ads.</p>

      <h2>5. More information</h2>
      <p>
        For the full picture of what we collect and why, read our <Link to="/privacy">Privacy Policy</Link>. Questions? Contact us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </LegalLayout>
  );
}

export function Contact() {
  const [params] = useSearchParams();
  const topic = params.get('topic') || '';
  const cards = [
    {
      key: 'support',
      icon: UsersRound,
      title: 'Help & support',
      text: 'Login, Gmail OTP, wallet, EFY rewards, withdrawals, creator tools or live streaming.',
      subject: 'Earnify support request',
    },
    {
      key: 'report',
      icon: ShieldCheck,
      title: 'Report a problem or content',
      text: 'Report abuse, impersonation, spam, adult content, copyright takedown or a bug in the app. Include links and screenshots.',
      subject: 'Earnify report',
    },
    {
      key: 'privacy',
      icon: FileText,
      title: 'Privacy & data requests',
      text: 'Ask a privacy question or request account and data deletion. You can also delete your account yourself from Settings.',
      subject: 'Earnify privacy request',
    },
    {
      key: 'ads',
      icon: Megaphone,
      title: 'Advertising & partnerships',
      text: 'Run a sponsored post, brand campaign or ask about advertising on Earnify.',
      subject: 'Earnify advertising enquiry',
    },
  ];

  return (
    <LegalLayout
      icon={Mail}
      eyebrow="Contact"
      title="Contact Earnify"
      intro="Real people read these emails. Pick the topic that fits and write to us — we usually reply within 2–3 working days."
    >
      <h2 id="support">How to reach us</h2>
      <ul>
        <li><strong>Email:</strong> <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> — this is the only official Earnify support address.</li>
        <li><strong>Safety first:</strong> Earnify will never ask for your password or Gmail OTP code over chat, email or social media.</li>
        <li><strong>Reports in the app:</strong> use the report option on any post, reel, comment or live room for the fastest review.</li>
      </ul>

      <div className="legal-contact-grid">
        {cards.map((card) => {
          const Icon = card.icon;
          const href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(card.subject)}`;
          return (
            <a
              key={card.key}
              href={href}
              className={`legal-contact-card${topic === card.key ? ' is-active' : ''}`}
              id={card.key === 'report' ? 'report' : undefined}
            >
              <Icon size={17} />
              <strong>{card.title}</strong>
              <span>{card.text}</span>
              <em>Email us <ArrowLeft size={11} style={{ transform: 'rotate(180deg)' }} /></em>
            </a>
          );
        })}
      </div>

      <h2 id="about">About Earnify</h2>
      <p>
        Earnify is a creator-economy social platform operated from Pakistan. Creators share reels, posts, stories and live streams, earn EFY rewards from ads and engagement, grow a following, and can unlock monetisation and withdrawals. Brands can run sponsored posts and campaigns through the platform.
      </p>
      <ul>
        <li><strong>Official site:</strong> earnify.dpdns.org</li>
        <li><strong>For users under 18:</strong> Earnify is not intended for anyone under 18.</li>
        <li><strong>EFY:</strong> a platform reward unit, not a bank deposit, security or legal tender. Details are in the <Link to="/terms">Terms of Service</Link>.</li>
        <li><strong>Legal &amp; policies:</strong> <Link to="/terms">Terms</Link>, <Link to="/privacy">Privacy Policy</Link>, <Link to="/guidelines">Community Guidelines</Link>, <Link to="/cookies">Cookie &amp; Advertising Policy</Link>.</li>
      </ul>
    </LegalLayout>
  );
}
