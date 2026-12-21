import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import Icon from './components/Icon';
import Sidebar from './components/Sidebar';
import PhotoToolbar from './components/PhotoToolbar';
import PhotoGallery from './components/PhotoGallery';
import CameraCapture from './components/CameraCapture';
import MemoryCollected from './components/MemoryCollected';
import WelcomeModal from './components/WelcomeModal';
import { categoryNames, samplePhotos } from './data/samplePhotos';
import { apiFetch } from './api';
import useProfile from './hooks/useProfile';
import DailyDuel from './components/duel/DailyDuel';
import FlameStreak from './components/duel/FlameStreak';
import AuthScreen from './components/AuthScreen';
import { supabase } from './lib/supabase';
import './sunset.css';

const GUEST_CHOICE_KEY = 'photomind-continue-as-guest';

function photoFromApi(photo) {
  const title = photo.description || photo.filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  return { ...photo, title, category: photo.category || 'Uncategorized' };
}

function App() {
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [guestChoice, setGuestChoice] = useState(() => {
    try { return localStorage.getItem(GUEST_CHOICE_KEY) === 'true'; } catch { return false; }
  });
  const email = session?.user?.email || '';
  const profile = useProfile(email);
  const [apiPhotos, setApiPhotos] = useState([]);
  const [duelSummary, setDuelSummary] = useState(null);
  const [activeCategory, setActiveCategory] = useState('All photos');
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [memoryPhoto, setMemoryPhoto] = useState('');
  const [countPulse, setCountPulse] = useState(false);
  const [highlightNewest, setHighlightNewest] = useState(false);
  const [message, setMessage] = useState('');
  const fileInput = useRef(null);
  const isFallback = apiPhotos.length === 0;
  const isDuelPage = activeCategory === 'Daily Duel';
  const photos = searchResult ? searchResult.photos.map(photoFromApi) : (isFallback ? samplePhotos : apiPhotos.map(photoFromApi));

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady || (!session && !guestChoice)) return;
    apiFetch('/api/photos')
      .then((response) => {
        if (!response.ok) throw new Error('Could not load your photos.');
        return response.json();
      })
      .then(setApiPhotos)
      .catch(() => setMessage('Could not reach the PhotoMind API. Start the backend to upload and view your own photos.'));
  }, [authReady, session?.user?.id, guestChoice]);

  useEffect(() => {
    if (!authReady || (!session && !guestChoice)) return;
    apiFetch('/api/duel/today')
      .then((response) => response.ok ? response.json() : null)
      .then((summary) => summary && setDuelSummary(summary))
      .catch(() => {});
  }, [authReady, session?.user?.id, guestChoice]);

  const categories = useMemo(() => [
    { name: 'All photos', count: String(photos.length) },
    ...categoryNames.map((name) => ({ name, count: String(photos.filter((photo) => (photo.category || 'Uncategorized') === name).length) })),
  ], [photos]);

  async function refreshPhotos() {
    const response = await apiFetch('/api/photos');
    if (!response.ok) throw new Error('Could not refresh the photo gallery.');
    setApiPhotos(await response.json());
  }

  async function loadSuggestions() {
    if (suggestions) return;
    try {
      const response = await apiFetch('/api/search/suggestions');
      if (response.ok) setSuggestions(await response.json());
      else setSuggestions({ tags: [], categories: [] });
    } catch {
      setSuggestions({ tags: [], categories: [] });
    }
  }

  async function runSearch(value = query) {
    const searchText = value.trim();
    if (!searchText) {
      setSearchResult(null);
      setQuery('');
      setSearchOpen(false);
      return;
    }
    setQuery(searchText);
    setSearchOpen(false);
    setSearching(true);
    try {
      const response = await apiFetch('/api/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: searchText }),
      });
      if (!response.ok) throw new Error('Search failed. Please try again.');
      setSearchResult(await response.json());
      setActiveCategory('All photos');
    } catch (error) {
      setMessage(error.message || 'Could not search photos.');
    } finally {
      setSearching(false);
    }
  }

  function clearSearch() {
    setQuery('');
    setSearchResult(null);
    setSearchOpen(false);
  }

  function removeSearchChip(kind, value) {
    if (!searchResult?.understood) return;
    const understood = searchResult.understood;
    const remaining = {
      keywords: understood.keywords.filter((item) => kind !== 'keywords' || item !== value),
      tags: understood.tags.filter((item) => kind !== 'tags' || item !== value),
      category: kind === 'category' ? null : understood.category,
    };
    const nextQuery = [...remaining.keywords, ...remaining.tags, remaining.category].filter(Boolean).join(' ');
    if (nextQuery) runSearch(nextQuery);
    else clearSearch();
  }

  async function uploadPhotos(eventOrFiles) {
    const files = Array.isArray(eventOrFiles) ? eventOrFiles : Array.from(eventOrFiles.target.files || []);
    if (!Array.isArray(eventOrFiles)) eventOrFiles.target.value = '';
    if (!files.length) return;

    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    setUploading(true);
    setMessage('');
    try {
      const response = await apiFetch('/api/photos', { method: 'POST', body: formData });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || 'Upload failed. Please try again.');
      }
      await refreshPhotos();
      setActiveCategory('All photos');
      setMessage(`${files.length} photo${files.length === 1 ? '' : 's'} added to your library.`);
      return true;
    } catch (error) {
      setMessage(error.message || 'Could not upload photos. Make sure the API is running.');
      return false;
    } finally {
      setUploading(false);
    }
  }

  function selectCategory(category) {
    setActiveCategory(category);
    setMenuOpen(false);
  }

  if (!authReady) return <main className="auth-screen"><div className="auth-loading">Opening your library…</div></main>;
  if (!session && !guestChoice) {
    return <AuthScreen onGuest={() => {
      try { localStorage.setItem(GUEST_CHOICE_KEY, 'true'); } catch { /* Guest mode still works without storage. */ }
      setGuestChoice(true);
    }} />;
  }

  return <div className="app-shell">
    <Sidebar categories={categories} activeCategory={activeCategory} onSelect={selectCategory} menuOpen={menuOpen} onClose={() => setMenuOpen(false)} name={profile.name} email={email} onEditName={profile.editName} onResetName={profile.resetName} onLogout={() => supabase.auth.signOut()} streak={duelSummary?.streak?.current || 0} />
    <main className="main-content" id="home">
      <header className="mobile-header">
        <button className="mobile-brand" onClick={() => setMenuOpen(true)}><span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span></button>
        <button className="mobile-menu-button" aria-label="Open categories" onClick={() => setMenuOpen(true)}><span /><span /><span /></button>
      </header>
      <div className="content-wrap">
        <section className="welcome-row">
          <div><div className="eyebrow"><span className="eyebrow-dot" /> YOUR PERSONAL PHOTO LIBRARY</div>
            <h1>{profile.isReturning ? 'Welcome back' : 'Welcome'}, {profile.name}</h1>
            <div className="dashboard-meta-row"><div className={`photo-total profile-photo-total ${countPulse ? 'memory-count-pulse' : ''}`}><strong>{photos.length}</strong><span>photos in your library</span></div><FlameStreak count={duelSummary?.streak?.current || 0} /></div>
            <p className="welcome-subtitle">A little space for all the things you want to remember.</p>
          </div>
        </section>
        {isDuelPage ? <DailyDuel libraryPhotos={apiPhotos} displayName={profile.name} onSummary={setDuelSummary} /> : <>
          <PhotoToolbar query={query} onQueryChange={(value) => value ? setQuery(value) : clearSearch()} onSearch={runSearch} onUpload={() => fileInput.current?.click()} onCamera={() => setCameraOpen(true)} uploading={uploading} suggestions={suggestions} searchOpen={searchOpen} onSearchOpen={() => { setSearchOpen(true); loadSuggestions(); }} />
          <input ref={fileInput} className="hidden-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple aria-label="Choose photos to upload" onChange={uploadPhotos} />
          {message && <div className={`status-message ${message.startsWith('Could not') || message.includes('failed') ? 'status-error' : ''}`} role="status">{message}<button onClick={() => setMessage('')} aria-label="Dismiss message"><Icon name="close" size={15} /></button></div>}
          {searchResult?.understood && <div className="understood-row"><span>Searching for</span><div className="chip-list">
            {searchResult.understood.keywords.map((item) => <button key={`k-${item}`} className="search-chip removable-chip" onClick={() => removeSearchChip('keywords', item)}>{item}<Icon name="close" size={13} /></button>)}
            {searchResult.understood.tags.map((item) => <button key={`t-${item}`} className="search-chip removable-chip" onClick={() => removeSearchChip('tags', item)}>{item}<Icon name="close" size={13} /></button>)}
            {searchResult.understood.category && <button className="search-chip removable-chip" onClick={() => removeSearchChip('category', searchResult.understood.category)}>{searchResult.understood.category}<Icon name="close" size={13} /></button>}
          </div></div>}
          {searching && <div className="searching-state">Understanding your search...</div>}
          <PhotoGallery photos={photos} activeCategory={activeCategory} query={searchResult ? '' : query} isFallback={!searchResult && isFallback} alternatives={searchResult?.alternatives || []} onAlternative={runSearch} searchActive={Boolean(searchResult)} highlightNewest={highlightNewest} />
        </>}
      </div>
    </main>
    {cameraOpen && <CameraCapture onClose={() => setCameraOpen(false)} onSave={async (file) => {
      const saved = await uploadPhotos([file]);
      if (saved) {
        clearSearch();
        setCountPulse(true);
        setHighlightNewest(true);
        window.setTimeout(() => setCountPulse(false), 750);
        window.setTimeout(() => setHighlightNewest(false), 2100);
      }
      return saved;
    }} onCollected={setMemoryPhoto} />}
    {memoryPhoto && <MemoryCollected image={memoryPhoto} name={profile.name} onDone={() => setMemoryPhoto('')} />}
    {profile.modalOpen && <WelcomeModal mode={profile.modalMode} initialName={profile.modalMode === 'edit' ? profile.name : ''} onSave={profile.saveName} onSkip={profile.skipWelcome} onClose={profile.closeEdit} />}
  </div>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
