export default function FlameStreak({ count = 0, compact = false }) {
  return <span className={`duel-streak-badge ${compact ? 'duel-streak-compact' : ''}`} aria-label={`${count} day win streak`}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8c.8 3.2-2.1 4.7-2.1 7.1 0 1 .5 1.7 1.3 2.2-.2-1.6 1.1-2.6 2.2-3.6 1.6 1.5 3.1 3.4 3.1 6.1a4.5 4.5 0 0 1-9 0c0-2.3 1-4 2.4-5.6C5.2 11.2 4 13.7 4 16a8 8 0 0 0 16 0c0-5.2-4.2-9.2-8-13.2Z" /></svg>
    <strong>{count}</strong>
  </span>;
}
