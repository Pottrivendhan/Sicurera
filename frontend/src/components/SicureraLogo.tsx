interface SicureraLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showSubtitle?: boolean;
  showTagline?: boolean;
  className?: string;
}

export function SicureraMark({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="sicShieldGrad" x1="18" y1="10" x2="102" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22D3EE" />
          <stop offset="55%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id="sicRibbonGrad" x1="36" y1="26" x2="86" y2="92" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="48%" stopColor="#22D3EE" />
          <stop offset="100%" stopColor="#E0F2FE" />
        </linearGradient>
      </defs>

      {/* Orbital cyan ring */}
      <ellipse
        cx="60"
        cy="64"
        rx="52"
        ry="14"
        transform="rotate(-14 60 64)"
        stroke="#22D3EE"
        strokeWidth="3.2"
        strokeOpacity="0.7"
      />

      {/* Shield body */}
      <path
        d="M60 12 L97 26 V58 C97 82 81 100 60 109 C39 100 23 82 23 58 V26 L60 12 Z"
        fill="#071226"
        stroke="url(#sicShieldGrad)"
        strokeWidth="5"
      />

      {/* Stylized Ribbon S */}
      <path
        d="M76 38 L60 29 L43 38 V52 L76 68 V82 L60 91 L43 82"
        stroke="url(#sicRibbonGrad)"
        strokeWidth="9.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Central Padlock */}
      <rect x="52" y="54" width="16" height="13" rx="3" fill="#22D3EE" />
      <path d="M55 54 V50 A5 5 0 0 1 65 50 V54" stroke="#22D3EE" strokeWidth="2.4" />
      <circle cx="60" cy="60.5" r="1.8" fill="#071226" />
    </svg>
  );
}

export function SicureraLogo({
  size = 'md',
  showSubtitle = true,
  showTagline = false,
  className = '',
}: SicureraLogoProps) {
  const markSize = size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-12 h-12' : 'w-9 h-9';
  const titleSize = size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-2xl' : 'text-base';

  return (
    <div className={`inline-flex items-center gap-2.5 ${className}`}>
      <SicureraMark className={`${markSize} shrink-0 drop-shadow-[0_0_12px_rgba(34,211,238,0.35)]`} />
      <div className="leading-none">
        <div className={`font-display font-extrabold tracking-[0.14em] text-white ${titleSize}`}>
          SICURER<span className="text-[#22D3EE]">Λ</span>
        </div>
        {showSubtitle && (
          <div className="text-[9px] uppercase tracking-[0.26em] text-slate-300 font-medium mt-1">
            Personal Digital Vault
          </div>
        )}
        {showTagline && (
          <div className="text-[11px] italic text-[#22D3EE] mt-1">
            Enter Your Era of Security.
          </div>
        )}
      </div>
    </div>
  );
}
