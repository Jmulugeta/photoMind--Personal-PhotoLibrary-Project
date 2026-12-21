import Icon from './Icon';

function LockIcon() { return <svg className="guest-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>; }

export default function PhotoToolbar({ query, onQueryChange, onSearch, onUpload, onCamera, uploading, suggestions, searchOpen, onSearchOpen, guest = false, onLocked }) {
  return <section className="toolbar" aria-label="Photo tools">
    <div className="search-wrap">
      <label className="search-box"><Icon name="search" size={20} />
        <input value={query} onFocus={onSearchOpen} onChange={(event) => onQueryChange(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && onSearch()} placeholder="Search your photos..." aria-label="Search your photos" />
        {query && <button type="button" className="clear-search" onMouseDown={(event) => event.preventDefault()} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onQueryChange(''); }} aria-label="Clear search"><Icon name="close" size={16} /></button>}
        {!query && <span className="shortcut">Search</span>}
      </label>
      {searchOpen && <div className="search-dropdown"><strong>Try searching</strong><div className="chip-list">
        {[...(suggestions?.tags || []), ...(suggestions?.categories || [])].slice(0, 12).map((item) => <button key={item} className="search-chip" onMouseDown={(event) => event.preventDefault()} onClick={() => onSearch(item)}>{item}</button>)}
        {!suggestions && <span className="suggestion-loading">Loading suggestions...</span>}
      </div></div>}
    </div>
    <button className={`upload-button ${guest ? 'is-guest-locked' : ''}`} onClick={guest ? onLocked : onUpload} disabled={!guest && uploading}><Icon name="plus" size={18} /><span>{uploading ? 'Uploading...' : 'Upload photos'}</span>{guest && <LockIcon />}</button>
    <button className={`camera-launch-button ${guest ? 'is-guest-locked' : ''}`} onClick={guest ? onLocked : onCamera} disabled={!guest && uploading}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 9v9A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5Z"/><circle cx="12" cy="13" r="3.5"/></svg>
      <span>Take Photo</span>{guest && <LockIcon />}
    </button>
  </section>;
}
