const PATHS = {
  heart: 'M12 21 3 12a5.5 5.5 0 0 1 9-7 5.5 5.5 0 0 1 9 7z',
  menu: 'M3 6h18M3 12h18M3 18h18',
};

// `label` is required: it is the only name a screen reader gets for the button.
export default function IconButton({ icon, label, className = '', ...props }) {
  return (
    <button type="button" {...props} aria-label={label} className={`icon-button ${className}`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d={PATHS[icon]} />
      </svg>
    </button>
  );
}
