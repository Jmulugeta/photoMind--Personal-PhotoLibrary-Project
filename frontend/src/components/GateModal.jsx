import { useEffect } from 'react';
import './GateModal.css';

export default function GateModal({ onClose, onSignUp }) {
  useEffect(() => {
    function handleKey(event) { if (event.key === 'Escape') onClose(); }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return <div className="gate-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="gate-modal" role="dialog" aria-modal="true" aria-labelledby="gate-title">
      <span className="gate-lock" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg></span>
      <h2 id="gate-title">Create a free account to continue</h2>
      <p>Keep a private library and build your Daily Duel streaks.</p>
      <button className="gate-primary" onClick={onSignUp}>Sign up / Log in</button>
      <button className="gate-later" onClick={onClose}>Not now</button>
    </section>
  </div>;
}
