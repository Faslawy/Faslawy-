import {useState} from 'react';

interface BrandLogoProps {
  variant?: 'light' | 'dark';
  size?: 'sm' | 'md';
  subtitle?: string;
}

export function BrandLogo({variant = 'light', size = 'md', subtitle}: BrandLogoProps) {
  const [imgError, setImgError] = useState(false);
  const iconSize = size === 'sm' ? 'h-9 w-9' : 'h-11 w-11';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      {!imgError ? (
        <img
          src={`${import.meta.env.BASE_URL}assets/aistudio/file_00000000ca208243826f387140c2d2c6_f42dbc28.png`}
          alt="شعار فصلاوي"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={`${iconSize} rounded-xl object-cover shadow-sm border border-[#D4A63A]/25 shrink-0`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`${iconSize} rounded-xl bg-gradient-to-br from-[#075B45] to-[#073D32] text-white font-extrabold flex items-center justify-center border border-[#D4A63A]/40 shrink-0`}
        >
          F
        </span>
      )}
      <span className="flex flex-col leading-none">
        <span
          className={`text-lg font-extrabold tracking-tight ${
            variant === 'dark' ? 'text-white' : 'text-[#073D32]'
          }`}
        >
          فصلاوي
        </span>
        <span
          dir={subtitle ? 'rtl' : 'ltr'}
          className={`text-[11px] font-bold tracking-wide ${
            variant === 'dark' ? 'text-[#EAF4EF]/80' : 'text-[#0B8060]'
          }`}
        >
          {subtitle ?? 'Faslawy'}
        </span>
      </span>
    </span>
  );
}
