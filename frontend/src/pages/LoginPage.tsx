import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { AuthUser } from '../types/vault';
import { Button, Input, Label } from '../components/ui';
import { SicureraLogo } from '../components/SicureraLogo';

export function LoginPage() {
  const { setAuthState, notify } = useAuth();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        user: AuthUser;
        vaultKeySetupComplete: boolean;
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password, rememberMe }),
      });
      setAuthState(res.user, res.vaultKeySetupComplete);
      notify(`Welcome back, ${res.user.fullName}`, 'success');
      navigate('/vault-unlock');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen cyber-circuit-bg flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-7">
          <Link to="/" className="inline-flex items-center justify-center mb-4">
            <SicureraLogo size="lg" showSubtitle showTagline />
          </Link>
          <h1 className="font-display text-2xl font-bold text-white">Sign In to Sicurera</h1>
          <p className="text-sm text-slate-400 mt-1">
            Authenticate to enter your encrypted digital asset command home.
          </p>
        </div>

        <div className="glass-card rounded-2xl p-6 sm:p-8">
          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="identifier">Email or Username</Label>
              <Input
                id="identifier"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="alex@example.com or alex_vault"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <Label htmlFor="loginPassword" className="mb-0">
                  Account Password
                </Label>
                <Link to="/forgot-password" className="text-xs text-[#818CF8] hover:text-white">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="loginPassword"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your account password"
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="rounded border-slate-600 bg-[#0B1020] text-[#6366F1] focus:ring-[#6366F1]"
              />
              <span>Keep me signed in on this device for 30 days</span>
            </label>

            <Button type="submit" className="w-full" size="lg" loading={submitting}>
              Sign In
              <ArrowRight className="w-4 h-4" />
            </Button>
          </form>

          <p className="mt-6 text-center text-xs text-slate-400">
            New to VaultX?{' '}
            <Link to="/register" className="text-[#818CF8] hover:text-white font-medium">
              Create Your Vault
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
