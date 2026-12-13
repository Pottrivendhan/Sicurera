import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  KeyRound,
  Copy,
  Download,
  CheckCircle2,
  AlertTriangle,
  LogOut,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import { evaluatePasswordStrength } from '../lib/passwordUtils';
import { Badge, Button, Input, Label } from '../components/ui';
import { SicureraMark } from '../components/SicureraLogo';

export function VaultUnlockPage() {
  const { user, logout, notify } = useAuth();
  const {
    vaultStatus,
    statusLoading,
    initializeVaultMasterPassword,
    unlockVault,
    unlockVaultWithRecovery,
  } = useVault();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'master' | 'recovery'>('master');
  const [masterPassword, setMasterPassword] = useState('');
  const [confirmMaster, setConfirmMaster] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const needsSetup = vaultStatus ? !vaultStatus.keySetupComplete : false;
  const strength = evaluatePasswordStrength(masterPassword);

  async function handleInitialize(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (masterPassword.length < 10) {
      setError('Vault Master Password must be at least 10 characters.');
      return;
    }
    if (masterPassword !== confirmMaster) {
      setError('Master passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const recoveryKey = await initializeVaultMasterPassword(masterPassword);
      setGeneratedRecoveryKey(recoveryKey);
      notify('Zero-knowledge encryption key initialized!', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize vault key');
    } finally {
      setLoading(false);
    }
  }

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'master') {
        await unlockVault(masterPassword);
      } else {
        await unlockVaultWithRecovery(recoveryInput);
      }
      notify('Vault unlocked locally in memory.', 'success');
      navigate('/dashboard');
    } catch {
      setError(
        mode === 'master'
          ? 'Incorrect Vault Master Password. Could not unwrap encryption key.'
          : 'Invalid Recovery Key. Please double-check every character.'
      );
    } finally {
      setLoading(false);
    }
  }

  function downloadRecoveryFile() {
    if (!generatedRecoveryKey) return;
    const content = [
      'VaultX Personal Digital Vault — Emergency Recovery Key',
      `Account: ${user?.email} (@${user?.username})`,
      `Generated: ${new Date().toISOString()}`,
      '',
      `RECOVERY KEY: ${generatedRecoveryKey}`,
      '',
      'IMPORTANT: Store this file offline in a safe place. VaultX cannot recover your encrypted data if both your Master Password and Recovery Key are lost.',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vaultx-recovery-key-${user?.username || 'account'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (statusLoading && !vaultStatus) {
    return (
      <div className="min-h-screen bg-[#0B1020] flex items-center justify-center text-slate-300 text-sm">
        Loading vault cryptographic metadata...
      </div>
    );
  }

  // Step 2 of setup: show one-time Recovery Key backup before entering Dashboard
  if (generatedRecoveryKey) {
    return (
      <div className="min-h-screen bg-[#0B1020] flex items-center justify-center p-4">
        <div className="w-full max-w-lg glass-card rounded-2xl p-6 sm:p-8 border border-amber-500/30">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white">Save Your Recovery Key</h1>
              <p className="text-xs text-slate-400">Shown once. Required if you forget your Master Password.</p>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed mb-4">
            VaultX uses genuine client-side encryption. We never store your Master Password or decryption
            key on our servers. Save this Recovery Key offline right now:
          </p>

          <div className="p-4 rounded-xl bg-[#0B1020] border border-slate-700 font-mono text-sm text-[#22D3EE] break-all tracking-wider text-center select-all mb-4">
            {generatedRecoveryKey}
          </div>

          <div className="flex flex-wrap gap-2.5 mb-6">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                void navigator.clipboard.writeText(generatedRecoveryKey);
                setCopiedRecovery(true);
                notify('Recovery key copied to clipboard', 'info');
              }}
            >
              {copiedRecovery ? <CheckCircle2 className="w-4 h-4 text-[#22C55E]" /> : <Copy className="w-4 h-4" />}
              {copiedRecovery ? 'Copied' : 'Copy Key'}
            </Button>
            <Button type="button" variant="outline" className="flex-1" onClick={downloadRecoveryFile}>
              <Download className="w-4 h-4" />
              Download .TXT Backup
            </Button>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-300 mb-5 cursor-pointer p-3 rounded-xl bg-amber-500/5 border border-amber-500/20">
            <input
              type="checkbox"
              checked={recoveryConfirmed}
              onChange={(e) => setRecoveryConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-black/40 text-[var(--accent-primary)]"
            />
            <span>
              I confirm that I have saved my Recovery Key offline. I understand that Sicurera cannot reset
              my Master Password or decrypt my vault if both secrets are lost.
            </span>
          </label>

          <Button
            className="w-full"
            size="lg"
            disabled={!recoveryConfirmed}
            onClick={() => navigate('/dashboard')}
          >
            I Have Saved My Recovery Key — Enter Vault
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen cyber-circuit-bg flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          <SicureraMark className="w-14 h-14 mx-auto mb-3 drop-shadow-[0_0_16px_rgba(34,211,238,0.4)]" />
          <Badge variant="cyan" className="mb-2">
            Signed in as @{user?.username}
          </Badge>
          <h1 className="font-display text-2xl font-bold text-white">
            {needsSetup ? 'Set Your Vault Master Password' : 'Unlock Your Encrypted Vault'}
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            {needsSetup
              ? 'Separate from your login password. Used exclusively in your browser to encrypt & decrypt vault secrets.'
              : 'Enter your Master Password to derive your AES-256-GCM decryption key locally.'}
          </p>
        </div>

        <div className="glass-card rounded-2xl p-6 sm:p-8">
          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          {needsSetup ? (
            <form onSubmit={handleInitialize} className="space-y-4">
              <div>
                <Label htmlFor="masterSetup">Vault Master Password</Label>
                <div className="relative">
                  <Input
                    id="masterSetup"
                    type={showSecret ? 'text' : 'password'}
                    required
                    minLength={10}
                    value={masterPassword}
                    onChange={(e) => setMasterPassword(e.target.value)}
                    placeholder="Choose a strong master passphrase (10+ chars)"
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {masterPassword && (
                  <div className="mt-2">
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                      <div className={`h-full ${strength.colorClass} ${strength.barWidth} transition-all`} />
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Strength: <span className="text-slate-200">{strength.label}</span>
                    </p>
                  </div>
                )}
              </div>

              <div>
                <Label htmlFor="confirmMasterSetup">Confirm Master Password</Label>
                <Input
                  id="confirmMasterSetup"
                  type={showSecret ? 'text' : 'password'}
                  required
                  value={confirmMaster}
                  onChange={(e) => setConfirmMaster(e.target.value)}
                  placeholder="Re-enter master password"
                />
              </div>

              <Button type="submit" className="w-full" size="lg" loading={loading}>
                <ShieldCheck className="w-4 h-4" />
                Generate Encryption Key & Continue
              </Button>
            </form>
          ) : (
            <>
              <div className="flex rounded-xl bg-[#0B1020] p-1 border border-slate-800 mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('master');
                    setError('');
                  }}
                  className={`flex-1 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                    mode === 'master' ? 'bg-[#6366F1] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Master Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('recovery');
                    setError('');
                  }}
                  className={`flex-1 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                    mode === 'recovery' ? 'bg-[#6366F1] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Use Recovery Key
                </button>
              </div>

              <form onSubmit={handleUnlock} className="space-y-4">
                {mode === 'master' ? (
                  <div>
                    <Label htmlFor="masterUnlock">Vault Master Password</Label>
                    <div className="relative">
                      <Input
                        id="masterUnlock"
                        type={showSecret ? 'text' : 'password'}
                        required
                        autoFocus
                        value={masterPassword}
                        onChange={(e) => setMasterPassword(e.target.value)}
                        placeholder="Enter your Vault Master Password"
                        className="pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSecret((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <Label htmlFor="recoveryUnlock">24-Character Recovery Key</Label>
                    <Input
                      id="recoveryUnlock"
                      required
                      autoFocus
                      value={recoveryInput}
                      onChange={(e) => setRecoveryInput(e.target.value)}
                      placeholder="SR-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX (or VX-...)"
                      className="font-mono uppercase"
                    />
                  </div>
                )}

                <Button type="submit" className="w-full" size="lg" loading={loading}>
                  <KeyRound className="w-4 h-4" />
                  Unlock Vault
                </Button>
              </form>
            </>
          )}

          <div className="mt-5 pt-4 border-t border-slate-800 flex justify-between items-center text-xs text-slate-400">
            <span>Argon2id + AES-256-GCM</span>
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
