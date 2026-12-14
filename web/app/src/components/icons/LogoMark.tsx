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
      <path
        d="M15.75 6.25V14.4a2.4 2.4 0 1 1-1.5-2.22V8.8l-4.5 1.15v5.65a2.4 2.4 0 1 1-1.5-2.22V8.15c0-.52.35-.98.86-1.11l5.64-1.45a.8.8 0 0 1 1 .66Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
