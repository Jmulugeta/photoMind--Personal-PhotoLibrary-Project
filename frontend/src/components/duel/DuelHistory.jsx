export default function DuelHistory({ results = [] }) {
  return <section className="duel-history">
    <h3>Recent results</h3>
    {results.length ? <div className="duel-history-list">{results.map((result, index) => <div className="duel-history-row" key={`${result.day}-${index}`}>
      <span className={`duel-history-result ${result.outcome === 'win' ? 'duel-win' : 'duel-loss'}`}>{result.outcome === 'win' ? 'Win' : 'Loss'}</span>
      <span className="duel-history-theme">{result.theme}</span>
      <span className="duel-history-opponent">vs {result.opponent_name}{result.opponent_is_bot ? ' · Bot' : ''}</span>
      <span className="duel-history-date">{result.day}</span>
    </div>)}</div> : <p className="duel-muted">Your results will show here after a duel is decided.</p>}
  </section>;
}
