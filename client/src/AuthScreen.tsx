import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, LockKeyhole, Zap } from 'lucide-react';
import type { User } from '@shared/types';
import { apiFetch } from './utils/api';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: User) => void;
}

interface AuthResponse {
  token: string;
  user: User;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch<AuthResponse>(
        `/api/auth/${mode === 'login' ? 'login' : 'register'}`,
        null,
        {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            ...(mode === 'register' && name.trim() ? { name: name.trim() } : {}),
          }),
        },
      );
      onAuthenticated(response.token, response.user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  function changeMode(nextMode: 'login' | 'register') {
    setMode(nextMode);
    setError('');
  }

  return (
    <main className="auth-shell">
      <div className="auth-glow auth-glow-one" />
      <div className="auth-glow auth-glow-two" />
      <section className="auth-card">
        <a className="brand brand-auth" href="/" aria-label="RelayBox home">
          <span className="brand-mark"><Zap size={19} fill="currentColor" /></span>
          <span>relaybox</span>
        </a>
        <div className="auth-heading">
          <div className="eyebrow"><LockKeyhole size={13} /> PRIVATE WORKSPACE</div>
          <h1>{mode === 'login' ? 'Welcome back.' : 'Create your workspace.'}</h1>
          <p>
            {mode === 'login'
              ? 'Sign in to inspect and replay your webhook traffic.'
              : 'Start catching every webhook in one place.'}
          </p>
        </div>

        <div className="auth-switch" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => changeMode('login')}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={mode === 'register' ? 'active' : ''}
            onClick={() => changeMode('register')}
          >
            Create account
          </button>
        </div>

        <form className="auth-form" onSubmit={submit}>
          {mode === 'register' && (
            <label className="field-label">
              Name <span>Optional</span>
              <input
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="What should we call you?"
                maxLength={100}
              />
            </label>
          )}
          <label className="field-label">
            Email
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
            />
          </label>
          <label className="field-label">
            Password
            <span className="password-input">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'register' ? 8 : 1}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
              />
              <button
                type="button"
                className="icon-button password-toggle"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </span>
          </label>

          {error && <div className="inline-error" role="alert">{error}</div>}
          <button className="button button-primary auth-submit" type="submit" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in to RelayBox' : 'Create account'}
            {!busy && <ArrowRight size={16} />}
          </button>
        </form>
        <p className="auth-footnote">Your webhook traffic stays in your workspace.</p>
      </section>
      <div className="auth-caption">
        <span className="status-dot status-dot-green" />
        WEBHOOKS, WITHOUT THE GUESSWORK
      </div>
    </main>
  );
}
