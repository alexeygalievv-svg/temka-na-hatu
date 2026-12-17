const paths = {
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M9 4H5a1 1 0 0 0-1 1v4m11-5h4a1 1 0 0 1 1 1v4M9 20H5a1 1 0 0 1-1-1v-4m11 5h4a1 1 0 0 0 1-1v-4M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  pen: 'M15 5l4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15Z',
  reset: 'M4 4v6h6M4 10a8.5 8.5 0 1 1 1.4 7',
  cover: 'M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM4 15l4-4 4 4 3-3 5 5M4 17h16M15 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  places: 'M9 5h11M9 12h11M9 19h11M4 5h.3M4 12h.3M4 19h.3',
  preview: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  link: 'M10 13.5a4.5 4.5 0 0 0 6.5 0l3.2-3.2a4.5 4.5 0 1 0-6.3-6.4l-2 2M14 10.5a4.5 4.5 0 0 0-6.5 0l-3.2 3.2a4.5 4.5 0 1 0 6.3 6.4l2-2',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  close: 'M6 6l12 12M6 18 18 6',
  check: 'M4 12l5 5L20 6',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0ZM12 14l-3.1-3a2 2 0 1 1 3.1-2.5 2 2 0 1 1 3.1 2.5Z',
};

export function Icon({ name, size = 22 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
