import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Check, Plus, X } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from './Avatar.jsx';
import { Spinner } from './ui.jsx';
import { MAX_ACCOUNTS } from '../lib/accounts.js';
import { cx } from '../lib/format.js';
import { useBackHandler } from '../lib/backNav.js';

export function AccountSwitcher({ open, onClose }) {
  const {
    user, accounts, switchAccount, forgetSavedAccount, toast,
  } = useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState('');
  useBackHandler(() => onClose?.(), open);

  if (!open) return null;

  const currentUnsaved = user && !accounts.some((item) => item.username === user.username);

  const doSwitch = async (account) => {
    if (busy || account.username === user?.username) return;
    setBusy(account.username);
    try {
      await switchAccount(account.token);
      toast(`Switched to @${account.username}`, 'success');
      onClose();
      navigate('/', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const addAccount = () => {
    onClose();
    navigate('/auth?add=1&next=/profile');
  };

  return createPortal(
    <>
      <button type="button" className="account-switch-backdrop" aria-label="Close account switcher" onClick={onClose} />
      <div className="account-switch-sheet" role="dialog" aria-label="Switch account">
        <span className="sheet-grip" />
        <div className="sheet-head">
          <strong>Switch account</strong>
          <span>{accounts.length} of {MAX_ACCOUNTS}</span>
        </div>
        <div className="switch-list">
          {currentUnsaved && (
            <div className="switch-row active">
              <div className="switch-main">
                <Avatar src={user.avatarUrl} name={user.displayName} color={user.avatarColor} size="sm" />
                <span className="meta">
                  <strong>{user.displayName}</strong>
                  <span>@{user.username}</span>
                </span>
                <Check size={16} className="switch-check" />
              </div>
            </div>
          )}
          {accounts.map((account) => {
            const active = account.username === user?.username;
            return (
              <div key={account.username} className={cx('switch-row', active && 'active')}>
                <button
                  type="button"
                  className="switch-main"
                  onClick={() => doSwitch(account)}
                  disabled={active || Boolean(busy)}
                >
                  <Avatar src={account.avatarUrl} name={account.displayName} color={account.avatarColor} size="sm" />
                  <span className="meta">
                    <strong>{account.displayName}</strong>
                    <span>@{account.username}</span>
                  </span>
                  {busy === account.username ? <Spinner /> : active ? <Check size={16} className="switch-check" /> : null}
                </button>
                {!active && (
                  <button
                    type="button"
                    className="switch-remove"
                    aria-label={`Remove @${account.username} from this device`}
                    onClick={() => forgetSavedAccount(account.username)}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {accounts.length < MAX_ACCOUNTS && (
          <button type="button" className="switch-add" onClick={addAccount}>
            <span className="switch-add-icon"><Plus size={15} /></span> Add account
          </button>
        )}
      </div>
    </>,
    document.body,
  );
}
