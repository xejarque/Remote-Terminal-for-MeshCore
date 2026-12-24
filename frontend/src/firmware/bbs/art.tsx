// Drawings of zephbbs-app (MIT), so that games look the same in both clients.

/** A chess or draughts piece: side (w/b) and type (p n b r q k, c man, d king). */
export function Piece({ id }: { id: string }) {
  const white = id[0] === 'w';
  const type = id[1];
  const body = white ? '#f7f0df' : '#3b3029';
  const line = white ? '#3a2c1f' : '#0f0a07';
  const accent = white ? '#3a2c1f' : '#d8ccb6';
  return (
    <svg width="100%" height="100%" viewBox="0 0 45 45" aria-hidden={true}>
      <ellipse cx={22.5} cy={39} rx={13} ry={2.2} fill="#000000" opacity={0.2} />
      {type === 'p' && (
        <>
          <circle cx={22.5} cy={13.5} r={5.4} fill={body} stroke={line} strokeWidth={1.6} />
          <path
            d="M16.5 35 C16.5 28.5 19 25.5 19.8 21.8 L25.2 21.8 C26 25.5 28.5 28.5 28.5 35 Z"
            fill={body}
            stroke={line}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <rect
            x={17.5}
            y={19.5}
            width={10}
            height={3.4}
            rx={1.7}
            fill={body}
            stroke={line}
            strokeWidth={1.6}
          />
          <rect
            x={12.5}
            y={34.5}
            width={20}
            height={4}
            rx={1.6}
            fill={body}
            stroke={line}
            strokeWidth={1.6}
          />
        </>
      )}
      {type === 'r' && (
        <>
          <path
            d="M12.5 35 L14.5 29 L14.5 19.5 L12.5 19.5 L12.5 9.5 L17.5 9.5 L17.5 13 L20.5 13 L20.5 9.5 L24.5 9.5 L24.5 13 L27.5 13 L27.5 9.5 L32.5 9.5 L32.5 19.5 L30.5 19.5 L30.5 29 L32.5 35 Z"
            fill={body}
            stroke={line}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <line x1={14.5} y1={19.5} x2={30.5} y2={19.5} stroke={line} strokeWidth={1.2} />
          <rect
            x={11.5}
            y={34.5}
            width={22}
            height={4}
            rx={1.6}
            fill={body}
            stroke={line}
            strokeWidth={1.6}
          />
        </>
      )}
      {type === 'b' && (
        <>
          <path
            d="M22.5 7 C26.5 10.5 30.5 15 29 21 C28.5 23.3 27.2 25 26 26.2 L26.5 29.5 L30 35 L15 35 L18.5 29.5 L19 26.2 C17.8 25 16.5 23.3 16 21 C14.5 15 18.5 10.5 22.5 7 Z"
            fill={body}
            stroke={line}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <circle cx={22.5} cy={7.2} r={2.3} fill={body} stroke={line} strokeWidth={1.4} />
          <path d="M20 15.5 L25 20.5" stroke={accent} strokeWidth={1.6} fill="none" />
          <rect
            x={12.5}
            y={34.5}
            width={20}
            height={4}
            rx={1.6}
            fill={body}
            stroke={line}
            strokeWidth={1.6}
          />
        </>
      )}
      {type === 'n' && (
        <>
          <path
            d="M13 35 C13.2 27.5 16 23.5 19.5 20.5 C17.2 20.8 14.8 22.4 12.8 25.2 C11.5 23.4 13 19 16.5 16.2 L16 10 L20.2 12.8 C21.3 11.4 22.8 10.5 24.4 10.5 C31.2 11.6 35 18 35 26 C35 29.5 34 32.5 33.5 35 Z"
            fill={body}
            stroke={line}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <circle cx={22.8} cy={16.8} r={1.3} fill={accent} />
          <path d="M14.6 24.6 L16 23.6" stroke={accent} strokeWidth={1.3} fill="none" />
          <rect
            x={11.5}
            y={34.5}
            width={23}
            height={4}
            rx={1.6}
            fill={body}
            stroke={line}
            strokeWidth={1.6}
          />
        </>
      )}
      {type === 'q' && (
        <>
          <path
            d="M11 35 L9.5 15 L15 26 L16.5 11 L20 25 L22.5 9 L25 25 L28.5 11 L30 26 L35.5 15 L34 35 Z"
            fill={body}
            stroke={line}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <circle cx={9.5} cy={13.6} r={2.1} fill={body} stroke={line} strokeWidth={1.3} />
          <circle cx={16.5} cy={9.6} r={2.1} fill={body} stroke={line} strokeWidth={1.3} />
          <circle cx={22.5} cy={7.4} r={2.1} fill={body} stroke={line} strokeWidth={1.3} />
          <circle cx={28.5} cy={9.6} r={2.1} fill={body} stroke={line} strokeWidth={1.3} />
          <circle cx={35.5} cy={13.6} r={2.1} fill={body} stroke={line} strokeWidth={1.3} />
          <rect
            x={10.5}
            y={34.5}
            width={24}
            height={4}
            rx={1.6}
            fill={body}
            stroke={line}
            strokeWidth={1.6}
          />
        </>
      )}
      {type === 'k' && (
        <>
          <rect
            x={21}
            y={4.5}
            width={3}
            height={10}
            rx={0.8}
            fill={body}
            stroke={line}
            strokeWidth={1.3}
          />
          <rect
            x={17.8}
            y={7.7}
            width={9.4}
            height={3}
            rx={0.8}
            fill={body}
            stroke={line}
            strokeWidth={1.3}
          />
          <path
            d="M22.5 15 C16 15 11.5 19 11.5 24.2 C11.5 28 14.5 30.2 16.6 31.2 L14.6 35 L30.4 35 L28.4 31.2 C30.5 30.2 33.5 28 33.5 24.2 C33.5 19 29 15 22.5 15 Z"
            fill={body}
            stroke={line}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <rect
            x={11.5}
            y={34.5}
            width={22}
            height={4}
            rx={1.6}
            fill={body}
            stroke={line}
            strokeWidth={1.6}
          />
        </>
      )}
      {(type === 'c' || type === 'd') && (
        <>
          <circle cx={22.5} cy={24} r={15.5} fill={line} />
          <circle cx={22.5} cy={22.5} r={15.5} fill={body} stroke={line} strokeWidth={1.6} />
          <circle
            cx={22.5}
            cy={22.5}
            r={11}
            fill="none"
            stroke={accent}
            strokeWidth={1.4}
            opacity={0.7}
          />
          <circle
            cx={22.5}
            cy={22.5}
            r={6.5}
            fill="none"
            stroke={accent}
            strokeWidth={1}
            opacity={0.5}
          />
        </>
      )}
      {type === 'd' && (
        <>
          <path
            d="M14.5 27 L13.5 17 L18.5 21.5 L22.5 14.5 L26.5 21.5 L31.5 17 L30.5 27 Z"
            fill="#e3b341"
            stroke="#7a5a12"
            strokeWidth={1.2}
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

/** One more part drawn for each life lost. */
export function Gallows({ stage }: { stage: number }) {
  return (
    <svg width="100%" viewBox="0 0 120 130" aria-hidden={true}>
      <line x1={10} y1={122} x2={70} y2={122} stroke="var(--bbs-hi)" strokeWidth={5} />
      <line x1={30} y1={122} x2={30} y2={10} stroke="var(--bbs-hi)" strokeWidth={5} />
      <line x1={28} y1={10} x2={86} y2={10} stroke="var(--bbs-hi)" strokeWidth={5} />
      <line x1={86} y1={10} x2={86} y2={26} stroke="var(--bbs-dim)" strokeWidth={3} />
      {stage >= 1 && (
        <>
          <circle cx={86} cy={36} r={10} fill="none" stroke="var(--bbs-err)" strokeWidth={4} />
        </>
      )}
      {stage >= 2 && (
        <>
          <line x1={86} y1={46} x2={86} y2={82} stroke="var(--bbs-err)" strokeWidth={4} />
        </>
      )}
      {stage >= 3 && (
        <>
          <line x1={86} y1={54} x2={70} y2={72} stroke="var(--bbs-err)" strokeWidth={4} />
        </>
      )}
      {stage >= 4 && (
        <>
          <line x1={86} y1={54} x2={102} y2={72} stroke="var(--bbs-err)" strokeWidth={4} />
        </>
      )}
      {stage >= 5 && (
        <>
          <line x1={86} y1={82} x2={72} y2={106} stroke="var(--bbs-err)" strokeWidth={4} />
        </>
      )}
      {stage >= 6 && (
        <>
          <line x1={86} y1={82} x2={100} y2={106} stroke="var(--bbs-err)" strokeWidth={4} />
        </>
      )}
    </svg>
  );
}

export function DoorIcon({ game }: { game: string }) {
  return (
    <svg width="100%" height="100%" viewBox="0 0 44 44" aria-hidden={true}>
      {game === 'wordle' && (
        <>
          <rect x={3} y={3} width={17} height={17} rx={3} fill="#4a7d45" />
          <rect x={24} y={3} width={17} height={17} rx={3} fill="#c9a227" />
          <rect x={3} y={24} width={17} height={17} rx={3} fill="#787c7e" />
          <rect x={24} y={24} width={17} height={17} rx={3} fill="#4a7d45" />
        </>
      )}
      {game === 'hangman' && (
        <>
          <line x1={8} y1={39} x2={24} y2={39} stroke="var(--bbs-hi)" strokeWidth={3} />
          <line x1={14} y1={39} x2={14} y2={5} stroke="var(--bbs-hi)" strokeWidth={3} />
          <line x1={13} y1={5} x2={32} y2={5} stroke="var(--bbs-hi)" strokeWidth={3} />
          <line x1={32} y1={5} x2={32} y2={11} stroke="var(--bbs-hi)" strokeWidth={2} />
          <circle cx={32} cy={16} r={5} fill="none" stroke="var(--bbs-err)" strokeWidth={2.5} />
          <line x1={32} y1={21} x2={32} y2={31} stroke="var(--bbs-err)" strokeWidth={2.5} />
        </>
      )}
      {game === 'trivia' && (
        <>
          <rect
            x={6}
            y={4}
            width={32}
            height={36}
            fill="#0b57d0"
            stroke="#d8e6ff"
            strokeWidth={2}
          />
          <path d="M16 16 V12 H28 V20 H22 V26" fill="none" stroke="#ffffff" strokeWidth={4} />
          <rect x={20} y={30} width={4} height={4} fill="#ffffff" />
        </>
      )}
      {game === 'bj' && (
        <>
          <rect
            x={7}
            y={4}
            width={30}
            height={36}
            rx={4}
            fill="#f5f1e6"
            stroke="#2a2a2a"
            strokeWidth={2}
          />
          <path
            d="M22 32 C11 24 11 14 17.5 14 C20 14 22 15.6 22 18 C22 15.6 24 14 26.5 14 C33 14 33 24 22 32 Z"
            fill="#cf222e"
          />
        </>
      )}
    </svg>
  );
}

const LOGO = [
  ['███████ ██████▄ ██████▄ ▄██████', 'hi'],
  ['   ▄██▀ ██▄▄▄█▀ ██▄▄▄█▀ ▀█▄▄▄▄ ', 'sel'],
  [' ▄██▀   ██▀▀▀█▄ ██▀▀▀█▄  ▀▀▀▀█▄', 'sel'],
  ['███████ ██████▀ ██████▀ ██████▀', 'accent'],
] as const;

export function Logo() {
  return (
    <div className="bbs-logo" aria-hidden="true">
      {LOGO.map(([line, colour]) => (
        <div key={line} style={{ color: `var(--bbs-${colour})` }}>
          {line}
        </div>
      ))}
    </div>
  );
}
