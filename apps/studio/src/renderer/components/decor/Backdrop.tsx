// Hand-authored vector scenery of the approved layout: moon, castle silhouette, bats, spider webs, purple fog,
// dead branches, graves, candles and a carved pumpkin lantern. Purely decorative (aria-hidden, pointer-events
// none), drawn behind opaque panels. Static: scenery does not move, because motion is reserved for real events.
// None of these shapes stands in for the approved characters.

function Bat({ x, y, s }: { readonly x: number; readonly y: number; readonly s: number }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M0 0c-3-6-9-9-16-8 4 3 5 7 4 11-4-3-9-3-12 0 6 1 10 5 11 10 3-3 7-4 10-3 0 4 1 7 3 9 2-2 3-5 3-9 3-1 7 0 10 3 1-5 5-9 11-10-3-3-8-3-12 0-1-4 0-8 4-11-7-1-13 2-16 8z"
    />
  );
}

export function Backdrop({ enabled }: { readonly enabled: boolean }) {
  if (!enabled) return <div className="backdrop backdrop--plain" aria-hidden="true" />;
  return (
    <div className="backdrop" aria-hidden="true">
      <svg className="backdrop__sky" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMin slice" focusable="false">
        <defs>
          <radialGradient id="pd-moon" cx="50%" cy="45%" r="55%">
            <stop offset="0%" stopColor="#ffe3b0" />
            <stop offset="60%" stopColor="#f2b56b" />
            <stop offset="100%" stopColor="#c9783c" />
          </radialGradient>
          <radialGradient id="pd-moonglow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(255,190,120,0.45)" />
            <stop offset="100%" stopColor="rgba(255,190,120,0)" />
          </radialGradient>
          <linearGradient id="pd-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#24103d" />
            <stop offset="55%" stopColor="#1a0c2d" />
            <stop offset="100%" stopColor="#160b26" />
          </linearGradient>
          <radialGradient id="pd-fog" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(150,90,230,0.38)" />
            <stop offset="100%" stopColor="rgba(150,90,230,0)" />
          </radialGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#pd-sky)" />
        {/* stars */}
        <g fill="#fff4df" opacity="0.5">
          <circle cx="420" cy="60" r="1.4" />
          <circle cx="520" cy="130" r="1" />
          <circle cx="760" cy="40" r="1.2" />
          <circle cx="1210" cy="70" r="1.3" />
          <circle cx="1380" cy="150" r="1" />
          <circle cx="1490" cy="40" r="1.4" />
          <circle cx="980" cy="160" r="0.9" />
        </g>
        {/* moon: above the centre column (behind the phantom), clear of the left-aligned headings and the
            evidence labels on the right. viewBox x 924 ≈ centre of the content area at 1440 and 1024 px. */}
        {/* dimmed (round 6): headings and buttons in front of it stay legible */}
        <circle cx="924" cy="96" r="150" fill="url(#pd-moonglow)" opacity="0.45" />
        <circle cx="924" cy="96" r="64" fill="url(#pd-moon)" opacity="0.62" />
        <g fill="#c9783c" opacity="0.25">
          <circle cx="905" cy="80" r="10" />
          <circle cx="942" cy="110" r="7" />
          <circle cx="936" cy="72" r="4" />
        </g>
        {/* castle: centred under the moon, low and dim so headings and panels stay readable */}
        <g fill="#120720" opacity="0.5" transform="translate(114 -24)">
          <path d="M640 260V150l12-28 12 28v40h20v-70l14-34 14 34v70h18V120l16-40 16 40v80h16v-60l12-26 12 26v120h26v-90l14-30 14 30v90h20V170l10-22 10 22v90z" />
          <rect x="600" y="250" width="420" height="30" />
        </g>
        <g fill="#ffb35c" opacity="0.35" transform="translate(114 -24)">
          <rect x="724" y="160" width="5" height="9" rx="2" />
          <rect x="760" y="140" width="5" height="9" rx="2" />
          <rect x="836" y="190" width="5" height="9" rx="2" />
          <rect x="904" y="200" width="5" height="9" rx="2" />
        </g>
        {/* distant hills and graveyard */}
        <path d="M0 330C200 290 330 320 520 300S900 260 1100 290 1450 280 1600 300V900H0z" fill="#1c0d31" opacity="0.8" />
        {/* bats */}
        <g fill="#0d0518" opacity="0.55">
          <Bat x={1040} y={70} s={1.3} />
          <Bat x={1130} y={130} s={0.9} />
          <Bat x={820} y={56} s={0.8} />
          <Bat x={760} y={150} s={0.7} />
          <Bat x={1220} y={52} s={0.7} />
        </g>
        {/* fog */}
        <ellipse cx="400" cy="880" rx="520" ry="120" fill="url(#pd-fog)" />
        <ellipse cx="1200" cy="860" rx="600" ry="140" fill="url(#pd-fog)" />
        <ellipse cx="800" cy="520" rx="420" ry="160" fill="url(#pd-fog)" opacity="0.6" />
      </svg>

      {/* spider web, top right corner */}
      <svg className="backdrop__web backdrop__web--tr" viewBox="0 0 200 200" focusable="false">
        <g fill="none" stroke="rgba(255,244,223,0.28)" strokeWidth="1.1">
          <path d="M200 0 60 140M200 0 120 190M200 0 10 70M200 0 200 200M200 0 0 0" />
          <path d="M170 0c-2 14 4 26 30 30M140 0c-4 28 8 52 60 60M110 0c-6 42 12 78 90 90M80 0c-8 56 16 104 120 120" />
        </g>
      </svg>

      {/* bare tree and graves, bottom left */}
      <svg className="backdrop__tree" viewBox="0 0 300 600" preserveAspectRatio="xMinYMax meet" focusable="false">
        <g fill="none" stroke="#0e0619" strokeWidth="9" strokeLinecap="round">
          <path d="M60 600V380c0-60 20-110 60-150M90 300c30-30 70-40 110-30M80 360c-30-40-40-80-30-130M120 230c10-40 40-60 80-70" />
        </g>
        <g fill="#140a22">
          <path d="M150 600v-70c0-18 14-32 32-32s32 14 32 32v70z" />
          <path d="M228 600v-44c0-12 10-22 22-22s22 10 22 22v44z" />
        </g>
      </svg>

      {/* candles and a carved pumpkin lantern, bottom left corner */}
      <svg className="backdrop__lantern" viewBox="0 0 260 260" focusable="false">
        <defs>
          <radialGradient id="pd-flame" cx="50%" cy="60%" r="50%">
            <stop offset="0%" stopColor="#fff1b8" />
            <stop offset="70%" stopColor="#ffb347" />
            <stop offset="100%" stopColor="rgba(255,138,61,0)" />
          </radialGradient>
          <radialGradient id="pd-pumpkin" cx="45%" cy="40%" r="60%">
            <stop offset="0%" stopColor="#ff9c45" />
            <stop offset="100%" stopColor="#b9501c" />
          </radialGradient>
        </defs>
        <circle cx="160" cy="190" r="90" fill="rgba(255,138,61,0.16)" />
        <rect x="34" y="120" width="18" height="70" rx="3" fill="#f3e2c6" />
        <rect x="62" y="140" width="16" height="50" rx="3" fill="#ead6b6" />
        <ellipse cx="43" cy="110" rx="8" ry="14" fill="url(#pd-flame)" />
        <ellipse cx="70" cy="131" rx="7" ry="12" fill="url(#pd-flame)" />
        <ellipse cx="160" cy="205" rx="72" ry="52" fill="url(#pd-pumpkin)" />
        <path d="M160 153v104M124 160c-14 30-14 66 0 92M196 160c14 30 14 66 0 92" stroke="#9a3f14" strokeWidth="3" fill="none" opacity="0.6" />
        <path d="M156 155c0-12 4-20 12-24" stroke="#3d2a12" strokeWidth="6" strokeLinecap="round" fill="none" />
        <g fill="#ffe08a">
          <path d="M126 190l14-12 12 14z" />
          <path d="M194 190l-14-12-12 14z" />
          <path d="M160 200l-7 12h14z" />
          <path d="M122 222c12 10 26 14 38 14s26-4 38-14l-8 2-6-6-8 8-8-6-8 6-8-8-6 6z" />
        </g>
      </svg>
    </div>
  );
}
