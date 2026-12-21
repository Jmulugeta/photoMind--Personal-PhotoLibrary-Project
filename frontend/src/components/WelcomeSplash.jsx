import { useEffect, useState } from 'react';
import { samplePhotos } from '../data/samplePhotos';
import './WelcomeSplash.css';

const imageUrl = (image) => `https://images.unsplash.com/${image}?auto=format&fit=crop&w=2200&q=85`;

export default function WelcomeSplash({ onNext }) {
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    samplePhotos.forEach((photo) => {
      const image = new Image();
      image.src = imageUrl(photo.image);
    });
    const timer = window.setInterval(() => {
      setActive((current) => (current + 1) % samplePhotos.length);
      setFailed(false);
    }, 3500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    function handleKey(event) {
      if (event.key === 'Enter' || event.code === 'Space') {
        event.preventDefault();
        next();
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  function next() {
    setLeaving(true);
    window.setTimeout(onNext, 260);
  }

  return <main className={`welcome-splash ${leaving ? 'is-leaving' : ''}`}>
    <div className="welcome-splash-gradient" />
    {!failed && <img key={active} className="welcome-splash-background" src={imageUrl(samplePhotos[active].image)} alt="" onError={() => setFailed(true)} />}
    <div className="welcome-splash-tint" />
    <div className="splash-polaroids" aria-hidden="true">
      {[1, 4, 7].map((offset, index) => <div key={offset} className={`splash-polaroid polaroid-${index + 1}`}><img src={imageUrl(samplePhotos[(active + offset) % samplePhotos.length].image)} alt="" onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }} /></div>)}
    </div>
    <section className="welcome-splash-content">
      <div className="splash-logo"><span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span></div>
      <p className="splash-kicker">A PLACE FOR YOUR EVERYDAY MAGIC</p>
      <h1>Welcome to<br />PhotoMind</h1>
      <p className="splash-tagline">Capture it. Keep it. Win the day.</p>
      <div className="splash-dots" aria-label={`Photo ${active + 1} of ${samplePhotos.length}`}>
        {samplePhotos.map((photo, index) => <span key={photo.id} className={index === active ? 'active' : ''} />)}
      </div>
      <button className="splash-next" onClick={next}>Next <span aria-hidden="true">→</span></button>
    </section>
    <span className="splash-photo-caption">A collection of little moments</span>
  </main>;
}
