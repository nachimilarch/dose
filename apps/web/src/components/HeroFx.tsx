/** Decorative animated graphics for the marketing hero: aurora blobs, orbit rings, a capsule, a molecule and sparkles.
 *  Purely visual (aria-hidden); all motion is switched off by prefers-reduced-motion in vivid.css. */
export function HeroFx() {
  return (
    <div className="fx" aria-hidden>
      <span className="fx-blob fx-b1" />
      <span className="fx-blob fx-b2" />
      <span className="fx-blob fx-b3" />
      <span className="fx-grid" />
      <svg className="fx-orbits" viewBox="0 0 600 600" fill="none">
        <defs>
          <linearGradient id="fxg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#E81858" /><stop offset="1" stopColor="#F8C008" /></linearGradient>
          <linearGradient id="fxg2" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#3FB3A8" /><stop offset="1" stopColor="#8F86F0" /></linearGradient>
        </defs>
        <circle cx="300" cy="300" r="210" stroke="url(#fxg2)" strokeOpacity="0.35" strokeDasharray="2 10" strokeLinecap="round" strokeWidth="2" />
        <circle cx="300" cy="300" r="280" stroke="url(#fxg1)" strokeOpacity="0.22" strokeWidth="1.2" />
        <g className="fx-sat"><circle cx="300" cy="20" r="7" fill="#F8C008" /></g>
        <g className="fx-sat fx-sat2"><circle cx="300" cy="90" r="5" fill="#3FB3A8" /></g>
      </svg>
      <svg className="fx-capsule" viewBox="0 0 120 52">
        <defs><linearGradient id="fxcap" x1="0" x2="1"><stop offset="0" stopColor="#E81858" /><stop offset="0.5" stopColor="#E81858" /><stop offset="0.5" stopColor="#F8C008" /><stop offset="1" stopColor="#F8C008" /></linearGradient></defs>
        <rect x="2" y="2" width="116" height="48" rx="24" fill="url(#fxcap)" />
        <rect x="14" y="10" width="34" height="8" rx="4" fill="#fff" opacity="0.45" />
      </svg>
      <svg className="fx-molecule" viewBox="0 0 120 120" fill="none">
        <g stroke="#3FB3A8" strokeWidth="3" strokeLinecap="round">
          <path d="M60 18 96 39v42L60 102 24 81V39Z" />
          <path d="M60 18V2M96 81l14 8M24 81l-14 8" />
        </g>
        <circle cx="60" cy="18" r="7" fill="#3FB3A8" /><circle cx="96" cy="39" r="6" fill="#8F86F0" /><circle cx="96" cy="81" r="7" fill="#F8C008" />
        <circle cx="60" cy="102" r="6" fill="#E81858" /><circle cx="24" cy="81" r="7" fill="#3FB3A8" /><circle cx="24" cy="39" r="6" fill="#F8C008" />
      </svg>
      <i className="fx-spark fx-s1" /><i className="fx-spark fx-s2" /><i className="fx-spark fx-s3" /><i className="fx-spark fx-s4" /><i className="fx-spark fx-s5" />
    </div>
  );
}
