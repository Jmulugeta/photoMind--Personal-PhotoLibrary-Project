export default function DuelResult({ won, streak = 0, best = 0 }) {
  return <section className={`duel-result-card memory-confirmation-card ${won ? 'duel-result-win' : 'duel-result-loss'}`} role="status" aria-live="polite">
    {won && <div className="memory-check-ring"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="m13 25 7 7 15-16" /></svg></div>}
    <strong>{won ? `You won! 🔥 ${streak}-day streak` : 'Streak reset. New theme tomorrow'}</strong>
    <span className="memory-subtitle">{won ? 'Nice shot, keep your streak going.' : `Best streak: ${best} ${best === 1 ? 'day' : 'days'}`}</span>
  </section>;
}
