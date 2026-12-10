import { ShieldCheck, Upload, Plus, Lock, Cloud, Cpu } from 'lucide-react';
import { Badge, Button } from './ui';
import { SicureraMark } from './SicureraLogo';

interface CyberSecurityHeroProps {
  userName: string;
  storageProvider: 'local' | 'r2' | 's3';
  encryptionVersion: number;
  securityScore: number;
  onUploadClick: () => void;
  onAddPasswordClick: () => void;
  onLockClick: () => void;
}

export function CyberSecurityHero({
  userName,
  storageProvider,
  encryptionVersion,
  securityScore,
  onUploadClick,
  onAddPasswordClick,
  onLockClick,
}: CyberSecurityHeroProps) {
  const providerLabel =
    storageProvider === 'r2'
      ? 'Cloudflare R2 Encrypted'
      : storageProvider === 's3'
        ? 'S3 Private Storage'
        : 'Local Private Vault';

  return (
    <section className="relative overflow-hidden rounded-3xl border border-[var(--border-subtle)] cyber-circuit-bg shadow-2xl">
      {/* PCB Circuit Traces SVG Backdrop (Left & Top Corners) */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none opacity-35"
        viewBox="0 0 1200 420"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <g stroke="var(--accent-primary)" strokeWidth="1.2" fill="none" opacity="0.55">
          {/* Top-left traces */}
          <path d="M 0 36 L 90 36 L 122 68 L 210 68" />
          <path d="M 0 58 L 72 58 L 108 94 L 185 94" />
          <path d="M 145 0 L 145 48 L 175 78 L 260 78" />
          <circle cx="210" cy="68" r="3" fill="var(--accent-primary)" />
          <circle cx="185" cy="94" r="2.5" fill="var(--accent-secondary)" />
          <circle cx="260" cy="78" r="3" fill="var(--accent-primary)" />

          {/* Bottom-left traces */}
          <path d="M 0 350 L 110 350 L 145 318 L 260 318" />
          <path d="M 0 374 L 130 374 L 165 342 L 310 342" />
          <path d="M 55 420 L 55 385 L 95 385" />
          <circle cx="260" cy="318" r="3" fill="var(--accent-secondary)" />
          <circle cx="310" cy="342" r="3" fill="var(--accent-primary)" />

          {/* Top-right traces */}
          <path d="M 1200 40 L 1080 40 L 1040 72 L 960 72" />
          <path d="M 1200 66 L 1100 66 L 1065 96 L 1005 96" />
          <circle cx="960" cy="72" r="3" fill="var(--accent-primary)" />
          <circle cx="1005" cy="96" r="2.5" fill="var(--accent-secondary)" />
        </g>
      </svg>

      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center px-6 py-8 sm:px-10 sm:py-10">
        {/* Left: Cyber Security Command Copy & Quick Launch */}
        <div className="lg:col-span-7 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent-primary) 16%, transparent)',
                borderColor: 'color-mix(in srgb, var(--accent-primary) 40%, transparent)',
                color: 'var(--accent-secondary)',
              }}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              CYBER SECURITY COMMAND · {userName.toUpperCase()}
            </span>
            <Badge variant="success">Posture Score: {securityScore}%</Badge>
          </div>

          {/* Two-tone Highlighted Cyber Typography inspired by reference */}
          <div className="space-y-1.5">
            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.08]">
              <span className="inline-block px-2 py-0.5 mr-2 rounded bg-white/8 text-[var(--accent-primary)]">
                SICURERA
              </span>
              <span className="text-white">CYBER</span>
              <br />
              <span className="inline-block px-2 py-0.5 mr-2 mt-1.5 rounded bg-white/8 text-white">
                SECURITY
              </span>
              <span style={{ color: 'var(--accent-secondary)' }}>VAULT</span>
            </h1>
            <p className="text-xs sm:text-sm uppercase tracking-[0.22em] text-slate-300/90 font-medium pt-1">
              PERSONAL DIGITAL VAULT · ENTER YOUR ERA OF SECURITY.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/30 border border-white/10">
              <Cpu className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} />
              AES-256-GCM · Argon2id v{encryptionVersion}
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/30 border border-white/10">
              <Cloud className="w-3.5 h-3.5" style={{ color: 'var(--accent-secondary)' }} />
              {providerLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button onClick={onUploadClick} size="md">
              <Upload className="w-4 h-4" />
              Upload Encrypted Asset
            </Button>
            <Button variant="secondary" onClick={onAddPasswordClick} size="md">
              <Plus className="w-4 h-4" />
              Add Password
            </Button>
            <Button variant="outline" onClick={onLockClick} size="md">
              <Lock className="w-4 h-4" />
              Lock Vault
            </Button>
          </div>
        </div>

        {/* Right: Wireframe Network Globe + Keyhole Shield Graphic */}
        <div className="lg:col-span-5 flex items-center justify-center">
          <div className="relative w-64 h-64 sm:w-72 sm:h-72 flex items-center justify-center">
            {/* Ambient Radial Halo */}
            <div
              className="absolute inset-4 rounded-full blur-3xl opacity-35"
              style={{ background: 'var(--accent-primary)' }}
            />

            {/* Wireframe Network Globe SVG */}
            <svg
              viewBox="0 0 320 320"
              className="w-full h-full relative z-10"
              aria-label="Global Cyber Security Shield"
            >
              {/* Outer globe sphere silhouette */}
              <circle
                cx="160"
                cy="160"
                r="128"
                fill="rgba(255,255,255,0.025)"
                stroke="var(--accent-primary)"
                strokeOpacity="0.4"
                strokeWidth="1.2"
              />
              {/* Latitude / longitude wireframe arcs */}
              <ellipse
                cx="160"
                cy="160"
                rx="128"
                ry="48"
                fill="none"
                stroke="var(--accent-primary)"
                strokeOpacity="0.28"
                strokeWidth="1"
              />
              <ellipse
                cx="160"
                cy="160"
                rx="128"
                ry="92"
                fill="none"
                stroke="var(--accent-primary)"
                strokeOpacity="0.22"
                strokeWidth="1"
              />
              <ellipse
                cx="160"
                cy="160"
                rx="54"
                ry="128"
                fill="none"
                stroke="var(--accent-primary)"
                strokeOpacity="0.28"
                strokeWidth="1"
              />
              <ellipse
                cx="160"
                cy="160"
                rx="96"
                ry="128"
                fill="none"
                stroke="var(--accent-primary)"
                strokeOpacity="0.22"
                strokeWidth="1"
              />

              {/* Mesh network polygon lines */}
              <g stroke="var(--accent-secondary)" strokeOpacity="0.45" strokeWidth="1">
                <line x1="62" y1="95" x2="132" y2="55" />
                <line x1="132" y1="55" x2="225" y2="75" />
                <line x1="225" y1="75" x2="268" y2="145" />
                <line x1="62" y1="95" x2="48" y2="175" />
                <line x1="48" y1="175" x2="96" y2="250" />
                <line x1="268" y1="145" x2="245" y2="235" />
                <line x1="96" y1="250" x2="245" y2="235" />
                <line x1="62" y1="95" x2="160" y2="160" />
                <line x1="225" y1="75" x2="160" y2="160" />
                <line x1="268" y1="145" x2="160" y2="160" />
              </g>

              {/* Glowing network nodes */}
              {[
                [62, 95, 5],
                [132, 55, 3.5],
                [225, 75, 4.5],
                [268, 145, 4],
                [48, 175, 3.5],
                [96, 250, 4],
                [245, 235, 3.5],
                [188, 42, 3],
                [282, 192, 3],
              ].map(([cx, cy, r], idx) => (
                <circle
                  key={idx}
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill={idx % 2 === 0 ? 'var(--accent-primary)' : 'var(--accent-secondary)'}
                />
              ))}

              {/* Central glowing dark badge behind Sicurera Shield Mark */}
              <circle cx="160" cy="166" r="64" fill="rgba(12,13,18,0.88)" stroke="var(--accent-primary)" strokeOpacity="0.4" />
            </svg>
            <SicureraMark className="w-28 h-28 absolute z-20 drop-shadow-[0_0_20px_rgba(34,211,238,0.45)]" />
          </div>
        </div>
      </div>

      {/* Multi-spectrum bottom cyber bar matching reference image */}
      <div className="h-1.5 w-full bg-gradient-to-r from-[#3B82F6] via-[#22D3EE] via-[#22C55E] to-[#F97316]" />
    </section>
  );
}
