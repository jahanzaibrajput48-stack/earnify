const KEY = 'earnify-accounts';

export const MAX_ACCOUNTS = 5;

export function loadAccounts() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((item) => item && item.token && item.username).slice(0, MAX_ACCOUNTS);
  } catch {
    return [];
  }
}

function persist(list) {
  localStorage.setItem(KEY, JSON.stringify(list));
  window.dispatchEvent(new Event('earnify:accounts'));
}

export function saveAccount(account) {
  const list = [account, ...loadAccounts().filter((item) => item.username !== account.username)]
    .slice(0, MAX_ACCOUNTS);
  persist(list);
  return list;
}

export function forgetAccount(username) {
  const list = loadAccounts().filter((item) => item.username !== username);
  persist(list);
  return list;
}
