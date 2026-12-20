import { useEffect, useRef, useState } from 'react';

export default function WelcomeModal({ mode, initialName = '', onSave, onSkip, onClose }) {
  const [draft, setDraft] = useState(initialName);
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const isWelcome = mode === 'welcome';

  useEffect(() => {
    setDraft(initialName);
    inputRef.current?.focus();
  }, [initialName]);

  useEffect(() => {
    if (isWelcome) return undefined;
    // Only the edit dialog can be dismissed with Escape.
    function handleKey(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isWelcome, onClose]);

  function submit(event) {
    event.preventDefault();
    const name = draft.trim().slice(0, 24);
    if (!name) {
      setError('Please enter at least one character.');
      return;
    }
    onSave(name);
  }

  return <div className="welcome-modal-backdrop" role="presentation">
    <section className="welcome-modal" role="dialog" aria-modal="true" aria-labelledby="welcome-modal-title">
      {!isWelcome && <button className="welcome-modal-close" onClick={onClose} aria-label="Close name editor">×</button>}
      <span className="welcome-modal-mark"><span className="brand-mark"><span /></span></span>
      <h2 id="welcome-modal-title">{isWelcome ? 'Welcome to PhotoMind' : 'Edit your name'}</h2>
      <p>{isWelcome ? 'Make this little library yours.' : 'What should we call you?'}</p>
      <form onSubmit={submit}>
        <label className="welcome-name-label" htmlFor="display-name">What should we call you?</label>
        <input ref={inputRef} id="display-name" value={draft} required maxLength={24} onChange={(event) => { setDraft(event.target.value); setError(''); }} placeholder="What should we call you?" autoComplete="given-name" />
        {error && <span className="welcome-name-error" role="alert">{error}</span>}
        <button className="welcome-submit" type="submit">{isWelcome ? 'Start my library' : 'Save name'}</button>
      </form>
      {isWelcome && <button className="welcome-skip" type="button" onClick={onSkip}>Skip</button>}
    </section>
  </div>;
}
