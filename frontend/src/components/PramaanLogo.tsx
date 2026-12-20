export function PramaanLogoMark({ className = "h-11 w-11" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Rounded architectural seal base */}
      <rect x="1.5" y="1.5" width="41" height="41" rx="12" fill="#141619" />
      <rect
        x="1.5"
        y="1.5"
        width="41"
        height="41"
        rx="12"
        stroke="url(#pramaan_rim)"
        strokeWidth="1.2"
      />

      {/* Precision media viewfinder corners */}
      <path
        d="M11 16.5V13.2C11 11.985 11.985 11 13.2 11H16.5"
        stroke="#F6F5F1"
        strokeOpacity="0.48"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M27.5 11H30.8C32.015 11 33 11.985 33 13.2V16.5"
        stroke="#F6F5F1"
        strokeOpacity="0.48"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M33 27.5V30.8C33 32.015 32.015 33 30.8 33H27.5"
        stroke="#F6F5F1"
        strokeOpacity="0.48"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M16.5 33H13.2C11.985 33 11 32.015 11 30.8V27.5"
        stroke="#F6F5F1"
        strokeOpacity="0.48"
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* Cryptographic verification prism + check */}
      <path
        d="M22 12.2L30.2 16.8V24.1C30.2 28.1 26.6 31.1 22 32.4C17.4 31.1 13.8 28.1 13.8 24.1V16.8L22 12.2Z"
        fill="#1E2329"
        stroke="#34D399"
        strokeWidth="1.4"
      />
      <path
        d="M18.2 22.3L20.9 25L26.2 19.3"
        stroke="#F6F5F1"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Optical provenance node */}
      <circle cx="32.5" cy="11.5" r="2.6" fill="#10B981" stroke="#141619" strokeWidth="1.2" />

      <defs>
        <linearGradient id="pramaan_rim" x1="2" y1="2" x2="42" y2="42" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="1" stopColor="#10B981" stopOpacity="0.35" />
        </linearGradient>
      </defs>
    </svg>
  );
}
