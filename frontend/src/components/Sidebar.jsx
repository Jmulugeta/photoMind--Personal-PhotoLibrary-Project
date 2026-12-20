import Icon from './Icon';
import ProfileMenu from './ProfileMenu';

const categoryIcons = { Nature: 'sun', People: 'people', Travel: 'compass', Architecture: 'building', Food: 'sparkle', Uncategorized: 'grid' };

export default function Sidebar({ categories, activeCategory, onSelect, menuOpen, onClose, name, onEditName, onResetName }) {
  return <>
    <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#home" aria-label="PhotoMind home" onClick={() => onSelect('All photos')}>
        <span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span>
      </a>
      <div className="sidebar-label">LIBRARY</div>
      <nav className="category-nav" aria-label="Photo categories">
        {categories.map((category) => <button key={category.name} data-memory-target={category.name === 'All photos' ? 'all-photos' : undefined} className={`nav-item ${activeCategory === category.name ? 'active' : ''}`} onClick={() => onSelect(category.name)}>
          <Icon name={category.name === 'All photos' ? 'grid' : categoryIcons[category.name] || 'grid'} size={18} />
          <span className="nav-name">{category.name}</span><span className="nav-count">{category.count}</span>
        </button>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="storage-card"><div className="storage-title"><span>Storage</span><span>Local <span className="storage-muted">library</span></span></div><div className="storage-track"><span /></div><p>Demo: your photos are private to this browser and deleted after 24 hours.</p></div>
        <ProfileMenu name={name} onEdit={onEditName} onReset={onResetName} />
      </div>
    </aside>
    {menuOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={onClose} />}
  </>;
}
