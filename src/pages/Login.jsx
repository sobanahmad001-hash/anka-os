import {bridgePath} from '../data/automaticBoardReturn.js'
import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

const inputStyle = {
  width: '100%',
  padding: '12px 16px',
  borderRadius: 12,
  border: '1px solid #334155',
  background: '#0f172a',
  color: '#f8fafc',
  fontSize: 14,
  outline: 'none',
  transition: 'all 0.2s ease',
};

export default function Login() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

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
      const target = new URLSearchParams(location.search).get('returnTo');
      navigate((target===bridgePath || target?.startsWith('/oauth/consent?')) ? target : '/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{
      height: '100vh', width: '100vw', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: '#020617', color: '#f8fafc', position: 'relative', overflow: 'hidden',
    }}>
      {/* Ambient gradient orbs */}
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
        <div style={{
          position: 'absolute', top: '-20%', left: '-10%', width: 600, height: 600, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(99, 102, 241, 0.22) 0%, transparent 70%)',
          filter: 'blur(80px)', opacity: 0.6, animation: 'anka-float 8s ease-in-out infinite',
        }} />
        <div style={{
          position: 'absolute', bottom: '-20%', right: '-10%', width: 500, height: 500, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(167, 139, 250, 0.15) 0%, transparent 70%)',
          filter: 'blur(80px)', opacity: 0.5, animation: 'anka-float 10s ease-in-out infinite reverse',
        }} />
        <div style={{
          position: 'absolute', top: '40%', right: '20%', width: 300, height: 300, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(96, 165, 250, 0.08) 0%, transparent 70%)',
          filter: 'blur(60px)', animation: 'anka-float 12s ease-in-out infinite',
        }} />
      </div>

      <div className="anka-fade-in" style={{ position: 'relative', zIndex: 1, width: 'calc(100% - 32px)', maxWidth: 420, margin: '0 auto' }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 40 }}>
          <h1 style={{
            fontSize: 'clamp(2.25rem, 10vw, 2.625rem)', fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1,
            background: 'linear-gradient(135deg, #818cf8, #a78bfa, #60a5fa)',
            backgroundSize: '200% 200%', animation: 'anka-gradient-flow 6s ease infinite',
            WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
            backgroundClip: 'text',
          }}>
            Anka Sphere
          </h1>
          <p style={{ color: '#94a3b8', marginTop: 8, fontSize: 14, fontWeight: 400 }}>
            Your creative workspace, reimagined
          </p>
        </div>

        {/* Card */}
        <div className="anka-glass-heavy" style={{
          borderRadius: 20, padding: 'clamp(24px, 7vw, 36px)', border: '1px solid rgba(71, 85, 105, 0.72)',
          background: 'rgba(15, 23, 42, 0.88)', backdropFilter: 'blur(24px)',
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.45), 0 0 40px rgba(99, 102, 241, 0.12)',
        }}>
          <h2 style={{ color: '#f8fafc', fontSize: 20, fontWeight: 600, marginBottom: 28, letterSpacing: '-0.02em' }}>
            Welcome back
          </h2>

          {error && (
            <div style={{
              marginBottom: 20, padding: '12px 16px', borderRadius: 12,
              background: 'rgba(127, 29, 29, 0.35)', border: '1px solid rgba(248, 113, 113, 0.3)',
              color: '#fca5a5', fontSize: 13,
            }}>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 6, fontWeight: 500 }}>
                Email
              </label>
              <input
                type="email" value={email} onChange={(e) => setEmail(e.target.value)} required
                className="placeholder:text-slate-500" style={inputStyle} placeholder="you@ankastudio.com"
                onFocus={(e) => { e.target.style.borderColor = '#818cf8'; e.target.style.boxShadow = '0 0 0 3px rgba(99, 102, 241, 0.22)'; }}
                onBlur={(e) => { e.target.style.borderColor = '#334155'; e.target.style.boxShadow = 'none'; }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 6, fontWeight: 500 }}>
                Password
              </label>
              <input
                type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6}
                className="placeholder:text-slate-500" style={inputStyle} placeholder="••••••••"
                onFocus={(e) => { e.target.style.borderColor = '#818cf8'; e.target.style.boxShadow = '0 0 0 3px rgba(99, 102, 241, 0.22)'; }}
                onBlur={(e) => { e.target.style.borderColor = '#334155'; e.target.style.boxShadow = 'none'; }}
              />
            </div>

            <button
              type="submit" disabled={loading} className="cursor-pointer"
              style={{
                width: '100%', padding: '13px 0', borderRadius: 12, border: 'none',
                background: 'linear-gradient(135deg, #6366f1, #a78bfa)',
                color: 'white', fontSize: 14, fontWeight: 600, letterSpacing: '-0.01em',
                cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.6 : 1,
                transition: 'all 0.2s ease',
                boxShadow: '0 4px 16px rgba(99, 102, 241, 0.4)',
              }}
              onMouseEnter={(e) => { if (!loading) { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 6px 24px rgba(99, 102, 241, 0.5)'; } }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 4px 16px rgba(99, 102, 241, 0.4)'; }}
            >
              {loading ? 'Please wait...' : 'Sign In'}
            </button>
          </form>
          <p style={{ marginTop: 20 }}><Link to="/auth/recover" style={{ color: '#a5b4fc' }}>Forgot password or need a fresh invitation link?</Link></p>


        </div>

        <p style={{ textAlign: 'center', fontSize: 11, color: '#64748b', marginTop: 32 }}>
          © 2026 Anka Studio. All rights reserved.
        </p>
      </div>
    </div>
  );
}
