import { useState } from 'react';
import { supabase } from '../lib/supabase';
import './AuthScreen.css';

function friendlyError(message = '') {
  const text = message.toLowerCase();
  if (text.includes('invalid login') || text.includes('invalid credentials')) return 'That email or password does not look right. Try again.';
  if (text.includes('already registered') || text.includes('already been registered')) return 'An account with that email already exists. Log in instead.';
  if (text.includes('password') && (text.includes('weak') || text.includes('characters'))) return 'Choose a stronger password with at least 6 characters.';
  if (text.includes('email')) return 'Enter a valid email address and try again.';
  return 'We could not complete that request. Please try again.';
}

export default function AuthScreen({ onGuest, initialMode = 'login' }) {
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const result = mode === 'signup'
        ? await supabase.auth.signUp({ email: email.trim(), password })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw result.error;
      if (mode === 'signup' && !result.data.session) {
        setNotice('Check your email to confirm your account, then log in here.');
      }
    } catch (requestError) {
      setError(friendlyError(requestError.message));
    } finally {
      setLoading(false);
    }
  }

  return <main className="auth-screen">
    <section className="auth-card">
      <a className="auth-logo" href="#home" aria-label="PhotoMind"><span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span></a>
      <span className="auth-eyebrow">YOUR PHOTO STORIES, TOGETHER</span>
      <h1>{mode === 'signup' ? 'Make room for memories.' : 'Welcome to your library.'}</h1>
      <p className="auth-intro">Save the moments you want to keep close.</p>
      <div className="auth-mode-toggle" role="tablist" aria-label="Account access">
        <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); setNotice(''); }}>Log in</button>
        <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'active' : ''} onClick={() => { setMode('signup'); setError(''); setNotice(''); }}>Sign up</button>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <label htmlFor="auth-email">Email</label>
        <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
        <label htmlFor="auth-password">Password</label>
        <input id="auth-password" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 6 characters" />
        {error && <p className="auth-error" role="alert">{error}</p>}
        {notice && <p className="auth-notice" role="status">{notice}</p>}
        <button className="auth-submit" type="submit" disabled={loading}>{loading ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Log in'}</button>
      </form>
      <div className="auth-divider"><span>or</span></div>
      <button className="auth-guest" onClick={onGuest}>Continue as guest</button>
      <p className="auth-footnote">You can use PhotoMind without creating an account.</p>
    </section>
  </main>;
}
