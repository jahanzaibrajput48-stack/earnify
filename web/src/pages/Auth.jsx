import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clapperboard,
  Eye,
  EyeOff,
  Gem,
  ImagePlus,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { CoinMark } from '../components/Coin.jsx';
import { Spinner } from '../components/ui.jsx';
import { PasswordMeter, CapsLockHint, passwordProblem } from '../components/PasswordMeter.jsx';
import { ApkDownloadLink } from '../components/ApkDownload.jsx';
import { cx } from '../lib/format.js';

const DEFAULT_REFERRAL = 'earnify';
const REG_STEP_TITLES = ['Name & age', 'Username', 'Gmail', 'Gmail OTP', 'Password & terms'];

function parseReferral(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const link = raw.match(/[?&]ref=([^&\s]+)/i);
  const source = link ? decodeURIComponent(link[1]) : raw;
  return source.replace(/^@/, '').trim().toLowerCase();
}

function OtpBoxes({ digits, setDigits, disabled }) {
  const refs = useRef([]);

  const setAt = (index, value) => {
    const clean = value.replace(/\D/g, '');
    if (!clean) {
      setDigits((current) => current.map((d, i) => (i === index ? '' : d)));
      return;
    }
    if (clean.length > 1) {
      const next = [...digits];
      clean.slice(0, 6 - index).split('').forEach((ch, offset) => {
        next[index + offset] = ch;
      });
      setDigits(next);
      const last = Math.min(5, index + clean.length - 1);
      refs.current[last]?.focus();
      return;
    }
    setDigits((current) => current.map((d, i) => (i === index ? clean : d)));
    if (index < 5) refs.current[index + 1]?.focus();
  };

  return (
    <div className="otp-grid">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(node) => { refs.current[index] = node; }}
          className="otp-input"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          value={digit}
          autoFocus={index === 0}
          disabled={disabled}
          aria-label={`Digit ${index + 1}`}
          onChange={(event) => setAt(index, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && !digits[index] && index > 0) refs.current[index - 1]?.focus();
            if (event.key === 'ArrowLeft' && index > 0) refs.current[index - 1]?.focus();
            if (event.key === 'ArrowRight' && index < 5) refs.current[index + 1]?.focus();
          }}
          onPaste={(event) => {
            event.preventDefault();
            setAt(0, event.clipboardData.getData('text'));
          }}
        />
      ))}
    </div>
  );
}

export function Auth() {
  const { user, login, adoptMe, refreshMe, toast, accounts, platform, publicConfig } = useApp();
  const welcomeBonus = Number(platform?.welcomeBonusEfy ?? publicConfig?.welcomeBonusEfy ?? 2500);
  const welcomeBonusLabel = welcomeBonus.toLocaleString('en-US');
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const next = params.get('next') || '/';
  const referralCode = params.get('ref') || '';
  const modeParam = params.get('mode');
  const addMode = params.get('add') === '1';

  const [mode, setMode] = useState(() => {
    if (referralCode) return 'register';
    if (modeParam === 'register') return 'register';
    if (modeParam === 'login' || addMode) return 'login';
    return accounts.length ? 'login' : 'register';
  });
  const [showPassword, setShowPassword] = useState(false);
  const [caps, setCaps] = useState(false);
  const trackCaps = (event) => setCaps(Boolean(event.getModifierState && event.getModifierState('CapsLock')));
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    identifier: '',
    password: '',
    displayName: '',
    age: '',
    username: '',
    email: '',
    confirm: '',
    accountType: 'creator',
  });

  const [referralInput, setReferralInput] = useState(referralCode || DEFAULT_REFERRAL);
  const [referralCheck, setReferralCheck] = useState({ status: 'idle', referrer: null, message: '' });
  const [noReferral, setNoReferral] = useState(false);
  const [usernameCheck, setUsernameCheck] = useState({ status: 'idle', message: '', suggestions: [] });

  const [stage, setStage] = useState('form');
  const [otpUser, setOtpUser] = useState('');
  const [otpEmail, setOtpEmail] = useState({ verified: false, destination: '', devCode: null });
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [otpBusy, setOtpBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [editChannel, setEditChannel] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const otpAutoRef = useRef('');
  const [resetUser, setResetUser] = useState('');
  const [resetEmail, setResetEmail] = useState({ destination: '', devCode: null });
  const [resetPass, setResetPass] = useState({ password: '', confirm: '' });
  const [showResetPass, setShowResetPass] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [regStep, setRegStep] = useState(1);
  const [regOtp, setRegOtp] = useState({ status: 'idle', email: '', destination: '', devCode: null, verified: false, token: '', verifying: false });
  const regAutoRef = useRef('');
  const [agree, setAgree] = useState(false);
  const fromRegisterRef = useRef(false);
  const avatarInputRef = useRef(null);
  const bannerInputRef = useRef(null);
  const [uploading, setUploading] = useState('');
  const [setupName, setSetupName] = useState('');
  const [setupSaving, setSetupSaving] = useState(false);
  const [setupMedia, setSetupMedia] = useState({ avatarUrl: '', bannerUrl: '' });
  const [setupFollowed, setSetupFollowed] = useState({});
  const [setupSuggestions, setSetupSuggestions] = useState(null);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setTimeout(() => setResendIn((current) => Math.max(0, current - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  useEffect(() => {
    if (user && stage === 'form' && !addMode) navigate(next, { replace: true });
  }, [user, stage, next, navigate, addMode]);

  useEffect(() => {
    if (mode !== 'register') return undefined;
    const code = parseReferral(referralInput);
    if (!code) {
      setReferralCheck({ status: 'empty', referrer: null, message: 'Enter a referral code, or tick “No referral”.' });
      return undefined;
    }
    if (code === form.username.trim().toLowerCase()) {
      setReferralCheck({ status: 'invalid', referrer: null, message: 'That is your own username — use someone else’s code.' });
      return undefined;
    }
    let cancelled = false;
    setReferralCheck((current) => ({ ...current, status: 'checking' }));
    const timer = window.setTimeout(async () => {
      try {
        const data = await api.get(`/auth/referral?code=${encodeURIComponent(code)}`);
        if (cancelled) return;
        setReferralCheck(data.valid
          ? { status: 'valid', referrer: data, message: '' }
          : { status: 'invalid', referrer: null, message: `No Earnify account uses “${code}”.` });
      } catch (err) {
        if (!cancelled) setReferralCheck({ status: 'invalid', referrer: null, message: err.message });
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [referralInput, form.username, mode]);

  useEffect(() => {
    if (mode !== 'register') return undefined;
    const username = form.username.trim().toLowerCase();
    if (!username) {
      setUsernameCheck({ status: 'idle', message: '' });
      return undefined;
    }
    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      setUsernameCheck({ status: 'invalid', message: 'Use 3–24 lowercase letters, numbers or underscores.' });
      return undefined;
    }
    let cancelled = false;
    setUsernameCheck({ status: 'checking', message: '' });
    const timer = window.setTimeout(async () => {
      try {
        const data = await api.get(`/auth/username-available?username=${encodeURIComponent(username)}`);
        if (cancelled) return;
        setUsernameCheck(data.available
          ? { status: 'available', message: `@${data.username} is available.`, suggestions: [] }
          : {
            status: 'taken',
            message: `“${data.username}” is already taken.`,
            suggestions: data.suggestions || [],
          });
      } catch {
        if (!cancelled) setUsernameCheck({ status: 'idle', message: '' });
      }
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [form.username, mode]);

  const setField = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const openOtpStage = async (username, status = { emailVerified: false }, prefilled = null) => {
    setOtpUser(username);
    setStage('otp');
    setDigits(['', '', '', '', '', '']);
    const nextState = {
      verified: Boolean(status.emailVerified),
      destination: prefilled?.email?.destination || '',
      devCode: prefilled?.email?.devCode || null,
    };
    setOtpEmail(nextState);
    if (!nextState.destination) {
      await requestOtp(username);
    } else {
      // Register already sent the code server-side; keep Resend on a short cooldown.
      setResendIn(30);
    }
  };

  const requestOtp = async (username) => {
    try {
      const data = await api.post('/auth/otp/request', { username, channel: 'email' });
      if (data.alreadyVerified) {
        setOtpEmail((current) => ({ ...current, verified: true, destination: data.destination }));
        return;
      }
      setOtpEmail((current) => ({ ...current, destination: data.destination, devCode: data.devCode }));
      setDigits(['', '', '', '', '', '']);
      setError('');
      setResendIn(60);
      if (!data.devMode) toast(`Code sent to ${data.destination}`, 'info');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const startEdit = (which) => {
    setEditChannel(which);
    setEditValue('');
    setError('');
  };

  const saveDestination = async () => {
    if (!editChannel || editBusy) return;
    const value = editValue.trim();
    if (!value) return;
    setEditBusy(true);
    setError('');
    try {
      const data = await api.post('/auth/otp/update-destination', {
        username: otpUser,
        channel: 'email',
        destination: value,
        password: form.password || '',
      });
      setOtpEmail((current) => ({ ...current, destination: data.destination, devCode: null, verified: false }));
      setDigits(['', '', '', '', '', '']);
      setEditChannel(null);
      setEditValue('');
      toast('Gmail updated — sending a new code', 'info');
      await requestOtp(otpUser);
    } catch (err) {
      setError(err.message);
    } finally {
      setEditBusy(false);
    }
  };

  useEffect(() => {
    if (stage !== 'setup') return undefined;
    setSetupName(user?.username || '');
    setSetupMedia({ avatarUrl: user?.avatarUrl || '', bannerUrl: user?.bannerUrl || '' });
    setSetupFollowed({});
    setSetupSuggestions(null);
    let alive = true;
    api.get('/users/onboarding-follows')
      .then((data) => { if (alive) setSetupSuggestions(data.items || []); })
      .catch(() => { if (alive) setSetupSuggestions([]); });
    return () => { alive = false; };
  }, [stage]);

  const regStepValid = () => {
    if (regStep === 1) {
      if (form.displayName.trim().length < 2) {
        setError('Enter your holder name (at least 2 characters).');
        return false;
      }
      const ageValue = Number(form.age);
      if (!Number.isInteger(ageValue) || ageValue < 18 || ageValue > 120) {
        setError('Earnify is for 18+ users only. Enter an age of 18 or above.');
        return false;
      }
      return true;
    }
    if (regStep === 2) {
      if (usernameCheck.status === 'checking') {
        setError('Still checking your username — wait a moment.');
        return false;
      }
      if (usernameCheck.status !== 'available') {
        setError(usernameCheck.message || 'Choose an available username to continue.');
        return false;
      }
      return true;
    }
    if (regStep === 3) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) {
        setError('Enter a valid email address (for example you@gmail.com).');
        return false;
      }
      return true;
    }
    if (regStep === 4) {
      if (regOtp.email !== form.email.trim().toLowerCase()) {
        setError('Gmail changed — tap Next to send a new code.');
        return false;
      }
      if (regOtp.status === 'sending') {
        setError('Sending your code… wait a moment.');
        return false;
      }
      if (regOtp.verified) return true;
      if (regOtp.status === 'error') {
        setError('The code was not sent. Tap “Try again” to resend it.');
        return false;
      }
      if (digits.join('').length !== 6) {
        setError('Enter the 6-digit code sent to your Gmail.');
        return false;
      }
      setError('Verify your Gmail code before continuing.');
      return false;
    }
    return true;
  };

  const requestRegOtp = async (email) => {
    setError('');
    setDigits(['', '', '', '', '', '']);
    regAutoRef.current = '';
    setRegOtp({ status: 'sending', email, destination: '', devCode: null, verified: false, token: '', verifying: false });
    try {
      const data = await api.post('/auth/register/otp/request', {
        email,
        username: form.username.trim().toLowerCase(),
        displayName: form.displayName.trim(),
      });
      setRegOtp({
        status: 'sent',
        email,
        destination: data.destination || email,
        devCode: data.devCode || null,
        verified: false,
        token: '',
        verifying: false,
      });
      setResendIn(30);
      if (!data.devMode) toast(`Code sent to ${data.destination}`, 'info');
    } catch (err) {
      setRegOtp({ status: 'error', email, destination: '', devCode: null, verified: false, token: '', verifying: false });
      setError(err.message);
    }
  };

  const verifyRegOtp = async (rawCode) => {
    const code = String(rawCode || '');
    if (code.length !== 6 || regOtp.verifying || regOtp.verified) return;
    setRegOtp((current) => ({ ...current, verifying: true }));
    setError('');
    try {
      const data = await api.post('/auth/register/otp/verify', { email: regOtp.email, code });
      setRegOtp((current) => ({
        ...current,
        verifying: false,
        verified: true,
        token: data.registrationToken,
        destination: data.destination || current.destination,
      }));
      setDigits(['', '', '', '', '', '']);
      toast('Gmail verified — tap Next to create your password.', 'success');
    } catch (err) {
      setRegOtp((current) => ({ ...current, verifying: false }));
      regAutoRef.current = '';
      setDigits(['', '', '', '', '', '']);
      setError(err.message);
    }
  };

  const resendRegOtp = async () => {
    if (regOtp.status === 'sending' || regOtp.verifying) return;
    if (regOtp.status !== 'error' && resendIn > 0) return;
    await requestRegOtp(form.email.trim().toLowerCase());
  };

  const nextRegStep = async () => {
    setError('');
    if (!regStepValid()) return;
    if (regStep === 3) {
      const email = form.email.trim().toLowerCase();
      setRegStep(4);
      if (regOtp.email !== email || regOtp.status === 'idle' || regOtp.status === 'error') {
        await requestRegOtp(email);
      }
      return;
    }
    setRegStep((current) => Math.min(5, current + 1));
  };

  const prevRegStep = () => {
    setError('');
    setRegStep((current) => Math.max(1, current - 1));
  };

  const handleRegSubmit = (event) => {
    event.preventDefault();
    if (busy) return;
    if (regStep < 5) nextRegStep();
    else submitRegister(event);
  };

  const uploadSetupMedia = async (kind, file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast('Choose an image file (JPG or PNG).', 'error');
      return;
    }
    const formData = new FormData();
    formData.append('image', file);
    formData.append('kind', kind);
    setUploading(kind);
    try {
      const data = await api.upload('/users/me/media', formData);
      setSetupMedia((current) => ({ ...current, [kind === 'banner' ? 'bannerUrl' : 'avatarUrl']: data.url }));
      await refreshMe({ silent: true });
      toast(kind === 'banner' ? 'Banner updated.' : 'Profile photo updated.', 'success');
    } catch (err) {
      toast(err.message || 'Upload failed.', 'error');
    } finally {
      setUploading('');
    }
  };

  const onAvatarPick = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    uploadSetupMedia('avatar', file);
  };

  const onBannerPick = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    uploadSetupMedia('banner', file);
  };

  const saveSetupName = async () => {
    const value = setupName.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(value)) {
      toast('Use 3–24 lowercase letters, numbers or underscores.', 'error');
      return;
    }
    if (value === user?.username) return;
    setSetupSaving(true);
    try {
      await api.patch('/users/me/username', { username: value });
      await refreshMe({ silent: true });
      toast('@' + value + ' saved.', 'success');
    } catch (err) {
      toast(err.message || 'Could not change the ID.', 'error');
    } finally {
      setSetupSaving(false);
    }
  };

  const followSetupCreator = async (item) => {
    try {
      await api.post('/users/' + item.id + '/follow');
      setSetupFollowed((current) => ({ ...current, [item.id]: true }));
    } catch (err) {
      toast(err.message || 'Could not follow this creator.', 'error');
    }
  };

  const finishSetup = async () => {
    fromRegisterRef.current = false;
    await refreshMe({ silent: true });
    setStage('form');
    navigate(next, { replace: true });
  };

  const submitLogin = async (event) => {
    event.preventDefault();
    if (busy) return;
    fromRegisterRef.current = false;
    setBusy(true);
    setError('');
    try {
      await login(form.identifier, form.password);
      navigate(next, { replace: true });
    } catch (err) {
      if (err.code === 'OTP_REQUIRED') {
        await openOtpStage(err.details?.username || form.identifier, err.details || {});
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const submitRegister = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!agree) {
      setError('Tick the terms & conditions box to create your account.');
      return;
    }
    const pwIssue = passwordProblem(form.password);
    if (pwIssue) {
      setError(pwIssue);
      return;
    }
    if (form.password !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (usernameCheck.status === 'taken' || usernameCheck.status === 'invalid') {
      setError(usernameCheck.message || 'Choose a different username.');
      return;
    }
    if (!regOtp.verified || !regOtp.token) {
      setError('Verify your Gmail with the 6-digit code first.');
      setRegStep(4);
      return;
    }
    if (!noReferral && referralCheck.status !== 'valid') {
      setError(referralCheck.message || 'Fix the referral or tick “No referral” to continue.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await api.post('/auth/register', {
        displayName: form.displayName.trim(),
        age: Number(form.age),
        username: form.username.trim().toLowerCase(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        accountType: form.accountType,
        agreeTerms: agree,
        referralCode: referralCheck.status === 'valid' ? referralCheck.referrer.username : undefined,
        registrationToken: regOtp.token,
      });
      fromRegisterRef.current = true;
      if (!data.dualOtp?.fullyVerified) {
        setAgree(false);
        await openOtpStage(data.user?.username || form.username.trim().toLowerCase(), {
          emailVerified: Boolean(data.dualOtp?.emailVerified),
        });
        return;
      }
      adoptMe(data);
      const referralNote = data.referralPaid ? ` + ${data.referralPaid.newUserAmount} EFY referral bonus` : '';
      toast(
        data.walletCreated
          ? `Account created · wallet ready with a ${welcomeBonusLabel} EFY welcome bonus${referralNote}.`
          : `Account created. Welcome to Earnify${referralNote}.`,
        'success',
      );
      setStage('setup');
    } catch (err) {
      if (err.code === 'REGISTRATION_TOKEN_INVALID') {
        setRegOtp((current) => ({ ...current, verified: false, token: '', status: 'error' }));
        setRegStep(4);
      }
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const applyVerifyResult = (data) => {
    setOtpEmail((current) => ({ ...current, verified: Boolean(data.dualOtp?.emailVerified) }));
    setDigits(['', '', '', '', '', '']);
    if (data.dualOtp?.fullyVerified) {
      adoptMe(data);
      const referralNote = data.referralPaid ? ` + ${data.referralPaid.newUserAmount} EFY referral bonus` : '';
      toast(
        data.walletCreated
          ? `Gmail verified · wallet created with a ${welcomeBonusLabel} EFY welcome bonus${referralNote}.`
          : `Gmail verified. Welcome to Earnify${referralNote}.`,
        'success',
      );
      if (fromRegisterRef.current) {
        setStage('setup');
        return;
      }
      navigate(next, { replace: true });
      return;
    }
    toast('Gmail verified.', 'info');
  };

  const submitOtpCode = async (rawCode) => {
    const code = String(rawCode || '');
    if (code.length !== 6 || otpBusy) return;
    setOtpBusy(true);
    setError('');
    try {
      const data = await api.post('/auth/otp/verify', { username: otpUser, channel: 'email', code });
      applyVerifyResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setOtpBusy(false);
    }
  };

  const verifyOtp = (event) => {
    event.preventDefault();
    submitOtpCode(digits.join(''));
  };

  const otpCodeValue = digits.join('');
  useEffect(() => {
    if (stage !== 'otp' || otpEmail.verified) return undefined;
    if (otpCodeValue.length !== 6) {
      otpAutoRef.current = '';
      return undefined;
    }
    if (otpAutoRef.current === otpCodeValue) return undefined;
    otpAutoRef.current = otpCodeValue;
    submitOtpCode(otpCodeValue);
    return undefined;
  }, [otpCodeValue, stage, otpEmail.verified]);

  useEffect(() => {
    if (stage !== 'form' || mode !== 'register' || regStep !== 4) return;
    if (regOtp.verified || regOtp.status !== 'sent') {
      if (regOtp.status !== 'sent') regAutoRef.current = '';
      return;
    }
    if (otpCodeValue.length !== 6) {
      regAutoRef.current = '';
      return;
    }
    if (regAutoRef.current === otpCodeValue) return;
    regAutoRef.current = otpCodeValue;
    verifyRegOtp(otpCodeValue);
  }, [otpCodeValue, stage, mode, regStep, regOtp.verified, regOtp.status]);

  const resend = async () => {
    if (resending || resendIn > 0) return;
    setResending(true);
    await requestOtp(otpUser);
    setResending(false);
  };

  const openForgot = () => {
    setError('');
    setMode('login');
    setResetUser(form.identifier.trim());
    setResetPass({ password: '', confirm: '' });
    setDigits(['', '', '', '', '', '']);
    setStage('forgot');
  };

  const requestReset = async (identifier) => {
    const value = String(identifier || '').trim();
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await api.post('/auth/password/forgot', { identifier: value });
      setResetUser(data.username);
      setResetEmail({ destination: data.destination, devCode: data.devCode || null });
      setDigits(['', '', '', '', '', '']);
      setResendIn(30);
      setStage('reset');
      if (!data.devMode) toast(`Reset code sent to ${data.destination}`, 'info');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (event) => {
    event.preventDefault();
    if (busy) return;
    const code = digits.join('');
    if (code.length !== 6) {
      setError('Enter the 6-digit code sent to your Gmail.');
      return;
    }
    const pwIssue = passwordProblem(resetPass.password);
    if (pwIssue) {
      setError(pwIssue);
      return;
    }
    if (resetPass.password !== resetPass.confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/password/reset', {
        identifier: resetUser,
        code,
        password: resetPass.password,
      });
      toast('Password updated. Sign in with your new password.', 'success');
      setForm((current) => ({ ...current, identifier: resetUser, password: '' }));
      setResetPass({ password: '', confirm: '' });
      setDigits(['', '', '', '', '', '']);
      setMode('login');
      setStage('form');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (stage === 'forgot') {
    return (
      <div className="auth-page">
        <AuthVisual welcomeBonusLabel={welcomeBonusLabel} />
        <div className="auth-side">
          <div className="auth-card">
            <div className="auth-mobile-brand">
              <CoinMark size={32} />
              <span className="brand-name"><span>Earnify</span></span>
            </div>
            <div className="auth-card-head">
              <h2>Reset your password.</h2>
              <p>Enter your username or Gmail — we will send a 6-digit code to the account’s Gmail.</p>
            </div>
            <form
              onSubmit={(event) => { event.preventDefault(); requestReset(resetUser); }}
              className="form-stack"
            >
              <div className="field">
                <label className="field-label" htmlFor="resetIdentifier">Username or email</label>
                <input
                  id="resetIdentifier"
                  className="input"
                  autoComplete="username"
                  autoFocus
                  value={resetUser}
                  onChange={(event) => setResetUser(event.target.value)}
                  placeholder="you@earnify.app"
                  required
                />
              </div>
              {error && <div className="field-error">{error}</div>}
              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy || !resetUser.trim()}>
                {busy ? <Spinner /> : <>Send reset code <ArrowRight size={16} /></>}
              </button>
              <div className="auth-switch-line">
                Remembered it? <button type="button" onClick={() => { setStage('form'); setMode('login'); setError(''); }}>Back to sign in</button>
              </div>
            </form>
            <p className="auth-terms">
              The code goes to the Gmail saved on your account and expires after 10 minutes. Earnify will never ask for your password or code over chat.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'reset') {
    return (
      <div className="auth-page">
        <AuthVisual welcomeBonusLabel={welcomeBonusLabel} />
        <div className="auth-side">
          <div className="auth-card">
            <div className="auth-mobile-brand">
              <CoinMark size={32} />
              <span className="brand-name"><span>Earnify</span></span>
            </div>
            <div className="otp-header">
              <span className="otp-emblem"><LockKeyhole size={26} /></span>
              <h2>Set a new password</h2>
              <p>
                Enter the 6-digit code sent to <strong>{resetEmail.destination || 'your Gmail'}</strong> and choose a new password. All other devices will be signed out.
              </p>
            </div>
            <form onSubmit={submitReset} className="form-stack">
              <OtpBoxes digits={digits} setDigits={setDigits} disabled={busy} />
              {resetEmail.devCode && (
                <button
                  type="button"
                  className="dev-code btn-block"
                  onClick={() => setDigits(String(resetEmail.devCode).padStart(6, '0').split(''))}
                >
                  Dev mode — code <code>{resetEmail.devCode}</code> · tap to fill
                </button>
              )}
              <div className="field">
                <label className="field-label" htmlFor="resetPassword">New password</label>
                <div className="input-affix">
                  <input
                    id="resetPassword"
                    className="input"
                    type={showResetPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={8}
                    value={resetPass.password}
                    onChange={(event) => setResetPass((current) => ({ ...current, password: event.target.value }))}
                    onKeyUp={trackCaps}
                    onKeyDown={trackCaps}
                    placeholder="At least 8 characters"
                    required
                  />
                  <button type="button" className="affix" onClick={() => setShowResetPass((current) => !current)} aria-label={showResetPass ? 'Hide password' : 'Show password'}>
                    {showResetPass ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <CapsLockHint show={caps} />
                <PasswordMeter value={resetPass.password} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="resetConfirm">Confirm new password</label>
                <div className="input-affix">
                  <input
                    id="resetConfirm"
                    className="input"
                    type={showResetConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={8}
                    value={resetPass.confirm}
                    onChange={(event) => setResetPass((current) => ({ ...current, confirm: event.target.value }))}
                    placeholder="Repeat new password"
                    required
                  />
                  <button type="button" className="affix" onClick={() => setShowResetConfirm((current) => !current)} aria-label={showResetConfirm ? 'Hide password' : 'Show password'}>
                    {showResetConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              {error && <div className="field-error">{error}</div>}
              <button
                type="submit"
                className="btn btn-primary btn-lg btn-block"
                disabled={busy || digits.join('').length !== 6 || resetPass.password.length < 8 || resetPass.confirm.length < 8}
              >
                {busy ? <Spinner /> : <><LockKeyhole size={16} /> Update password</>}
              </button>
              <div className="row between mt-8">
                <button
                  type="button"
                  className="fs-11 muted hover-underline"
                  onClick={() => requestReset(resetUser)}
                  disabled={busy || resendIn > 0}
                >
                  {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
                </button>
                <button
                  type="button"
                  className="fs-11 muted hover-underline"
                  onClick={() => { setStage('form'); setMode('login'); setError(''); }}
                >
                  Back to sign in
                </button>
              </div>
            </form>
            <p className="auth-terms">
              Codes expire after 10 minutes. Never share your reset code with anyone.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'setup') {
    return (
      <div className="auth-page">
        <AuthVisual welcomeBonusLabel={welcomeBonusLabel} />
        <div className="auth-side">
          <div className="auth-card setup-card">
            <div className="auth-mobile-brand">
              <CoinMark size={32} />
              <span className="brand-name"><span>Earnify</span></span>
            </div>
            <div className="auth-card-head">
              <span className="eyebrow"><Sparkles size={12} /> Welcome aboard</span>
              <h2>Finish your profile.</h2>
              <p>Add a photo and banner, adjust your @ID if you like, then follow the official account and top creators.</p>
            </div>

            <div className="setup-banner">
              <button type="button" className="setup-banner-hit" onClick={() => bannerInputRef.current?.click()} aria-label="Upload banner">
                {setupMedia.bannerUrl
                  ? <img src={setupMedia.bannerUrl} alt="Profile banner" />
                  : <span className="setup-banner-empty"><ImagePlus size={16} /> Add banner</span>}
                {uploading === 'banner' && <span className="setup-uploading"><Spinner /></span>}
              </button>
              <input ref={bannerInputRef} type="file" accept="image/*" hidden onChange={onBannerPick} />
              <button type="button" className="setup-avatar" onClick={() => avatarInputRef.current?.click()} aria-label="Upload profile photo">
                <Avatar
                  src={setupMedia.avatarUrl}
                  name={form.displayName || user?.displayName}
                  color={user?.avatarColor}
                  size="xl"
                />
                <span className="setup-avatar-badge"><Camera size={13} /></span>
                {uploading === 'avatar' && <span className="setup-uploading"><Spinner /></span>}
              </button>
              <input ref={avatarInputRef} type="file" accept="image/*" hidden onChange={onAvatarPick} />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="setupUsername">Your @ID</label>
              <div className="setup-id-row">
                <input
                  id="setupUsername"
                  className="input"
                  value={setupName}
                  onChange={(event) => setSetupName(event.target.value.replace(/[^A-Za-z0-9_]/g, '').toLowerCase())}
                  placeholder="yourid"
                  maxLength={24}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={saveSetupName}
                  disabled={setupSaving || setupName === user?.username || setupName.trim().length < 3}
                >
                  {setupSaving ? <Spinner /> : 'Save'}
                </button>
              </div>
              <span className="field-note">3–24 lowercase letters, numbers or underscores. You can change it later in Settings.</span>
            </div>

            <div className="setup-follow">
              <div className="setup-follow-head">
                <strong>Follow official &amp; top creators</strong>
                <span>Their reels appear in your For You feed.</span>
              </div>
              {!setupSuggestions ? (
                <div className="setup-follow-loading"><Spinner /> Loading creators…</div>
              ) : setupSuggestions.length === 0 ? (
                <p className="field-note">No suggestions right now — you can find creators from Explore.</p>
              ) : (
                <div className="setup-follow-list">
                  {setupSuggestions.map((item) => (
                    <div key={item.id} className="setup-follow-row">
                      <Avatar src={item.avatarUrl} name={item.displayName} color={item.avatarColor} size="sm" />
                      <div className="meta">
                        <strong>
                          {item.displayName}
                          {item.monetizationVerified && <CheckCircle2 size={11} className="verified-tick" />}
                        </strong>
                        <span>@{item.username} · {item.followers} followers</span>
                      </div>
                      <button
                        type="button"
                        className={cx('btn btn-sm', setupFollowed[item.id] ? 'btn-ghost' : 'btn-primary')}
                        disabled={setupFollowed[item.id]}
                        onClick={() => followSetupCreator(item)}
                      >
                        {setupFollowed[item.id] ? 'Following' : 'Follow'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button type="button" className="btn btn-primary btn-lg btn-block" onClick={finishSetup} disabled={uploading !== ''}>
              Enter Earnify <ArrowRight size={16} />
            </button>
            <button type="button" className="fs-11 muted hover-underline setup-skip" onClick={finishSetup}>
              Skip for now
            </button>
            <p className="auth-terms">
              Photos, banner and ID can be changed any time from Settings.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'otp') {
    return (
      <div className="auth-page">
        <AuthVisual welcomeBonusLabel={welcomeBonusLabel} />
        <div className="auth-side">
          <div className="auth-card">
            <div className="auth-mobile-brand">
              <CoinMark size={32} />
              <span className="brand-name"><span>Earnify</span></span>
            </div>
            <div className="otp-header">
              <span className="otp-emblem"><ShieldCheck size={26} /></span>
              <h2>Verify your Gmail</h2>
              <p>
                Gmail OTP activates your EarnCoin wallet and unlocks payouts, gifts and rewards. Mobile number OTP is turned off — Gmail verification is all you need.
              </p>
            </div>

            <div className="col gap-8 mb-16">
              <div
                className="otp-channel active"
                style={{ borderColor: 'var(--rose)', textAlign: 'left' }}
              >
                <span className="icon"><Mail size={15} /></span>
                <span className="meta">
                  <strong>Gmail address</strong>
                  <span>{otpEmail.destination || (otpEmail.verified ? 'Verified' : 'Not requested yet')}</span>
                </span>
                {otpEmail.verified ? (
                  <span className="channel-ok"><CheckCircle2 size={13} /> Verified</span>
                ) : (
                  <span className="row gap-8" style={{ alignItems: 'center' }}>
                    <span className="badge badge-amber no-dot">Pending</span>
                    <button
                      type="button"
                      className="fs-11 muted hover-underline"
                      onClick={() => startEdit('email')}
                    >
                      Change
                    </button>
                  </span>
                )}
              </div>
              {editChannel && (
                <div className="field mt-4">
                  <label className="field-label" htmlFor="otp-edit">New Gmail address</label>
                  <input
                    id="otp-edit"
                    className="input"
                    autoFocus
                    value={editValue}
                    onChange={(event) => setEditValue(event.target.value)}
                    placeholder="you@gmail.com"
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveDestination(); } }}
                  />
                  <div className="row gap-8 mt-8">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={saveDestination}
                      disabled={editBusy || !editValue.trim()}
                    >
                      {editBusy ? <Spinner /> : 'Save & send code'}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => { setEditChannel(null); setEditValue(''); }}
                      disabled={editBusy}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {!otpEmail.verified ? (
              <form onSubmit={verifyOtp}>
                <div className="fs-11 muted text-center mb-12">
                  Enter the 6-digit code sent to <strong className="soft">{otpEmail.destination || 'your Gmail'}</strong>. We’ll verify it automatically.
                </div>
                <OtpBoxes digits={digits} setDigits={setDigits} disabled={otpBusy} />
                {otpEmail.devCode && (
                  <button
                    type="button"
                    className="dev-code btn-block"
                    onClick={() => setDigits(String(otpEmail.devCode).padStart(6, '0').split(''))}
                  >
                    Dev mode — code <code>{otpEmail.devCode}</code> · tap to fill
                  </button>
                )}
                {error && <div className="field-error mt-8">{error}</div>}
                <button type="submit" className="btn btn-primary btn-block btn-lg mt-16" disabled={digits.join('').length !== 6 || otpBusy}>
                  {otpBusy ? <Spinner /> : <><ShieldCheck size={18} /> Verify Gmail</>}
                </button>
                <div className="row between mt-12">
                  <button type="button" className="fs-11 muted hover-underline" onClick={resend} disabled={resending || resendIn > 0}>
                    {resending ? 'Sending…' : resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
                  </button>
                  <button type="button" className="fs-11 muted hover-underline" onClick={() => { setStage('form'); setError(''); }}>
                    Back to {mode === 'login' ? 'sign in' : 'sign up'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="text-center">
                <p className="fs-12 emerald-text mb-12">Gmail verified.</p>
                <button type="button" className="btn btn-primary btn-block" onClick={() => { setStage('form'); setError(''); }}>
                  Back to {mode === 'login' ? 'sign in' : 'sign up'}
                </button>
              </div>
            )}
            <p className="auth-terms">
              Codes expire after 10 minutes. Earnify never asks for your password over chat or email. See our{' '}
              <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <AuthVisual welcomeBonusLabel={welcomeBonusLabel} />
      <div className="auth-side">
        <div className="auth-card">
          <div className="auth-mobile-brand">
            <CoinMark size={32} />
            <span className="brand-name"><span>Earnify</span></span>
          </div>

          <div className="auth-card-head">
            <h2>{mode === 'login' ? 'Welcome back.' : 'Create your Earnify account.'}</h2>
            <p>
              {mode === 'login'
                ? 'Sign in to your feed, EarnCoin wallet and the brand market.'
                : 'Start as a creator or brand. Gmail OTP unlocks your EFY wallet.'}
            </p>
          </div>

          {mode === 'login' ? (
            <form onSubmit={submitLogin} className="form-stack">
              <div className="field">
                <label className="field-label" htmlFor="identifier">Username or email</label>
                <input id="identifier" className="input" autoComplete="username" value={form.identifier} onChange={setField('identifier')} placeholder="you@earnify.app" required />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="password">Password</label>
                <div className="input-affix">
                  <input
                    id="password"
                    className="input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={form.password}
                    onChange={setField('password')}
                    onKeyUp={trackCaps}
                    onKeyDown={trackCaps}
                    placeholder="Your password"
                    required
                  />
                  <button type="button" className="affix" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <CapsLockHint show={caps} />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: -6 }}>
                <button type="button" className="fs-11 muted hover-underline" onClick={openForgot}>
                  Forgot password?
                </button>
              </div>
              {error && <div className="field-error">{error}</div>}
              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
                {busy ? <Spinner /> : <>Enter Earnify <ArrowRight size={16} /></>}
              </button>

              <div className="auth-switch-line">
                New to Earnify? <button type="button" onClick={() => { setMode('register'); setError(''); setRegStep(1); }}>Create an account</button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRegSubmit} className="form-stack reg-wizard">
              <div className="reg-progress" aria-label={`Registration step ${regStep} of 5`}>
                <div className="reg-progress-head">
                  <span>Step {regStep} of 5</span>
                  <strong>{REG_STEP_TITLES[regStep - 1]}</strong>
                </div>
                <div className="reg-progress-track" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <span key={n} className={cx(n <= regStep && 'on')} />
                  ))}
                </div>
              </div>

              {regStep === 1 && (
                <div className="reg-screen">
                  <h3 className="reg-title">What should we call you?</h3>
                  <p className="reg-sub">This is your holder name — it appears on your profile and posts.</p>
                  <div className="field">
                    <label className="field-label" htmlFor="displayName">Holder name</label>
                    <input
                      id="displayName"
                      className="input reg-input"
                      value={form.displayName}
                      onChange={setField('displayName')}
                      placeholder="Jordan Vale"
                      minLength={2}
                      maxLength={60}
                      autoFocus
                      required
                    />
                    <span className="field-note">2–60 characters. You can change it later in Settings.</span>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="age">Age</label>
                    <input
                      id="age"
                      className="input reg-input"
                      type="number"
                      inputMode="numeric"
                      min={18}
                      max={120}
                      step={1}
                      value={form.age}
                      onChange={setField('age')}
                      placeholder="e.g. 22"
                      required
                    />
                    <span className="field-note">Earnify is for 18+ users only. Accounts under 18 cannot be created.</span>
                  </div>
                </div>
              )}

              {regStep === 2 && (
                <div className="reg-screen">
                  <h3 className="reg-title">Choose your @ID</h3>
                  <p className="reg-sub">Lowercase letters, numbers and underscore — this is how friends find you.</p>
                  <div className="field">
                    <label className="field-label" htmlFor="username">Username</label>
                    <input
                      id="username"
                      className={cx('input reg-input', usernameCheck.status === 'taken' && 'input-invalid', usernameCheck.status === 'available' && 'input-valid')}
                      value={form.username}
                      onChange={setField('username')}
                      placeholder="jordanv"
                      pattern="[A-Za-z0-9_]{3,24}"
                      autoComplete="username"
                      autoFocus
                      required
                    />
                    {(usernameCheck.status === 'checking' || usernameCheck.status === 'available'
                      || usernameCheck.status === 'taken' || usernameCheck.status === 'invalid') && (
                      <span className={cx('field-status', usernameCheck.status)}>
                        {usernameCheck.status === 'checking' && <><Spinner /> Checking availability…</>}
                        {usernameCheck.status === 'available' && <><CheckCircle2 size={11} /> {usernameCheck.message}</>}
                        {(usernameCheck.status === 'taken' || usernameCheck.status === 'invalid') && <><AlertCircle size={11} /> {usernameCheck.message}</>}
                      </span>
                    )}
                    {usernameCheck.status === 'taken' && usernameCheck.suggestions?.length > 0 && (
                      <div className="username-suggestions">
                        <span>Try:</span>
                        {usernameCheck.suggestions.map((name) => (
                          <button
                            key={name}
                            type="button"
                            className="username-suggestion"
                            onClick={() => setForm((current) => ({ ...current, username: name }))}
                          >
                            @{name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="referral">
                      Referral code or link <span className="field-soft">optional</span>
                    </label>
                    <input
                      id="referral"
                      className={cx('input', referralCheck.status === 'valid' && 'input-valid', referralCheck.status === 'invalid' && 'input-invalid')}
                      value={referralInput}
                      onChange={(event) => setReferralInput(event.target.value)}
                      placeholder="@username or https://…?ref=username"
                      disabled={noReferral}
                    />
                    {referralCheck.status === 'checking' && (
                      <span className="field-status checking"><Spinner /> Checking referral…</span>
                    )}
                    {referralCheck.status === 'valid' && (
                      <div className="referrer-card">
                        <Avatar
                          src={referralCheck.referrer.avatarUrl}
                          name={referralCheck.referrer.displayName}
                          color={referralCheck.referrer.avatarColor}
                          size="sm"
                        />
                        <div className="referrer-meta">
                          <span>Referred by</span>
                          <strong>@{referralCheck.referrer.username}</strong>
                          <small>{referralCheck.referrer.displayName}</small>
                        </div>
                        <CheckCircle2 size={16} className="referrer-ok" />
                      </div>
                    )}
                    {(referralCheck.status === 'invalid' || referralCheck.status === 'empty') && (
                      <div className="referral-gate">
                        {referralCheck.status === 'invalid' && !noReferral && (
                          <span className="field-status invalid"><AlertCircle size={11} /> {referralCheck.message}</span>
                        )}
                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={noReferral}
                            onChange={(event) => setNoReferral(event.target.checked)}
                          />
                          <span>No referral — continue without a referrer</span>
                        </label>
                      </div>
                    )}
                    {noReferral && (
                      <span className="field-status idle">
                        Continuing without a referral. Untick the box to enter a code again.
                      </span>
                    )}
                  </div>
                </div>
              )}

              {regStep === 3 && (
                <div className="reg-screen">
                  <h3 className="reg-title">Your Gmail address</h3>
                  <p className="reg-sub">On the next step we send a 6-digit code here. You must verify it before you can create a password.</p>
                  <div className="field">
                    <label className="field-label" htmlFor="email">Gmail address</label>
                    <input
                      id="email"
                      className="input reg-input"
                      type="email"
                      autoComplete="email"
                      value={form.email}
                      onChange={setField('email')}
                      placeholder="you@gmail.com"
                      autoFocus
                      required
                    />
                    <span className="field-note">Use an inbox you can open right now — codes expire after 10 minutes.</span>
                  </div>
                </div>
              )}

              {regStep === 4 && (
                <div className="reg-screen">
                  <h3 className="reg-title">Verify your Gmail</h3>
                  <p className="reg-sub">
                    Enter the 6-digit code sent to <strong>{regOtp.destination || form.email}</strong>. You cannot go ahead until it is verified.
                  </p>
                  {regOtp.verified ? (
                    <div className="reg-otp-ok">
                      <CheckCircle2 size={20} />
                      <div>
                        <strong>Gmail verified</strong>
                        <span>Your email is confirmed. Tap Next to create your password.</span>
                      </div>
                    </div>
                  ) : regOtp.status === 'sending' ? (
                    <div className="reg-otp-sending"><Spinner /> Sending code to your Gmail…</div>
                  ) : regOtp.status === 'error' ? (
                    <div className="reg-otp-error">
                      <AlertCircle size={15} />
                      <span>The code was not sent. Check your Gmail address and try again.</span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={resendRegOtp}>Try again</button>
                    </div>
                  ) : (
                    <>
                      <OtpBoxes digits={digits} setDigits={setDigits} disabled={regOtp.verifying} />
                      {regOtp.verifying && <div className="reg-otp-sending"><Spinner /> Verifying code…</div>}
                      {regOtp.devCode && (
                        <button
                          type="button"
                          className="dev-code btn-block"
                          onClick={() => setDigits(String(regOtp.devCode).split(''))}
                        >
                          Dev mode: fill code {regOtp.devCode}
                        </button>
                      )}
                      <div className="reg-otp-resend">
                        Didn’t get the code? Check Spam, or{' '}
                        <button type="button" onClick={resendRegOtp} disabled={resendIn > 0}>
                          {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {regStep === 5 && (
                <div className="reg-screen">
                  <h3 className="reg-title">Create your password</h3>
                  <p className="reg-sub">Minimum 8 characters with one uppercase letter, one number and one symbol (#, @, !).</p>
                  <div className="field">
                    <label className="field-label" htmlFor="newPassword">Password</label>
                    <div className="input-affix">
                      <input
                        id="newPassword"
                        className="input"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={form.password}
                        onChange={setField('password')}
                        onKeyUp={trackCaps}
                        onKeyDown={trackCaps}
                        minLength={8}
                        autoFocus
                        required
                      />
                      <button type="button" className="affix" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <CapsLockHint show={caps} />
                    <PasswordMeter value={form.password} />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="confirm">Confirm password</label>
                    <div className="input-affix">
                      <input
                        id="confirm"
                        className="input"
                        type={showConfirm ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={form.confirm}
                        onChange={setField('confirm')}
                        minLength={8}
                        required
                      />
                      <button type="button" className="affix" onClick={() => setShowConfirm((current) => !current)} aria-label={showConfirm ? 'Hide password' : 'Show password'}>
                        {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {form.confirm.length > 0 && (
                      <span className={cx('field-status', form.confirm === form.password ? 'available' : 'invalid')}>
                        {form.confirm === form.password
                          ? <><CheckCircle2 size={11} /> Passwords match</>
                          : <><AlertCircle size={11} /> Passwords do not match yet</>}
                      </span>
                    )}
                  </div>
                  <label className={cx('reg-agree', !agree && 'is-required')}>
                    <input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} required />
                    <span>
                      <strong>Terms &amp; Conditions are required:</strong> I accept the Earnify <Link to="/terms">Terms of Service</Link>, <Link to="/privacy">Privacy Policy</Link>, <Link to="/cookies">Cookie &amp; Ads Policy</Link> and <Link to="/guidelines">Community Guidelines</Link>. EarnCoin balances are sandbox EFY.
                    </span>
                  </label>
                  {!agree && (
                    <span className="field-status invalid">
                      <AlertCircle size={11} /> Tick the Terms &amp; Conditions box to continue.
                    </span>
                  )}
                </div>
              )}

              {error && <div className="field-error">{error}</div>}

              <div className="reg-actions">
                <button type="button" className="btn reg-btn" onClick={prevRegStep} disabled={regStep === 1 || busy}>
                  Back
                </button>
                {regStep < 5 ? (
                  <button type="submit" className="btn btn-primary reg-btn">
                    Next <ArrowRight size={16} />
                  </button>
                ) : (
                  <button type="submit" className="btn btn-primary reg-btn" disabled={busy || !agree} title={!agree ? 'Tick the Terms & Conditions box first' : undefined}>
                    {busy ? <Spinner /> : <>Create account <ArrowRight size={16} /></>}
                  </button>
                )}
              </div>

              <div className="auth-switch-line">
                Already have an account? <button type="button" onClick={() => { setMode('login'); setError(''); setRegStep(1); }}>Log in</button>
              </div>
            </form>
          )}

          <p className="auth-terms">
            By continuing you agree to the Earnify <Link to="/terms">Terms of Service</Link>, acknowledge the{' '}
            <Link to="/privacy">Privacy Policy</Link>, <Link to="/cookies">Cookie &amp; Ads Policy</Link> and follow the{' '}
            <Link to="/guidelines">Community Guidelines</Link>. EarnCoin balances are sandbox EFY.
          </p>
          <ApkDownloadLink className="apk-download-auth" label="Download Android APK" />
        </div>
      </div>
    </div>
  );
}

function AuthVisual({ welcomeBonusLabel }) {
  return (
    <aside className="auth-visual">
      <div className="auth-brand-row">
        <Link to="/" className="auth-brand">
          <CoinMark size={40} />
          <span className="word">Earn<em>ify</em></span>
        </Link>
        <span className="badge badge-gold no-dot">Creator economy · EFY</span>
      </div>

      <div>
        <div className="auth-visual-copy">
          <span className="eyebrow">Watch · Earn · Share</span>
          <h1 className="mt-12">Your attention has a <span className="gold-text">price.</span></h1>
          <p>
            A social video platform with a built-in ad engine and EarnCoin wallet. Watch the feed, complete rewarded drops, go live and send EFY to the creators you love.
          </p>
        </div>

        <div className="auth-feature-list">
          <div className="auth-feature">
            <span className="auth-feature-icon"><Clapperboard size={20} /></span>
            <div><strong>Vertical-first video</strong><span>Reels only — one clean 9:16 feed, no long uploads.</span></div>
          </div>
          <div className="auth-feature gold">
            <span className="auth-feature-icon"><Gem size={20} /></span>
            <div><strong>EarnCoin rewards</strong><span>Watch sponsored drops and keep the EFY with transparent fees.</span></div>
          </div>
          <div className="auth-feature emerald">
            <span className="auth-feature-icon"><Users size={20} /></span>
            <div><strong>Join the community</strong><span>Post reels, go live, message friends and grow an audience.</span></div>
          </div>
          <div className="auth-feature sky">
            <span className="auth-feature-icon"><ShieldCheck size={20} /></span>
            <div><strong>Verified wallet</strong><span>Gmail verification before any P2P transfer or withdrawal.</span></div>
          </div>
        </div>

        <div className="auth-preview">
          <div className="auth-preview-head">
            <span className="avatar avatar-sm" style={{ background: 'linear-gradient(145deg,#f43f5e,#7f1d3a)' }}>N</span>
            <div>
              <div className="who">Nova Lee <CheckCircle2 size={11} className="gold-text" /></div>
              <div className="where">Neon nights · 12.4k followers</div>
            </div>
          </div>
          <div className="auth-preview-stage">
            <span className="auth-preview-earn"><CoinMark size={16} /> +3.50 EFY</span>
            <div className="fake-caption">
              <strong>Neon rain on the 41st floor.</strong>
              <span>#neonnights · 18.4K views</span>
            </div>
            <div className="fake-rail">
              <span>♥<b>2.1k</b></span>
              <span>💬<b>128</b></span>
              <span>↗<b>94</b></span>
            </div>
          </div>
          <div className="auth-preview-foot">
            <span className="cap"><Sparkles size={10} /> Rewarded ad ready</span>
            <span className="badge badge-gold no-dot">Phase 2 live</span>
          </div>
          <div className="auth-float-badge">
            <LockKeyhole size={15} className="gold-text" />
            <div><strong>+{welcomeBonusLabel} EFY</strong>welcome bonus</div>
          </div>
        </div>
      </div>

      <div className="auth-visual-foot">
        <span className="avatar-stack">
          {['#F43F5E', '#38BDF8', '#A855F7', '#10B981'].map((color) => (
            <span key={color} className="avatar avatar-xs" style={{ background: `linear-gradient(145deg, ${color}, #141826)` }} />
          ))}
        </span>
        <span>22k creators · 1.8M rewarded views this week</span>
        <span style={{ marginLeft: 'auto' }}>Sandbox build · no real-money payouts</span>
      </div>
    </aside>
  );
}
