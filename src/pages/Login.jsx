import {bridgePath} from '../data/automaticBoardReturn.js'
import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const target = new URLSearchParams(location.search).get('returnTo');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await signIn(email, password);
      navigate((target==='/finance' || target==='/sphere/sales' || target===bridgePath || target?.startsWith('/oauth/consent?')) ? target : '/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="anka-sign-in">
      <section className="workspace-card" aria-labelledby="sign-in-title">
        <p className="workspace-eyebrow">{target === '/sphere/sales' ? 'Anka Sales' : target === '/finance' ? 'Anka Finance' : 'Anka Sphere'}</p>
        <h1 className="workspace-title" id="sign-in-title">Sign in</h1>
        {error && <p role="alert">{error}</p>}
        <form onSubmit={handleSubmit} aria-busy={loading}>
          <label htmlFor="sign-in-email">Email address
            <input id="sign-in-email" type="email" autoComplete="username" value={email}
              onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label htmlFor="sign-in-password">Password
            <input id="sign-in-password" type="password" autoComplete="current-password" value={password}
              onChange={(event) => setPassword(event.target.value)} required minLength={6} />
          </label>
          <button className="workspace-button workspace-button-primary" type="submit" disabled={loading}>
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <Link to="/auth/recover">Forgot password or need a fresh invitation link?</Link>
      </section>
    </main>
  );
}
