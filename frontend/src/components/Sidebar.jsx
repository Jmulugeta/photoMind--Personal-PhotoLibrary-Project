import Icon from './Icon';
import ProfileMenu from './ProfileMenu';
import FlameStreak from './duel/FlameStreak';

const categoryIcons = { Nature: 'sun', People: 'people', Travel: 'compass', Architecture: 'building', Food: 'sparkle', Uncategorized: 'grid' };

export default function Sidebar({ categories, activeCategory, onSelect, menuOpen, onClose, name, email, guest = false, onLocked, onEditName, onResetName, onLogout, onGuestSignUp, streak = 0, cleanupCount = 0 }) {
  return <>
    <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
      <div className="sidebar-brand-lockup">
        <a className="brand" href="#home" aria-label="PhotoMind home" onClick={() => onSelect('All photos')}>
          <span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span>
        </a>
        <span className="sidebar-tagline">Put your mind to memory.</span>
      </div>
      <div className="sidebar-label">LIBRARY</div>
      <nav className="category-nav" aria-label="Photo categories">
        {categories.map((category) => <button key={category.name} data-memory-target={category.name === 'All photos' ? 'all-photos' : undefined} className={`nav-item ${activeCategory === category.name ? 'active' : ''}`} onClick={() => onSelect(category.name)}>
          <Icon name={category.name === 'All photos' ? 'grid' : categoryIcons[category.name] || 'grid'} size={18} />
          <span className="nav-name">{category.name}</span><span className="nav-count">{category.count}</span>
        </button>)}
        <button className={`nav-item duel-nav-item ${activeCategory === 'Daily Duel' ? 'active' : ''} ${guest ? 'is-guest-locked' : ''}`} onClick={guest ? onLocked : () => onSelect('Daily Duel')}>
          <svg className="duel-nav-flame" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8c.8 3.2-2.1 4.7-2.1 7.1 0 1 .5 1.7 1.3 2.2-.2-1.6 1.1-2.6 2.2-3.6 1.6 1.5 3.1 3.4 3.1 6.1a4.5 4.5 0 0 1-9 0c0-2.3 1-4 2.4-5.6C5.2 11.2 4 13.7 4 16a8 8 0 0 0 16 0c0-5.2-4.2-9.2-8-13.2Z" /></svg>
          <span className="nav-name">Daily Duel</span>{guest ? <GuestLock /> : <FlameStreak count={streak} compact />}
        </button>
        <button className={`nav-item cleanup-nav-item ${activeCategory === 'Cleanup' ? 'active' : ''} ${guest ? 'is-guest-locked' : ''}`} onClick={guest ? onLocked : () => onSelect('Cleanup')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M6 7l1 14h10l1-14M9 7V4h6v3M10 11v6M14 11v6" /></svg>
          <span className="nav-name">Cleanup</span>{guest ? <GuestLock /> : <span className="cleanup-count-badge">{cleanupCount}</span>}
        </button>
      </nav>
      <div className="sidebar-bottom">
        <div className="storage-card"><div className="storage-title"><span>Storage</span><span>Local <span className="storage-muted">library</span></span></div><div className="storage-track"><span /></div><p>Demo: your photos are private to this browser and deleted after 24 hours.</p></div>
        <ProfileMenu name={name} email={email} guest={guest} onEdit={onEditName} onReset={onResetName} onLogout={onLogout} onGuestSignUp={onGuestSignUp} />
      </div>
    </aside>
    {menuOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={onClose} />}
  </>;
}

function GuestLock() { return <svg className="guest-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>; }
