import { useEffect, useRef, useState } from 'react';
import './MemoryCollected.css';

export default function MemoryCollected({ image, name, onDone }) {
  const [stage, setStage] = useState('flying');
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const doneRef = useRef(onDone);

  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setStage('confirmation');
      return undefined;
    }

    // Fly the photo toward the All photos button in the sidebar.
    let target = document.querySelector('[data-memory-target="all-photos"]');
    const sidebarBounds = target?.getBoundingClientRect();
    if (!sidebarBounds || sidebarBounds.right < 0 || sidebarBounds.left > window.innerWidth) {
      target = document.querySelector('.gallery-heading');
    }
    const bounds = target?.getBoundingClientRect();
    if (bounds) {
      setOffset({
        x: bounds.left + bounds.width / 2 - window.innerWidth / 2,
        y: bounds.top + bounds.height / 2 - window.innerHeight / 2,
      });
    }
    const timer = window.setTimeout(() => setStage('confirmation'), 600);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (stage !== 'confirmation') return undefined;
    const timer = window.setTimeout(() => doneRef.current?.(), 1800);
    return () => window.clearTimeout(timer);
  }, [stage]);

  const cardStyle = {
    '--memory-dx': `${offset.x}px`,
    '--memory-dy': `${offset.y}px`,
  };

  return <div className={`memory-layer memory-stage-${stage}`} onClick={() => stage === 'confirmation' && doneRef.current?.()}>
    {stage === 'flying' ? <div className="memory-flying-card" style={cardStyle} aria-hidden="true"><img src={image} alt="" /></div> : <div className="memory-confirmation-card" role="status" aria-live="polite">
      <div className="memory-check-ring"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="m13 25 7 7 15-16" /></svg></div>
      <strong>Memory collected, {name}</strong>
      <span className="memory-subtitle">Saved to your library</span>
      <span className="memory-plus-one">+1</span>
    </div>}
  </div>;
}
