import { useId } from 'react';

// One set, drawn on a 24 grid with one line weight.
const PATHS = {
  replay: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5',
  skip: 'M6 5l9 7-9 7zM18.5 5v14',
  sound: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  mute: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5',
  motion: 'M21 12a4.5 4.5 0 1 1-9 0a4.5 4.5 0 0 1 9 0M3 7.5h7M2.5 12h5M3 16.5h7',
  still: 'M21 12a4.5 4.5 0 1 1-9 0a4.5 4.5 0 0 1 9 0M4 4l16 16',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  device: 'M4 5h16v11H4zM9 20h6M12 16v4',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  down: 'M7 10l5 5 5-5',
  next: 'M10 7l5 5-5 5',
  back: 'M14.5 6l-6 6 6 6',
  share: 'M12 15V4M8 8l4-4 4 4M6 12v7h12v-7',
  bat: 'M14.5 4.5l5 5-9.5 9.5a2 2 0 0 1-2.800 0l-2.200-2.200a2 2 0 0 1 0-2.800zM17 7l3.500-3.500',
  up: 'M12 19V5M6 11l6-6 6 6',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  alert: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17M12 8v5M12 16v.010',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6',
  leave: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  control: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 4.5v5M7 14.5v5',
  flag: 'M6 21V4.500M6 5c4-2 7 2 12 0v8.500c-5 2-8-2-12 0',
  pin: 'M12 21c-4-4.500-6.500-7.700-6.500-11a6.500 6.500 0 0 1 13 0c0 3.300-2.500 6.500-6.500 11zM12 7.700a2.300 2.300 0 1 0 0 4.600a2.300 2.300 0 0 0 0-4.600',
  target: 'M12 3.500a8.500 8.500 0 1 0 0 17a8.500 8.500 0 0 0 0-17M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8',
  ask: 'M4.500 5h15v11h-8l-4 3.500V16h-3zM9 10.500h6',
  book: 'M5 4h14v16H5zM5 9h14M10 9v11',
  search: 'M10.500 4a6.500 6.500 0 1 0 0 13a6.500 6.500 0 0 0 0-13M15.300 15.300L20 20',
  bin: 'M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7M10.500 11v5M13.500 11v5',
};

export function Icon({ name, size = 20 }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

const SMALL = /^(of|the|and|de|da)$/i;
/** Three letters at most, from a name that came without a short one. */
const letters = (name) => { const words = name.split(/[\s.-]+/).filter((w) => w && !SMALL.test(w)); return (words.length > 1 ? words.slice(0, 3).map((w) => [...w][0]).join('') : [...(words[0] ?? '?')].slice(0, 3).join('')).toUpperCase(); };

/** A team's cap badge. The name is always written next to it, so it is only a picture. */
export function Crest({ team, size = '' }) {
  const says = team.short ?? letters(team.name);
  return (
    <svg className={`crest team ${size}`} style={{ '--team': team.color }} viewBox="0 0 28 32" aria-hidden="true">
      <path className="shield" d="M2 3.500h24V18c0 6-5.500 9.800-12 12.500C7.500 27.800 2 24 2 18z" strokeLinejoin="round" />
      <text x="14" y={/[MW].*[MW]/.test(says) ? 19 : 19.5} style={/[MW].*[MW]/.test(says) ? { fontSize: 11.5 } : undefined}>{says}</text>
    </svg>
  );
}

/**
 * The near half of a circle drawn round a ball of radius 100, `off` radians to one side of
 * its middle, seen from above. Lines beside the seam bend with the ball instead of with each other.
 */
const TILT = 0.36;
const round = (off) => {
  const [r, y] = [100 * Math.cos(off), 100 * Math.sin(off) * Math.sqrt(1 - TILT ** 2)].map((n) => n.toFixed(2));
  return `M${-r} ${y}A${r} ${(r * TILT).toFixed(2)} 0 0 0 ${r} ${y}`;
};
const both = (off) => round(-off) + round(off);

/** A new Test ball, 200 across: polished leather, the join, and three rows of thread on each side. `plain` is for small sizes. */
function Ball({ plain = false }) {
  const id = useId();
  return (
    <>
      <radialGradient id={id} cx="34%" cy="26%" r="78%"><stop className="ball-lit" /><stop className="ball-red" offset=".34" /><stop className="ball-dark" offset=".76" /><stop className="ball-edge" offset="1" /></radialGradient>
      <clipPath id={`${id}c`}><circle r="100" /></clipPath>
      <circle r="100" fill={`url(#${id})`} />
      <g transform="rotate(-34)" fill="none" clipPath={`url(#${id}c)`}>
        {plain ? (
          <><path className="ball-groove" d={round(0)} strokeWidth="9" /><path className="ball-thread" d={both(0.19)} strokeWidth="21" strokeDasharray="8 13" /></>
        ) : (
          <>
            <path className="ball-lip" d={round(0.014)} strokeWidth="1.2" strokeOpacity=".7" />
            <path className="ball-groove" d={round(0)} strokeWidth="1.8" />
            <path className="ball-groove" d={both(0.047)} strokeWidth="6.4" strokeDasharray="1.9 2.9" strokeDashoffset="-.5" strokeOpacity=".55" />
            <path className="ball-thread" d={both(0.045)} strokeWidth="6" strokeDasharray="1.9 2.9" />
            <path className="ball-thread" d={both(0.115)} strokeWidth="1.7" strokeDasharray="4.4 2.6" />
            <path className="ball-thread" d={both(0.17)} strokeWidth="1.7" strokeDasharray="4.4 2.6" strokeDashoffset="3" />
          </>
        )}
      </g>
    </>
  );
}

/** Three stumps, and a ball beside them: for a place with nothing in it yet. */
export function Stumps() {
  return (
    <svg className="stumps" viewBox="0 0 78 60" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <path d="M18 54V21M28 54V21M38 54V21M6 54h66" /><path className="bail" d="M17 15.500l10-2M30 14l9 1.500" stroke="currentColor" />
      <g transform="translate(59 43) scale(.095)" strokeLinecap="butt" stroke="none"><Ball plain /></g>
    </svg>
  );
}

/** A red ball, its seam running across it. */
export const Logo = () => <svg className="logo" viewBox="-104 -104 208 208" aria-hidden="true"><Ball plain /></svg>;

/** The same ball, close enough to see the thread. */
export const BigBall = ({ className }) => <svg className={className} viewBox="-100 -100 200 200" aria-hidden="true"><Ball /></svg>;

/** The seam along the curved edge of a piece of leather: the join, and a row of stitches on each side. */
export const Seam = () => (
  <svg className="seam" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
    <path className="seam-hide" d="M0 0H100V10.500Q50 34.500 0 10.500Z" />
    <path className="seam-join" d="M0 4Q50 28 100 4" />
    <path className="seam-thread" d="M0 .4Q50 24.400 100 .4M0 7.600Q50 31.600 100 7.600" />
  </svg>
);
