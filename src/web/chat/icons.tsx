// Small inline icons: 20px box, 1.75 stroke, round caps. Decorative (aria-hidden):
// the button around them carries the label.

import type { ReactNode } from "react";

function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const SendIcon = () => (
  <Icon>
    <path d="M10 16V4M5 9l5-5 5 5" />
  </Icon>
);

export const StopIcon = () => (
  <Icon>
    <rect x="5.5" y="5.5" width="9" height="9" rx="1.5" fill="currentColor" stroke="none" />
  </Icon>
);

export const RailIcon = () => (
  <Icon>
    <rect x="3" y="4" width="14" height="12" rx="2" />
    <path d="M8 4v12" />
  </Icon>
);

export const PlusIcon = () => (
  <Icon>
    <path d="M10 4.5v11M4.5 10h11" />
  </Icon>
);

export const TrashIcon = () => (
  <Icon size={18}>
    <path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" />
  </Icon>
);

export const CopyIcon = () => (
  <Icon size={18}>
    <rect x="7" y="7" width="9" height="9" rx="1.5" />
    <path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" />
  </Icon>
);

export const CheckIcon = () => (
  <Icon size={18}>
    <path d="M4.5 10.5l3.5 3.5 7.5-8" />
  </Icon>
);

export const CardsIcon = () => (
  <Icon size={18}>
    <rect x="3" y="6" width="11" height="10" rx="1.5" />
    <path d="M6 3.5h9.5A1.5 1.5 0 0 1 17 5v8" />
  </Icon>
);

export const WaitIcon = () => (
  <Icon size={18}>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 6v4l2.5 2" />
  </Icon>
);

export const ChevronIcon = () => (
  <Icon size={16}>
    <path d="M6 8l4 4 4-4" />
  </Icon>
);

export const PencilIcon = () => (
  <Icon size={18}>
    <path d="M12.5 4.5l3 3L8 15H5v-3l7.5-7.5z" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon size={18}>
    <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
  </Icon>
);

export const DownIcon = () => (
  <Icon size={18}>
    <path d="M10 4.5v11M5.5 11l4.5 4.5 4.5-4.5" />
  </Icon>
);

export const PaperclipIcon = () => (
  <Icon>
    <path d="M15.5 9.5l-5.3 5.3a3.2 3.2 0 01-4.5-4.5l5.8-5.8a2.1 2.1 0 013 3l-5.6 5.6a1 1 0 01-1.5-1.5l5-5" />
  </Icon>
);

export const MicIcon = () => (
  <Icon>
    <rect x="7.5" y="2.5" width="5" height="9" rx="2.5" />
    <path d="M4.5 9.5a5.5 5.5 0 0011 0M10 15v2.5" />
  </Icon>
);

export const FolderIcon = () => (
  <Icon size={18}>
    <path d="M3 6a1.5 1.5 0 011.5-1.5h3.6l1.8 2h5.6A1.5 1.5 0 0117 8v6.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 013 14.5z" />
  </Icon>
);

export const FileIcon = () => (
  <Icon size={18}>
    <path d="M11.5 3H6a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 006 17h8a1.5 1.5 0 001.5-1.5V7z" />
    <path d="M11.5 3v4h4M7.5 11h5M7.5 14h3" />
  </Icon>
);
