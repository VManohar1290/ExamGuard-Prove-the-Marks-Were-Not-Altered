import DOMPurify from 'dompurify';

interface BmsCrestProps {
  customSvg?: string;
  className?: string;
  variant?: 'navy' | 'white';
}

export function BmsCrest({ customSvg, className = 'w-10 h-10', variant = 'navy' }: BmsCrestProps) {
  if (customSvg && customSvg.trim().startsWith('<svg')) {
    const sanitized = DOMPurify.sanitize(customSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
    });
    return (
      <div
        className={`${className} shrink-0 overflow-hidden [&>svg]:w-full [&>svg]:h-full`}
        dangerouslySetInnerHTML={{ __html: sanitized }}
        aria-label="Institution emblem"
      />
    );
  }

  const stroke = variant === 'white' ? '#FFFFFF' : '#0B1F3A';
  const fillBg = variant === 'white' ? '#FFFFFF' : '#0B1F3A';
  const fillAccent = variant === 'white' ? '#0B1F3A' : '#FFFFFF';
  const blueLine = variant === 'white' ? '#93C5FD' : '#1D5B9E';

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${className} shrink-0`}
      role="img"
      aria-label="BMS institutional crest"
    >
      <path
        d="M32 4L54 12V30C54 44.5 44.3 55.3 32 60C19.7 55.3 10 44.5 10 30V12L32 4Z"
        fill={fillBg}
        stroke={stroke}
        strokeWidth="2"
      />
      <path
        d="M32 9L49 15.2V30C49 41.8 41.3 50.5 32 54.6C22.7 50.5 15 41.8 15 30V15.2L32 9Z"
        stroke={blueLine}
        strokeWidth="1.5"
      />
      <path
        d="M21 25C24.5 23.2 28.5 23.2 32 25.5C35.5 23.2 39.5 23.2 43 25V40C39.5 38.2 35.5 38.2 32 40.5C28.5 38.2 24.5 38.2 21 40V25Z"
        stroke={fillAccent}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <line x1="32" y1="25.5" x2="32" y2="40.5" stroke={fillAccent} strokeWidth="2" />
      <circle cx="32" cy="18" r="2.2" fill={blueLine} />
    </svg>
  );
}
