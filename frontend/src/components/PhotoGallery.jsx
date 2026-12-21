import { useEffect, useState } from 'react';
import Icon from './Icon';
import { apiFetch } from '../api';

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
}

function PhotoImage({ photo, fallbackUrl }) {
  const [imageUrl, setImageUrl] = useState(photo.path ? '' : fallbackUrl);

  useEffect(() => {
    if (!photo.path) return undefined;
    let active = true;
    let objectUrl = '';
    apiFetch(photo.path)
      .then((response) => {
        if (!response.ok) throw new Error('Photo could not be loaded.');
        return response.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (active) setImageUrl(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo.path]);

  return imageUrl ? <img src={imageUrl} alt={photo.title} loading="lazy" /> : <span className="photo-image-loading" aria-label="Loading photo" />;
}

export default function PhotoGallery({ photos, activeCategory, query, isFallback, alternatives = [], onAlternative, searchActive = false, highlightNewest = false, onFavorite, signedIn = false }) {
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
      const fallbackUrl = photo.image ? `https://images.unsplash.com/${photo.image}?auto=format&fit=crop&w=900&q=85` : '';
      return <article className={`photo-card ${photo.size || ['tall', 'short', 'medium'][index % 3]} ${highlightNewest && index === 0 ? 'memory-new-photo' : ''}`} key={photo.id}>
        <div className="photo-image-wrap"><PhotoImage photo={photo} fallbackUrl={fallbackUrl} />
          <button className="photo-menu" aria-label={`More options for ${photo.title}`}><Icon name="more" size={20} /></button>
          {signedIn && Number.isInteger(photo.id) && onFavorite && <button className={`photo-favorite ${photo.favorite ? 'is-favorite' : ''}`} aria-label={photo.favorite ? `Remove ${photo.title} from favorites` : `Favorite ${photo.title}`} aria-pressed={Boolean(photo.favorite)} onClick={() => onFavorite(photo)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.4 8.5c0 5.2-8.4 11-8.4 11s-8.4-5.8-8.4-11a4.5 4.5 0 0 1 8.4-2.2 4.5 4.5 0 0 1 8.4 2.2Z" /></svg></button>}
          <div className="photo-overlay"><span>{photo.category}</span></div>
        </div>
        <div className="photo-caption"><div><h3>{photo.title}</h3><p>{photo.date || formatDate(photo.uploaded_at)}</p></div><button className="caption-menu" aria-label={`More options for ${photo.title}`}><Icon name="more" size={19} /></button></div>
      </article>;
    })}</div> : <div className="empty-state"><span className="empty-icon"><Icon name="search" size={22} /></span><h3>No photos found</h3><p>Try a different search or browse another category.</p>{alternatives.length > 0 && <div className="chip-list alternative-chips">{alternatives.map((tag) => <button key={tag} className="search-chip" onClick={() => onAlternative?.(tag)}>{tag}</button>)}</div>}</div>}
    <div className="gallery-footnote"><span className="footnote-line" />You’re all caught up<span className="footnote-line" /></div>
  </section>;
}
