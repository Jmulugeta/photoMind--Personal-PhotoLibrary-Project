import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api';
import DuelEntryForm from './DuelEntryForm';
import DuelHistory from './DuelHistory';
import DuelJudge from './DuelJudge';
import DuelMatch from './DuelMatch';
import './DailyDuel.css';

function clockText(seconds) {
  const hours = Math.floor(seconds / 3600).toString().padStart(2, '0');
  const minutes = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
  const rest = (seconds % 60).toString().padStart(2, '0');
  return `${hours}:${minutes}:${rest}`;
}

export default function DailyDuel({ libraryPhotos, displayName, onSummary }) {
  const [tab, setTab] = useState('my');
  const [today, setToday] = useState(null);
  const [history, setHistory] = useState([]);
  const [judgeDuel, setJudgeDuel] = useState(null);
  const [countdown, setCountdown] = useState(0);
  const [loading, setLoading] = useState(true);
  const [judgeLoading, setJudgeLoading] = useState(false);
  const [voting, setVoting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadToday = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const response = await apiFetch('/api/duel/today');
      if (!response.ok) throw new Error('Could not load today’s duel. Please try again.');
      const result = await response.json();
      setToday(result);
      setCountdown(result.seconds_until_next_theme);
      onSummary(result);
      setError('');
    } catch (loadError) {
      setError(loadError.message || 'Could not load today’s duel.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [onSummary]);

  const loadHistory = useCallback(async () => {
    try {
      const response = await apiFetch('/api/duel/history');
      if (response.ok) setHistory((await response.json()).results || []);
    } catch {
      // History can load again when the duel page is opened next time.
    }
  }, []);

  const loadJudge = useCallback(async () => {
    setJudgeLoading(true);
    try {
      const response = await apiFetch('/api/duel/judge');
      if (!response.ok) throw new Error('Could not load a duel to judge.');
      setJudgeDuel((await response.json()).duel);
      setError('');
    } catch (loadError) {
      setError(loadError.message || 'Could not load a duel to judge.');
    } finally {
      setJudgeLoading(false);
    }
  }, []);

  useEffect(() => {
    loadToday(true);
    loadHistory();
  }, [loadToday, loadHistory]);

  // Refresh only while a submitted duel is still waiting for votes.
  useEffect(() => {
    if (today?.my_match?.status !== 'waiting') return undefined;
    const timer = window.setInterval(() => loadToday(), 5000);
    return () => window.clearInterval(timer);
  }, [today?.my_match?.status, loadToday]);

  useEffect(() => {
    if (!today) return undefined;
    let remaining = today.seconds_until_next_theme;
    setCountdown(remaining);
    let timer;
    timer = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        remaining = 0;
        window.clearInterval(timer);
        loadToday();
      }
      setCountdown(remaining);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [today?.seconds_until_next_theme, loadToday]);

  useEffect(() => {
    if (tab === 'judge') loadJudge();
  }, [tab, loadJudge]);

  useEffect(() => {
    if (today?.my_match?.status === 'resolved') loadHistory();
  }, [today?.my_match?.status, loadHistory]);

  async function afterEnter() {
    await loadToday(true);
    await loadHistory();
  }

  async function vote(duelId, entryId) {
    setError('');
    setVoting(true);
    try {
      const response = await apiFetch('/api/duel/vote', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ duel_id: duelId, entry_id: entryId }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        if (response.status === 429) throw new Error('You’ve reached the limit of 30 votes per hour.');
        throw new Error(result.detail || 'Your vote could not be saved. Please try again.');
      }
      setNotice('Vote saved. Finding the next duel...');
      await loadJudge();
      window.setTimeout(() => setNotice(''), 1800);
    } catch (voteError) {
      setError(voteError.message || 'Your vote could not be saved.');
    } finally {
      setVoting(false);
    }
  }

  async function report(entryId) {
    setError('');
    try {
      const response = await apiFetch('/api/duel/report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_id: entryId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail || 'This photo could not be reported.');
      setNotice(result.hidden ? 'This photo was hidden after reports.' : 'Report received.');
      if (result.hidden) await loadToday();
      window.setTimeout(() => setNotice(''), 2200);
    } catch (reportError) {
      setError(reportError.message || 'This photo could not be reported.');
    }
  }

  return <section className="daily-duel-page">
    <div className="daily-duel-tabs" role="tablist" aria-label="Daily Duel">
      <button role="tab" aria-selected={tab === 'my'} className={tab === 'my' ? 'active' : ''} onClick={() => setTab('my')}>My duel</button>
      <button role="tab" aria-selected={tab === 'judge'} className={tab === 'judge' ? 'active' : ''} onClick={() => setTab('judge')}>Judge</button>
    </div>
    <div className="duel-theme-banner">
      <div><span className="duel-eyebrow">TODAY'S PHOTO THEME</span><h2>{today?.theme || 'Loading today’s theme...'}</h2></div>
      <div className="duel-countdown"><span>Next theme in</span><strong>{clockText(countdown)}</strong><small>UTC</small></div>
    </div>
    {error && <p className="duel-error duel-page-message" role="alert">{error}</p>}
    {notice && <p className="duel-notice duel-page-message" role="status">{notice}</p>}
    {loading ? <div className="duel-empty-state">Loading today’s duel...</div> : tab === 'judge' ? <DuelJudge duel={judgeDuel} loading={judgeLoading || voting} onVote={vote} /> : <>
      {today?.my_entry && today.my_match ? <DuelMatch today={today} onReport={report} /> : <DuelEntryForm libraryPhotos={libraryPhotos} displayName={displayName} onEntered={afterEnter} />}
      <DuelHistory results={history} />
    </>}
  </section>;
}
