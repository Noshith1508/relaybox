import { useEffect, useState } from 'react';
import type { User } from '@shared/types';
import { AuthScreen } from './AuthScreen';
import { Dashboard } from './Dashboard';
import { ApiError, apiFetch } from './utils/api';

const tokenKey = 'relaybox_token';

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(tokenKey));
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(Boolean(token));
  const [sessionError, setSessionError] = useState('');

  useEffect(() => {
    if (!token) {
      setChecking(false);
      return;
    }

    let active = true;
    apiFetch<{ user: User }>('/api/auth/me', token)
      .then(({ user: currentUser }) => {
        if (active) {
          setUser(currentUser);
          setSessionError('');
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          localStorage.removeItem(tokenKey);
          setToken(null);
          setUser(null);
          return;
        }
        setSessionError(
          error instanceof Error ? error.message : 'Could not verify your session.',
        );
      })
      .finally(() => {
        if (active) {
          setChecking(false);
        }
      });

    return () => {
      active = false;
    };
  }, [token]);

  function authenticate(nextToken: string, nextUser: User) {
    localStorage.setItem(tokenKey, nextToken);
    window.scrollTo(0, 0);
    setToken(nextToken);
    setUser(nextUser);
    setSessionError('');
  }

  function signOut() {
    localStorage.removeItem(tokenKey);
    setToken(null);
    setUser(null);
  }

  if (checking) {
    return (
      <main className="loading-screen">
        <span className="brand-mark"><span className="spinner" /></span>
        <p>Checking your session…</p>
      </main>
    );
  }

  if (token && sessionError) {
    return (
      <main className="loading-screen">
        <div className="inline-error">{sessionError}</div>
        <button className="button button-secondary" onClick={signOut}>Sign out</button>
      </main>
    );
  }

  if (!token || !user) {
    return <AuthScreen onAuthenticated={authenticate} />;
  }

  return <Dashboard token={token} user={user} onSignOut={signOut} />;
}
