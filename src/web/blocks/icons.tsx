// Small stroke icons for feedback and controls (decorative: always aria-hidden).
const base = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export const CheckIcon = () => (
  <svg {...base} className="mb-icon mb-icon-check">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

export const CrossIcon = () => (
  <svg {...base} className="mb-icon">
    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
  </svg>
);

export const DotIcon = () => (
  <svg {...base} className="mb-icon">
    <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
  </svg>
);

export const UpIcon = () => (
  <svg {...base} className="mb-icon">
    <path d="M4 10l4-4 4 4" />
  </svg>
);

export const DownIcon = () => (
  <svg {...base} className="mb-icon">
    <path d="M4 6l4 4 4-4" />
  </svg>
);

export const GripIcon = () => (
  <svg {...base} className="mb-icon">
    {[5, 8, 11].map((y) => (
      <g key={y} fill="currentColor" stroke="none">
        <circle cx="6" cy={y} r="1.1" />
        <circle cx="10" cy={y} r="1.1" />
      </g>
    ))}
  </svg>
);
