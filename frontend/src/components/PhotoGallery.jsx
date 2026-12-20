import Icon from './Icon';

const API_URL = 'http://localhost:8000';

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
}

export default function PhotoGallery({ photos, activeCategory, query, isFallback, alternatives = [], onAlternative, searchActive = false }) {
  const visiblePhotos = photos.filter((photo) => {
    if (searchActive) return true;
    const matchesCategory = activeCategory === 'All photos' || photo.category === activeCategory;
    const searchableText = `${photo.title} ${photo.category} ${photo.description || ''}`.toLowerCase();
    return matchesCategory && searchableText.includes(query.trim().toLowerCase());
  });

  return <section className="gallery-section">
    <div className="gallery-heading">
      <div><h2>{activeCategory === 'All photos' ? (searchActive ? 'Search results' : 'Recently added') : activeCategory}</h2><span className="result-count">{visiblePhotos.length} photos{isFallback ? ' · sample gallery' : ''}</span></div>
      <button className="sort-button">Recently added <Icon name="chevron" size={16} /></button>
    </div>
    {visiblePhotos.length ? <div className="photo-grid">{visiblePhotos.map((photo, index) => {
      const imageUrl = photo.path ? `${API_URL}${photo.path}` : `https://images.unsplash.com/${photo.image}?auto=format&fit=crop&w=900&q=85`;
      return <article className={`photo-card ${photo.size || ['tall', 'short', 'medium'][index % 3]}`} key={photo.id}>
        <div className="photo-image-wrap"><img src={imageUrl} alt={photo.title} loading="lazy" />
          <button className="photo-menu" aria-label={`More options for ${photo.title}`}><Icon name="more" size={20} /></button>
          <div className="photo-overlay"><span>{photo.category}</span></div>
        </div>
        <div className="photo-caption"><div><h3>{photo.title}</h3><p>{photo.date || formatDate(photo.uploaded_at)}</p></div><button className="caption-menu" aria-label={`More options for ${photo.title}`}><Icon name="more" size={19} /></button></div>
      </article>;
    })}</div> : <div className="empty-state"><span className="empty-icon"><Icon name="search" size={22} /></span><h3>No photos found</h3><p>Try a different search or browse another category.</p>{alternatives.length > 0 && <div className="chip-list alternative-chips">{alternatives.map((tag) => <button key={tag} className="search-chip" onClick={() => onAlternative?.(tag)}>{tag}</button>)}</div>}</div>}
    <div className="gallery-footnote"><span className="footnote-line" />You’re all caught up<span className="footnote-line" /></div>
  </section>;
}
