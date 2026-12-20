import Icon from './Icon';

export default function PhotoToolbar({ query, onQueryChange, onSearch, onUpload, uploading, suggestions, searchOpen, onSearchOpen }) {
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
    <button className="upload-button" onClick={onUpload} disabled={uploading}><Icon name="plus" size={18} /><span>{uploading ? 'Uploading…' : 'Upload photos'}</span></button>
  </section>;
}
