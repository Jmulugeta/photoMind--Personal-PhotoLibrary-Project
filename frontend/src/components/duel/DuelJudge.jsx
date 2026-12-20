import DuelPhoto from './DuelPhoto';

export default function DuelJudge({ duel, loading, onVote }) {
  if (loading) return <div className="duel-empty-state">Finding a duel to judge...</div>;
  if (!duel) return <div className="duel-empty-state"><h3>No duels to judge right now</h3><p>Check back after more players enter today's theme.</p></div>;

  return <section className="duel-judge-panel">
    <div className="duel-match-heading"><span className="duel-eyebrow">JUDGE TODAY'S THEME</span><h2>{duel.theme}</h2><p>Tap the photo you think best fits the theme.</p></div>
    <div className="duel-judge-pair">{duel.entries.map((entry) => <button className="duel-judge-choice" key={entry.entry_id} onClick={() => onVote(duel.duel_id, entry.entry_id)} disabled={loading}>
      {entry.hidden ? <div className="duel-hidden-photo">Photo hidden after reports</div> : <DuelPhoto photoUrl={entry.photo_url} alt={`${entry.display_name} duel photo`} className="duel-photo" />}
      <strong>{entry.is_bot ? 'PhotoMind Bot' : entry.display_name}</strong>
    </button>)}</div>
    {duel.votes.items.some((vote) => vote.is_demo) && <div className="duel-demo-labels">{duel.votes.items.filter((vote) => vote.is_demo).map((vote, index) => <span key={`${vote.created_at}-${index}`}>Demo crowd</span>)}</div>}
  </section>;
}
