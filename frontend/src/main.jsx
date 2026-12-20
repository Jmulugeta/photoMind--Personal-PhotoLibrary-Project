import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const photos = [
  { id: 1, title: 'Morning in the Dolomites', category: 'Nature', date: 'OCT 14, 2024', size: 'tall', image: 'photo-1464822759023-fed622ff2c3b' },
  { id: 2, title: 'A quiet kind of Sunday', category: 'People', date: 'OCT 12, 2024', size: 'short', image: 'photo-1534528741775-53994a69daeb' },
  { id: 3, title: 'The little details', category: 'Architecture', date: 'OCT 08, 2024', size: 'medium', image: 'photo-1511818966892-d7d671e672a2' },
  { id: 4, title: 'Somewhere by the sea', category: 'Travel', date: 'SEP 29, 2024', size: 'tall', image: 'photo-1519046904884-53103b34b206' },
  { id: 5, title: 'Sunday market flowers', category: 'Food', date: 'SEP 22, 2024', size: 'medium', image: 'photo-1490750967868-88aa4486c946' },
  { id: 6, title: 'Golden hour, always', category: 'Nature', date: 'SEP 18, 2024', size: 'short', image: 'photo-1470252649378-9c29740c9fa8' },
  { id: 7, title: 'A table for two', category: 'Food', date: 'SEP 10, 2024', size: 'tall', image: 'photo-1517248135467-4c7edcad34c4' },
  { id: 8, title: 'Into the blue', category: 'Travel', date: 'AUG 26, 2024', size: 'medium', image: 'photo-1507525428034-b723cf961d3e' },
  { id: 9, title: 'Lines and light', category: 'Architecture', date: 'AUG 19, 2024', size: 'short', image: 'photo-1487958449943-2429e8be8625' },
];

const categories = [
  { name: 'All photos', icon: 'grid', count: '248' },
  { name: 'Nature', icon: 'sun', count: '86' },
  { name: 'People', icon: 'people', count: '54' },
  { name: 'Travel', icon: 'compass', count: '42' },
  { name: 'Architecture', icon: 'building', count: '38' },
  { name: 'Food', icon: 'sparkle', count: '28' },
];

function Icon({ name, size = 18 }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  const paths = {
    grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></>,
    sun: <><circle cx="12" cy="12" r="3.8"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2.5 12h2m15 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
    people: <><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.5-3 2.4-4.5 5.5-4.5s5 1.5 5.5 4.5M16 5.5a3 3 0 0 1 0 5.8M17 14.8c2.1.5 3.3 1.9 3.5 4.2"/></>,
    compass: <><circle cx="12" cy="12" r="9"/><path d="m15.8 8.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z"/></>,
    building: <><path d="M4 20V5.5L12 3l8 2.5V20M2.5 20h19M8 8h1m6 0h1M8 11.5h1m6 0h1M10 20v-4h4v4"/></>,
    sparkle: <><path d="m12 3 1.4 5.6L19 10l-5.6 1.4L12 17l-1.4-5.6L5 10l5.6-1.4L12 3ZM19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z"/></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    chevron: <path d="m7 10 5 5 5-5"/>,
    more: <><circle cx="5" cy="12" r=".8"/><circle cx="12" cy="12" r=".8"/><circle cx="19" cy="12" r=".8"/></>,
    close: <><path d="m6 6 12 12M18 6 6 18"/></>,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function App() {
  const [activeCategory, setActiveCategory] = useState('All photos');
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const visiblePhotos = useMemo(() => photos.filter((photo) => {
    const matchesCategory = activeCategory === 'All photos' || photo.category === activeCategory;
    const search = query.trim().toLowerCase();
    const matchesSearch = !search || `${photo.title} ${photo.category}`.toLowerCase().includes(search);
    return matchesCategory && matchesSearch;
  }), [activeCategory, query]);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
        <a className="brand" href="#home" aria-label="PhotoMind home" onClick={() => setActiveCategory('All photos')}>
          <span className="brand-mark"><span /></span>
          <span>photo<span className="brand-light">mind</span></span>
        </a>

        <div className="sidebar-label">LIBRARY</div>
        <nav className="category-nav" aria-label="Photo categories">
          {categories.map((category) => (
            <button
              key={category.name}
              className={`nav-item ${activeCategory === category.name ? 'active' : ''}`}
              onClick={() => { setActiveCategory(category.name); setMenuOpen(false); }}
            >
              <Icon name={category.icon} size={18} />
              <span className="nav-name">{category.name}</span>
              <span className="nav-count">{category.count}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="storage-card">
            <div className="storage-title"><span>Storage</span><span>2.4 GB <span className="storage-muted">/ 10 GB</span></span></div>
            <div className="storage-track"><span /></div>
            <p>Your memories are looking good.</p>
          </div>
          <button className="profile-button">
            <span className="avatar">J</span>
            <span className="profile-copy"><strong>Jamie Parker</strong><small>Personal library</small></span>
            <Icon name="more" size={19} />
          </button>
        </div>
      </aside>

      {menuOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}

      <main className="main-content" id="home">
        <header className="mobile-header">
          <button className="mobile-brand" onClick={() => setMenuOpen(true)}><span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span></button>
          <button className="mobile-menu-button" aria-label="Open categories" onClick={() => setMenuOpen(true)}><span /><span /><span /></button>
        </header>

        <div className="content-wrap">
          <section className="welcome-row">
            <div>
              <div className="eyebrow"><span className="eyebrow-dot" /> YOUR PERSONAL PHOTO LIBRARY</div>
              <h1>{activeCategory === 'All photos' ? 'Good morning, Jamie' : activeCategory}</h1>
              <p className="welcome-subtitle">A little space for all the things you want to remember.</p>
            </div>
            <div className="photo-total"><strong>248</strong><span>photos in your library</span></div>
          </section>

          <section className="toolbar" aria-label="Photo tools">
            <label className="search-box">
              <Icon name="search" size={20} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your photos..." aria-label="Search your photos" />
              {query && <button className="clear-search" onClick={() => setQuery('')} aria-label="Clear search"><Icon name="close" size={16} /></button>}
              {!query && <span className="shortcut">⌘ K</span>}
            </label>
            <button className="upload-button" onClick={() => document.getElementById('photo-picker')?.click()}><Icon name="plus" size={18} /><span>Upload photos</span></button>
            <input id="photo-picker" className="hidden-input" type="file" accept="image/*" multiple aria-label="Choose photos to upload" />
          </section>

          <section className="gallery-section">
            <div className="gallery-heading">
              <div><h2>{activeCategory === 'All photos' ? 'Recently added' : activeCategory}</h2><span className="result-count">{visiblePhotos.length} photos</span></div>
              <button className="sort-button">Recently added <Icon name="chevron" size={16} /></button>
            </div>

            {visiblePhotos.length ? (
              <div className="photo-grid">
                {visiblePhotos.map((photo) => (
                  <article className={`photo-card ${photo.size}`} key={photo.id}>
                    <div className="photo-image-wrap">
                      <img src={`https://images.unsplash.com/${photo.image}?auto=format&fit=crop&w=900&q=85`} alt={photo.title} loading="lazy" />
                      <button className="photo-menu" aria-label={`More options for ${photo.title}`}><Icon name="more" size={20} /></button>
                      <div className="photo-overlay"><span>{photo.category}</span></div>
                    </div>
                    <div className="photo-caption"><div><h3>{photo.title}</h3><p>{photo.date}</p></div><button className="caption-menu" aria-label={`More options for ${photo.title}`}><Icon name="more" size={19} /></button></div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty-state"><span className="empty-icon"><Icon name="search" size={22} /></span><h3>No photos found</h3><p>Try a different search or browse another category.</p></div>
            )}
            <div className="gallery-footnote"><span className="footnote-line" />You’re all caught up<span className="footnote-line" /></div>
          </section>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>,
);
