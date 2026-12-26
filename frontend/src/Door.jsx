/* The door drawing. CSS swings the leaf and colours the reader by state. */
export default function Door({ state }) {
  return (
    <svg className="door" data-state={state} viewBox="0 0 260 300" aria-hidden="true">
      <path className="door-floor" d="M4 288H256" />
      <rect className="door-frame" x="38" y="18" width="148" height="270" rx="3" />
      <rect className="door-gap" x="48" y="28" width="128" height="260" />
      <g className="door-leaf">
        <rect className="door-panel" x="48" y="28" width="128" height="260" />
        <rect className="door-window" x="70" y="52" width="26" height="104" rx="3" />
        <rect className="door-plate" x="152" y="150" width="12" height="44" rx="3" />
        <path className="door-handle" d="M158 166H134" />
      </g>
      <path className="door-bar" d="M30 128H194M30 214H194" />
      <rect className="reader" x="208" y="136" width="34" height="56" rx="6" />
      <circle className="reader-light" cx="225" cy="150" r="5" />
      <path className="reader-wave" d="M217 176a11 11 0 0 1 16 0M221 181a5.500 5.500 0 0 1 8 0" />
    </svg>
  );
}
