import { useIconOverride } from '@/data/theme-pack'

const ICON_PATHS = {
  sidebar: 'M2.5 3h11v10h-11zM6.5 3v10',
  pin: 'M6 2.5h4l-.5 4 2 2v1h-7v-1l2-2zM8 9.5V14',
  overview: 'M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5H9z',
  chat: 'M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z',
  flask: 'M6 2h4M6.5 2v4L3 13a.8.8 0 0 0 .7 1.2h8.6A.8.8 0 0 0 13 13L9.5 6V2M4.6 10h6.8',
  graph: 'M4 4.5a1.5 1.5 0 1 0 0-.01M12 3.5a1.5 1.5 0 1 0 0-.01M8.5 12a1.5 1.5 0 1 0 0-.01M5.3 5.3l2.4 5.4M10.7 4.3 9 10.6M5.5 4.2l5-.6',
  folder: 'M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1z',
  harness: 'M3 3h10v10H3zM3 6.5h10M6.5 6.5V13',
  factory: 'M2 13.5h12M2.5 13.5V8l3.5 2V8l3.5 2V3h3v10.5M10.5 5.5h1',
  cloud: 'M4.5 12.5h7a2.5 2.5 0 0 0 .4-5 4 4 0 0 0-7.7-1 3 3 0 0 0 .3 6z',
  chip: 'M4.5 4.5h7v7h-7zM6.5 6.5h3v3h-3zM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14',
  search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM14 14l-3.4-3.4',
  microphone: 'M5.5 3.5a2.5 2.5 0 0 1 5 0v4a2.5 2.5 0 0 1-5 0zM3 7.5a5 5 0 0 0 10 0M8 12.5V15M5.5 15h5',
  stop: 'M4 4h8v8H4z',
  plus: 'M8 3v10M3 8h10',
  chevronRight: 'M6 4l4 4-4 4',
  chevronLeft: 'M10 4l-4 4 4 4',
  arrowRight: 'M3 8h10M9 4l4 4-4 4',
  arrowLeft: 'M13 8H3M7 4L3 8l4 4',
  chevronDown: 'M4 6l4 4 4-4',
  terminal: 'M3 4.5l3.5 3.5L3 11.5M8 12h5',
  file: 'M4 2h5l3 3v9H4zM9 2v3h3',
  book: 'M3 13V3.5A1.5 1.5 0 0 1 4.5 2H13v9.5H4.5a1.5 1.5 0 0 0 0 3H13v-3',
  code: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13',
  external: 'M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5',
  check: 'M3.5 8.5l3 3 6-7',
  checks: 'M1 8.5l3 3 6-7M8 10.5l1 1 6-7',
  rewind: 'M2.5 8a5.5 5.5 0 1 0 5.5-5.5 6 6 0 0 0-4.1 1.7L2.5 5.5M2.5 2.5v3h3',
  copy: 'M5.5 5.5V3h7.5v7.5h-2.5M3 5.5h7.5V13H3z',
  download: 'M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13h10',
  share: 'M8 10V1.5M5 4.5l3-3 3 3M5.5 6.5h-2v7.5h9V6.5h-2',
  close: 'M4 4l8 8M12 4l-8 8',
  image: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3M10.5 6.2a.7.7 0 1 0 0-.01',
  paperclip: 'M10.5 5 6 9.5a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4l-5 5a4.2 4.2 0 0 0 6 6l4-4',
  alert: 'M8 2.5 14 13H2zM8 6.5v3M8 11.2v.1',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  play: 'M5 3.5v9l7-4.5z',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.5V11M8 5h.01',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3',
  send: 'M2.5 8 13.5 3 10 13.5 7.5 9z',
  sliders: 'M3 4.5h6M11 4.5h2M3 11.5h2M7 11.5h6M9 3v3M5 10v3',
  wrench: 'M10.5 2.5a3 3 0 0 0-2.8 4.1l-4.9 4.9a1.2 1.2 0 0 0 1.7 1.7l4.9-4.9a3 3 0 0 0 4.1-2.8l-1.8 1.8-1.7-.3-.3-1.7z',
  branch: 'M5 3v10M5 9c0-2.5 6-1.5 6-4.5M11 4.5a1.5 1.5 0 1 0 0-.01',
  sparkle: 'M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2',
  lock: 'M4 7.5h8v6H4zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5',
  sun: 'M8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6zM8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M12.6 3.4l-.9.9M4.3 11.7l-.9.9',
  moon: 'M13.5 9.6A5.7 5.7 0 0 1 6.4 2.5a5.7 5.7 0 1 0 7.1 7.1z',
  agents: 'M3 3.5h4v3H3zM9 9.5h4v3H9zM3 9.5h4v3H3zM5 6.5v3M7 5h3.5a.5.5 0 0 1 .5.5v4',
  owl: 'M4 3.5 5.5 5h5L12 3.5v6a4 4 0 0 1-8 0zM6.5 8.2a.9.9 0 1 0 0-.01M9.5 8.2a.9.9 0 1 0 0-.01M7.4 10.3h1.2',
  planet: 'M8 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.2 11c1.2 1.1 10.2-1.6 11.6-4.6',
  arrowUp: 'M8 13V3.5M3.5 7.5 8 3l4.5 4.5',
  resetView: 'M3 8a5 5 0 1 0 1.5-3.5M3 2.5v2.5h2.5M8 8h.01',
  expand: 'M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9',
  gauge: 'M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.8-3.3',
  activity: 'M14.5 8h-2.3l-1.7 5L6.5 3l-1.7 5H1.5',
  database: 'M3 4c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2zM3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2',
  eye: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 9.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  reply: 'M6 3.5 2.5 7 6 10.5M2.5 7H9a4.5 4.5 0 0 1 4.5 4.5v1',
  routed: 'M2.5 12.5v-1.5a4 4 0 0 1 4-4h7M10 3.5l3.5 3.5-3.5 3.5',
  enter: 'M13 3v5a2.5 2.5 0 0 1-2.5 2.5H3M6 7.5l-3 3 3 3',
  laptop: 'M3.5 4.5h9v6.5h-9zM1.5 12.5h13',
  edit: 'M3 13h2.5l7-7L10 3.5l-7 7zM9 4.5 11.5 7',
  list: 'M6.5 4h7M6.5 8h7M6.5 12h7M3 4h.01M3 8h.01M3 12h.01',
  grid: 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z',
  globe: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM2 8h12M8 2c-2 2-2 10 0 12M8 2c2 2 2 10 0 12',
  collapse: 'M13.5 2.5 9.5 6.5M9.5 3v3.5H13M2.5 13.5l4-4M6.5 13V9.5H3',
  split: 'M2.5 3h11v10h-11zM8 3v10',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01'
} as const

export type IconName = keyof typeof ICON_PATHS

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  const pack = useIconOverride(name)
  if (pack) {
    const mask = `url("${pack}") center / contain no-repeat`
    return <span className={className} style={{ display: 'inline-block', flex: 'none', width: size, height: size, background: 'currentColor', mask, WebkitMask: mask }} aria-hidden />
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}

export function IconPath({ name, transform }: { name: IconName; transform?: string }) {
  return <path d={ICON_PATHS[name]} transform={transform} />
}
