// The mark: two rings (two scans) and the one dot that does not line up.
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="9.5" cy="12" r="6.8" fill="none" stroke="#a9c8ff" strokeWidth="1.6" opacity="0.55" />
      <circle cx="14.5" cy="12" r="6.8" fill="none" stroke="#a9c8ff" strokeWidth="1.6" />
      <circle cx="17.4" cy="9.2" r="2" fill="#ff6b57" />
    </svg>
  );
}
