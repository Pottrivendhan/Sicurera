import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Button, Input, Label } from '../components/ui';
import { SicureraMark } from '../components/SicureraLogo';

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { refreshAuth, notify } = useAuth();
  const navigate = useNavigate();

  const [token, setToken] = useState(params.get('token') || '');
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const t = params.get('token');
    if (t) {
      void verifyToken(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function verifyToken(val: string) {
    setLoading(true);
    setError('');
    try {
      await apiRequest('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token: val.trim() }),
      });
      await refreshAuth();
      setStatus('success');
      notify('Email verified!', 'success');
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B1020] flex items-center justify-center p-4">
      <div className="w-full max-w-md glass-card rounded-2xl p-6 sm:p-8">
        <div className="flex items-center gap-2.5 mb-5">
          <SicureraMark className="w-9 h-9" />
          <h1 className="font-display text-xl font-bold text-white">Sicurera Email Verification</h1>
        </div>

        {status === 'success' ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 flex items-center gap-3 text-sm text-emerald-200">
              <CheckCircle2 className="w-5 h-5 text-[#22C55E]" />
              <span>Your email address has been verified.</span>
            </div>
            <Button className="w-full" onClick={() => navigate('/dashboard')}>
              Continue to Dashboard
            </Button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void verifyToken(token);
            }}
            className="space-y-4"
          >
            {status === 'error' && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center gap-2 text-xs text-rose-300">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <div>
              <Label htmlFor="verifyToken">Verification Token</Label>
              <Input
                id="verifyToken"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste your email verification token"
                className="font-mono"
              />
            </div>
            <Button type="submit" className="w-full" loading={loading}>
              Verify Email
            </Button>
            <p className="text-center text-xs text-slate-400">
              <Link to="/login" className="text-[#818CF8] hover:text-white">
                Back to Sign In
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
