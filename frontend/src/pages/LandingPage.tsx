import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  KeyRound,
  FolderLock,
  FileCheck2,
  UserSquare2,
  FileText,
  Lock,
  CheckCircle2,
  ArrowRight,
  EyeOff,
  ServerCrash,
  Sparkles,
} from 'lucide-react';
import { Badge, Button } from '../components/ui';
import { SicureraLogo } from '../components/SicureraLogo';

export function LandingPage() {
  return (
    <div className="min-h-screen bg-[#0B1020] text-[#F8FAFC] flex flex-col">
      {/* Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/70 bg-[#0B1020]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center">
            <SicureraLogo size="md" showSubtitle />
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-300">
            <a href="#features" className="hover:text-white transition">
              Features
            </a>
            <a href="#security" className="hover:text-white transition">
              Security Architecture
            </a>
            <a href="#preview" className="hover:text-white transition">
              Workspace Preview
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link to="/login">
              <Button variant="ghost" size="sm">
                Sign In
              </Button>
            </Link>
            <Link to="/register">
              <Button size="sm">
                Create Your Vault
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-16 pb-24 sm:pt-24 sm:pb-32">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[780px] h-[380px] rounded-full bg-[#6366F1]/15 blur-[130px]" />
          <div className="absolute top-24 right-1/4 w-[360px] h-[260px] rounded-full bg-[#22D3EE]/10 blur-[110px]" />
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 relative z-10 text-center">
          <Badge variant="cyan" className="mb-6 py-1 px-3">
            <Sparkles className="w-3.5 h-3.5" />
            SICURERA · Enter Your Era of Security.
          </Badge>

          <div className="max-w-md mx-auto mb-8 rounded-2xl overflow-hidden border border-cyan-500/25 shadow-2xl shadow-cyan-950/50">
            <img
              src="/sicurera-logo.jpg"
              alt="Sicurera — Personal Digital Vault"
              className="w-full h-auto object-cover"
            />
          </div>

          <h1 className="font-display text-4xl sm:text-6xl font-extrabold tracking-tight text-white max-w-4xl mx-auto leading-[1.1]">
            Your Digital Life.{' '}
            <span className="bg-gradient-to-r from-[#818CF8] via-[#6366F1] to-[#22D3EE] bg-clip-text text-transparent">
              One Secure Vault.
            </span>
          </h1>

          <p className="mt-6 text-base sm:text-lg text-[#94A3B8] max-w-2xl mx-auto leading-relaxed">
            Securely organize your passwords, certificates, documents, and important information in
            one private digital space — protected with client-side AES-256-GCM encryption and
            Argon2id key derivation.
          </p>

          <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
            <Link to="/register">
              <Button size="lg" className="px-7">
                Create Your Vault
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
            <Link to="/login">
              <Button size="lg" variant="secondary" className="px-7">
                Sign In
              </Button>
            </Link>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-6 text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#22C55E]" /> Zero-Knowledge Client Encryption
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#22C55E]" /> Strict Multi-User Isolation
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#22C55E]" /> Private Encrypted File Storage
            </span>
          </div>
        </div>
      </section>

      {/* Feature Showcase */}
      <section id="features" className="py-20 border-t border-slate-800/70 bg-[#111827]/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="max-w-2xl mb-12">
            <Badge variant="accent" className="mb-3">
              5 Integrated Modules
            </Badge>
            <h2 className="font-display text-3xl font-bold text-white">
              Everything you need to safeguard your digital identity
            </h2>
            <p className="mt-3 text-[#94A3B8]">
              Built as a complete personal asset and credential platform rather than a simple file uploader.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: KeyRound,
                color: 'text-[#6366F1]',
                title: 'Password Manager',
                desc: 'Store website credentials, generate high-entropy passwords, monitor strength, and copy with auto-clearing clipboard protection.',
              },
              {
                icon: FileCheck2,
                color: 'text-[#22D3EE]',
                title: 'Digital Certificate Locker',
                desc: 'Keep academic degrees, internship letters, and professional certifications organized with expiry reminders and instant previews.',
              },
              {
                icon: FolderLock,
                color: 'text-[#22C55E]',
                title: 'Folder-Based Document Vault',
                desc: 'Organize PDFs, IDs, and DOCX files into nested folders with breadcrumbs, favorites, and authenticated private downloads.',
              },
              {
                icon: UserSquare2,
                color: 'text-[#F59E0B]',
                title: 'Personal Information Vault',
                desc: 'Structured records for identity numbers, banking references, educational history, employment, and emergency contacts.',
              },
              {
                icon: FileText,
                color: 'text-pink-400',
                title: 'Encrypted Secure Notes',
                desc: 'Write confidential Markdown notes, pin critical recovery details, and tag items for instant retrieval.',
              },
              {
                icon: Lock,
                color: 'text-indigo-300',
                title: 'Two-Layer Key Architecture',
                desc: 'Account authentication is separated from your Vault Master Password so database admins cannot inspect your secrets.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="glass-card rounded-2xl p-6 hover:border-slate-600/80 transition">
                  <div className="w-11 h-11 rounded-xl bg-[#0B1020] border border-slate-800 flex items-center justify-center mb-4">
                    <Icon className={`w-5 h-5 ${item.color}`} />
                  </div>
                  <h3 className="text-lg font-semibold text-white mb-2">{item.title}</h3>
                  <p className="text-sm text-[#94A3B8] leading-relaxed">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Dual Preview Section */}
      <section id="preview" className="py-20 border-t border-slate-800/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
          {/* Document Management Preview */}
          <div className="glass-card rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <Badge variant="cyan">Document Vault Preview</Badge>
                <span className="text-xs font-mono text-slate-400">Private Storage · AES-256-GCM</span>
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Nested Folders & Instant Previews</h3>
              <p className="text-sm text-[#94A3B8] mb-5">
                Navigate breadcrumbs like <code className="text-cyan-300">My Documents / Education / University</code> and preview PDFs securely.
              </p>
              <div className="rounded-xl bg-[#0B1020] border border-slate-800 p-4 space-y-2.5">
                {[
                  { name: 'BTech_Degree_Certificate.pdf', folder: 'Education', size: '1.8 MB', tag: 'Verified' },
                  { name: 'Passport_Identity_Scan.png', folder: 'Government Documents', size: '940 KB', tag: 'Expiring 2031' },
                  { name: 'Internship_Experience_Letter.pdf', folder: 'Certifications', size: '620 KB', tag: 'PDF' },
                ].map((doc) => (
                  <div
                    key={doc.name}
                    className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-[#111827] border border-slate-800/80"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FileCheck2 className="w-4 h-4 text-[#22D3EE] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-white truncate">{doc.name}</p>
                        <p className="text-[11px] text-slate-400">
                          {doc.folder} · {doc.size}
                        </p>
                      </div>
                    </div>
                    <Badge variant="accent">{doc.tag}</Badge>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Password Manager Preview */}
          <div className="glass-card rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <Badge variant="success">Password Manager Preview</Badge>
                <span className="text-xs font-mono text-slate-400">Client-Side Encrypted</span>
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Encrypted Credentials & Generator</h3>
              <p className="text-sm text-[#94A3B8] mb-5">
                Passwords are encrypted in your browser before transmission and cleared automatically from clipboard.
              </p>
              <div className="rounded-xl bg-[#0B1020] border border-slate-800 p-4 space-y-2.5">
                {[
                  { site: 'GitHub Enterprise', user: 'alex.dev@vaultx.io', strength: 'Very Strong' },
                  { site: 'AWS Root Console', user: 'infra-admin', strength: 'Very Strong' },
                  { site: 'National Bank Portal', user: 'acct_884190', strength: 'Strong' },
                ].map((cred) => (
                  <div
                    key={cred.site}
                    className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-[#111827] border border-slate-800/80"
                  >
                    <div className="flex items-center gap-3">
                      <KeyRound className="w-4 h-4 text-[#6366F1]" />
                      <div>
                        <p className="text-xs font-medium text-white">{cred.site}</p>
                        <p className="text-[11px] text-slate-400">{cred.user} · ••••••••••••</p>
                      </div>
                    </div>
                    <Badge variant="success">{cred.strength}</Badge>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Security Section */}
      <section id="security" className="py-20 border-t border-slate-800/70 bg-[#111827]/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <Badge variant="warning" className="mb-3">
              Security First Engineering
            </Badge>
            <h2 className="font-display text-3xl font-bold text-white">
              Zero-Knowledge Privacy by Architecture
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="glass-card rounded-2xl p-6">
              <EyeOff className="w-6 h-6 text-[#22D3EE] mb-4" />
              <h3 className="font-semibold text-white mb-2">Client-Side Encryption</h3>
              <p className="text-sm text-[#94A3B8]">
                Your Vault Master Password derives a key via Argon2id in WebAssembly to unwrap your AES-256-GCM vault key locally in memory.
              </p>
            </div>
            <div className="glass-card rounded-2xl p-6">
              <ShieldCheck className="w-6 h-6 text-[#22C55E] mb-4" />
              <h3 className="font-semibold text-white mb-2">Strict User Isolation</h3>
              <p className="text-sm text-[#94A3B8]">
                Every API endpoint and database query enforces authenticated ownership, CSRF protection, rate limiting, and audit logging.
              </p>
            </div>
            <div className="glass-card rounded-2xl p-6">
              <ServerCrash className="w-6 h-6 text-[#6366F1] mb-4" />
              <h3 className="font-semibold text-white mb-2">Deliberate Recovery Key</h3>
              <p className="text-sm text-[#94A3B8]">
                Instead of weak server-side backdoors, VaultX generates a high-entropy Recovery Key so only you can regain vault access.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-800/80 py-8 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <SicureraLogo size="sm" showSubtitle={false} />
            <span className="text-slate-400">— Enter Your Era of Security.</span>
          </div>
          <p>AES-256-GCM · Argon2id · Multi-User Private Storage</p>
        </div>
      </footer>
    </div>
  );
}
