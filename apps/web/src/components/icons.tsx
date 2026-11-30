// Simple line icons (24px grid, round caps), drawn to match the warm, clean UI. They replace
// emoji, which render differently on every tablet.
import type { SVGProps } from 'react';

function Svg({ children, ...p }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      {children}
    </svg>
  );
}

export const IconCheck = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M4.5 12.5l5 5L19.5 7" />
  </Svg>
);
export const IconClose = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);
export const IconPencil = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" />
    <path d="M13.5 6.5l4 4" />
  </Svg>
);
export const IconBack = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </Svg>
);
export const IconSkip = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M5 6l8 6-8 6V6zM17 6v12" />
  </Svg>
);
export const IconRetry = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" />
    <path d="M4 4v4.5h4.5" />
  </Svg>
);
export const IconHome = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M4 11l8-7 8 7v8.5a.5.5 0 0 1-.5.5H15v-6H9v6H4.5a.5.5 0 0 1-.5-.5V11z" />
  </Svg>
);
export const IconSpeaker = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </Svg>
);
export const IconMic = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
  </Svg>
);
export const IconShield = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6L12 3z" />
    <path d="M8.8 12.2l2.2 2.2 4.3-4.6" />
  </Svg>
);
export const IconHeart = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.6 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10z" />
  </Svg>
);
export const IconQuill = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M20 4c-6 0-11 4-13 10l-1.5 6" />
    <path d="M7.5 13.5h6M10 9.5h6.5" />
  </Svg>
);
export const IconPlay = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
  </Svg>
);

/** The NyayaVoice mark: a speech bubble whose tail is a check mark, meaning words recorded and verified. */
export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect x="2" y="3" width="28" height="21" rx="7" fill="var(--color-indigo)" />
      <path d="M9 24l-2 6 7-6" fill="var(--color-indigo)" />
      <path d="M10 13.5l4 4 8-8" fill="none" stroke="var(--color-marigold)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <BrandMark className="h-7 w-7" />
      <span className="text-[20px] font-bold tracking-tight text-ink">
        Nyaya<span className="text-marigold-deep">Voice</span>
      </span>
    </span>
  );
}
