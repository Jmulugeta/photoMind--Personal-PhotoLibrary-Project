import Icon from './Icon';

const categoryIcons = { Nature: 'sun', People: 'people', Travel: 'compass', Architecture: 'building', Food: 'sparkle', Uncategorized: 'grid' };

export default function Sidebar({ categories, activeCategory, onSelect, menuOpen, onClose }) {
  return <>
    <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#home" aria-label="PhotoMind home" onClick={() => onSelect('All photos')}>
        <span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span>
      </a>
      <div className="sidebar-label">LIBRARY</div>
      <nav className="category-nav" aria-label="Photo categories">
        {categories.map((category) => <button key={category.name} className={`nav-item ${activeCategory === category.name ? 'active' : ''}`} onClick={() => onSelect(category.name)}>
          <Icon name={category.name === 'All photos' ? 'grid' : categoryIcons[category.name] || 'grid'} size={18} />
          <span className="nav-name">{category.name}</span><span className="nav-count">{category.count}</span>
        </button>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="storage-card"><div className="storage-title"><span>Storage</span><span>Local <span className="storage-muted">library</span></span></div><div className="storage-track"><span /></div><p>Your memories stay on this device.</p></div>
        <button className="profile-button"><span className="avatar">J</span><span className="profile-copy"><strong>Jamie Parker</strong><small>Personal library</small></span><Icon name="more" size={19} /></button>
      </div>
    </aside>
    {menuOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={onClose} />}
  </>;
}
