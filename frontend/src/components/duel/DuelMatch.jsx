import DuelPhoto from './DuelPhoto';
import DuelResult from './DuelResult';

export default function DuelMatch({ today, onReport }) {
  const match = today.my_match;
  const mine = today.my_entry;
  const opponent = match.opponent;
  const won = match.winner_entry_id === mine.entry_id;
  const voteProgress = Math.min(100, (match.votes.total / match.votes.needed) * 100);

  return <section className="duel-match-panel">
    <div className="duel-match-heading"><span className="duel-eyebrow">TODAY'S THEME</span><h2>{match.theme}</h2><h3>You vs Opponent</h3></div>
    <div className="duel-split">
      <article className="duel-side">
        <DuelPhoto photoUrl={mine.photo_url} alt="Your duel photo" className="duel-photo" />
        <strong>You · {mine.display_name}</strong>
      </article>
      <span className="duel-vs-badge">VS</span>
      <article className="duel-side">
        {opponent.hidden ? <div className="duel-hidden-photo">Photo hidden after reports</div> : <DuelPhoto photoUrl={opponent.photo_url} alt={`${opponent.display_name} duel photo`} className="duel-photo" />}
        <strong>{opponent.is_bot ? 'PhotoMind Bot' : opponent.display_name}</strong>
        {!opponent.hidden && <button className="duel-report-button" onClick={() => onReport(opponent.entry_id)}>Report photo</button>}
      </article>
    </div>
    {match.status === 'hidden' ? <p className="duel-muted">This matchup is unavailable because a photo was reported.</p> : match.status === 'resolved' ? <DuelResult won={won} streak={today.streak.current} best={today.streak.best} /> : <div className="duel-vote-progress">
      <div className="duel-progress-copy"><strong>Waiting for votes ({match.votes.total}/{match.votes.needed})</strong><span>{match.votes.needed - match.votes.total} more to decide</span></div>
      <div className="duel-progress-track"><span style={{ width: `${voteProgress}%` }} /></div>
    </div>}
    {match.votes.items.some((vote) => vote.is_demo) && <div className="duel-demo-labels">{match.votes.items.filter((vote) => vote.is_demo).map((vote, index) => <span key={`${vote.created_at}-${index}`}>Demo crowd</span>)}</div>}
  </section>;
}
