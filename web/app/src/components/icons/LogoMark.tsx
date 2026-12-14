export function LogoMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'inline-block', flexShrink: 0 }}
    >
      <defs>
        <linearGradient id="music-logo-grad" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FA243C" />
          <stop offset="100%" stopColor="#FF5370" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="6" fill="url(#music-logo-grad)" />
      <rect x="6.5" y="9" width="2.5" height="6" rx="1.25" fill="#FFFFFF" />
      <rect x="10.75" y="5.5" width="2.5" height="13" rx="1.25" fill="#FFFFFF" />
      <rect x="15" y="7.5" width="2.5" height="9" rx="1.25" fill="#FFFFFF" />
    </svg>
  );
}
