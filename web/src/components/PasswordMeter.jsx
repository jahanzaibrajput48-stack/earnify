import { Check, X } from 'lucide-react';

const COMMON = new Set([
  'password', 'password1', 'password123', 'passw0rd', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyui', 'abc12345', 'abcd1234', 'iloveyou1', 'welcome1', 'admin123',
  'letmein1', 'earnify123', 'earnify1234', 'earnify1', 'changeme1', '11111111', '00000000',
]);

export function passwordCheck(pw = '') {
  const value = String(pw || '');
  const rules = [
    { key: 'len', label: 'At least 8 characters', ok: value.length >= 8 && value.length <= 72 },
    { key: 'upper', label: 'One uppercase letter (A–Z)', ok: /[A-Z]/.test(value) },
    { key: 'lower', label: 'One lowercase letter (a–z)', ok: /[a-z]/.test(value) },
    { key: 'digit', label: 'One number (0–9)', ok: /[0-9]/.test(value) },
    { key: 'special', label: 'One symbol (#, @, ! …)', ok: /[^A-Za-z0-9]/.test(value) },
    { key: 'safe', label: 'Not a common or repeated password', ok: value.length > 0 && !COMMON.has(value.toLowerCase()) && !/^(.)\1+$/.test(value) },
  ];
  const okCount = rules.filter((r) => r.ok).length;
  const requiredOk = okCount === rules.length;
  let score = 0;
  if (value) {
    if (requiredOk) score = value.length >= 12 ? 4 : 3;
    else score = Math.min(2, Math.max(1, okCount - 2));
  }
  const label = !requiredOk ? 'Too weak' : score >= 4 ? 'Very strong' : 'Strong';
  const level = !requiredOk ? 'weak' : score >= 4 ? 'best' : 'good';
  return { value, rules, requiredOk, score, label, level };
}

export function passwordProblem(pw = '') {
  const value = String(pw || '');
  if (value.length < 8) return 'Use at least 8 characters for your password.';
  if (value.length > 72) return 'Password is too long.';
  if (!/[A-Z]/.test(value)) return 'Password must include at least one uppercase letter (A–Z).';
  if (!/[a-z]/.test(value)) return 'Password must include at least one lowercase letter (a–z).';
  if (!/[0-9]/.test(value)) return 'Password must include at least one number (0–9).';
  if (!/[^A-Za-z0-9]/.test(value)) return 'Password must include at least one special character (#, @, ! …).';
  if (/^(.)\1+$/.test(value)) return 'Password is too simple. Avoid repeating one character.';
  if (COMMON.has(value.toLowerCase())) return 'This password is too common. Pick a stronger one.';
  return '';
}

export function PasswordMeter({ value }) {
  if (!value) return null;
  const state = passwordCheck(value);
  return (
    <div className={`pw-meter pw-${state.level}`} aria-live="polite">
      <div className="pw-head">
        <div className="pw-bars" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={i < state.score ? 'on' : ''} />
          ))}
        </div>
        <span className="pw-label">{state.label}</span>
      </div>
      <ul className="pw-rules">
        {state.rules.map((r) => (
          <li key={r.key} className={r.ok ? 'ok' : 'bad'}>
            {r.ok ? <Check size={12} /> : <X size={12} />}
            <span>{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CapsLockHint({ show }) {
  if (!show) return null;
  return <div className="caps-hint">Caps Lock is ON — passwords are case-sensitive.</div>;
}
