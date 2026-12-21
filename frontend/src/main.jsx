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
import WelcomeSplash from './components/WelcomeSplash';
import GateModal from './components/GateModal';
import CleanupPage from './components/cleanup/CleanupPage';
import { supabase } from './lib/supabase';
import './sunset.css';

const GUEST_CHOICE_KEY = 'photomind-continue-as-guest';
const SPLASH_SEEN_KEY = 'photomind-splash-seen';
const GUEST_BANNER_DISMISSED_KEY = 'photomind-guest-banner-dismissed';

function photoFromApi(photo) {
  const title = photo.description || photo.filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  let favorites = [];
  try { favorites = JSON.parse(localStorage.getItem('photomind-favorites') || '[]'); } catch { /* Favorite icons still work for this visit. */ }
  return { ...photo, favorite: Boolean(photo.favorite || favorites.includes(photo.id)), title, category: photo.category || 'Uncategorized' };
}

function App() {
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [guestChoice, setGuestChoice] = useState(() => {
    try { return sessionStorage.getItem(GUEST_CHOICE_KEY) === 'true'; } catch { return false; }
  });
  const [splashSeen, setSplashSeen] = useState(() => {
    try { return sessionStorage.getItem(SPLASH_SEEN_KEY) === 'true'; } catch { return false; }
  });
  const [splashVisible, setSplashVisible] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [gateOpen, setGateOpen] = useState(false);
  const [guestBannerDismissed, setGuestBannerDismissed] = useState(() => {
    try { return sessionStorage.getItem(GUEST_BANNER_DISMISSED_KEY) === 'true'; } catch { return false; }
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
  const [cleanupCount, setCleanupCount] = useState(0);
  const [message, setMessage] = useState('');
  const fileInput = useRef(null);
  const isFallback = apiPhotos.length === 0;
  const isDuelPage = activeCategory === 'Daily Duel' && Boolean(session);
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
    if (!authReady || session || guestChoice || splashSeen) return;
    try { sessionStorage.setItem(SPLASH_SEEN_KEY, 'true'); } catch { /* The splash still works without session storage. */ }
    setSplashSeen(true);
    setSplashVisible(true);
  }, [authReady, session, guestChoice, splashSeen]);

  useEffect(() => {
    function requireLogin() { setGateOpen(true); }
    window.addEventListener('photomind:login-required', requireLogin);
    return () => window.removeEventListener('photomind:login-required', requireLogin);
  }, []);

  useEffect(() => {
    if (!session && activeCategory === 'Daily Duel') setActiveCategory('All photos');
  }, [session, activeCategory]);

  useEffect(() => {
    if (!authReady) return;
    if (!session && !guestChoice) {
      setApiPhotos([]);
      return;
    }
    let active = true;
    apiFetch('/api/photos')
      .then((response) => {
        if (!response.ok) throw new Error('Could not load your photos.');
        return response.json();
      })
      .then((photosForUser) => { if (active) setApiPhotos(photosForUser); })
      .catch(() => setMessage('Could not reach the PhotoMind API. Start the backend to upload and view your own photos.'));
    return () => { active = false; };
  }, [authReady, session?.user?.id, guestChoice]);

  useEffect(() => {
    if (!session) { setCleanupCount(0); return undefined; }
    let active = true;
    apiFetch('/api/cleanup/suggestions')
      .then((response) => response.ok ? response.json() : null)
      .then((result) => { if (active && result) setCleanupCount(result.summary?.reviewable_count || 0); })
      .catch(() => {});
    return () => { active = false; };
  }, [session?.user?.id]);

  useEffect(() => {
    if (!authReady) return;
    if (!session) {
      setDuelSummary(null);
      return;
    }
    let active = true;
    apiFetch('/api/duel/today')
      .then((response) => response.ok ? response.json() : null)
      .then((summary) => summary && active && setDuelSummary(summary))
      .catch(() => {});
    return () => { active = false; };
  }, [authReady, session?.user?.id]);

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
    if (!session) {
      setSuggestions({ tags: ['Golden hour', 'Ocean', 'Architecture', 'Flowers', 'Sunday'], categories: categoryNames });
      return;
    }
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
    if (!session) {
      setSearchResult(null);
      setActiveCategory('All photos');
      return;
    }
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
    if ((category === 'Daily Duel' || category === 'Cleanup') && !session) {
      setGateOpen(true);
      return;
    }
    setActiveCategory(category);
    setMenuOpen(false);
  }

  async function toggleFavorite(photo) {
    try {
      const response = await apiFetch(`/api/photos/${photo.id}/favorite`, { method: 'POST' });
      if (response.status === 401) { setGateOpen(true); return; }
      if (!response.ok) throw new Error('Could not update this favorite.');
      const result = await response.json();
      const favorites = new Set(JSON.parse(localStorage.getItem('photomind-favorites') || '[]'));
      if (result.favorite) favorites.add(photo.id); else favorites.delete(photo.id);
      localStorage.setItem('photomind-favorites', JSON.stringify([...favorites]));
      setApiPhotos((current) => current.map((item) => item.id === photo.id ? { ...item, favorite: result.favorite } : item));
    } catch { setMessage('Could not update this favorite. Please try again.'); }
  }

  function startAccountFlow() {
    try { sessionStorage.removeItem(GUEST_CHOICE_KEY); } catch { /* Account access still works without storage. */ }
    setGuestChoice(false);
    setSplashSeen(true);
    setSplashVisible(false);
    setAuthMode('signup');
    setGateOpen(false);
  }

  function dismissGuestBanner() {
    try { sessionStorage.setItem(GUEST_BANNER_DISMISSED_KEY, 'true'); } catch { /* Dismissal is optional. */ }
    setGuestBannerDismissed(true);
  }

  if (!authReady) return <main className="auth-screen"><div className="auth-loading">Opening your library...</div></main>;
  if (!session && !guestChoice) {
    if (splashVisible) return <WelcomeSplash onNext={() => setSplashVisible(false)} />;
    return <AuthScreen initialMode={authMode} onGuest={() => {
      try { sessionStorage.setItem(GUEST_CHOICE_KEY, 'true'); } catch { /* Guest mode still works without storage. */ }
      setGuestChoice(true);
    }} />;
  }

  return <div className="app-shell">
    <Sidebar categories={categories} activeCategory={activeCategory} onSelect={selectCategory} menuOpen={menuOpen} onClose={() => setMenuOpen(false)} name={profile.name} email={email} guest={!session} onLocked={() => setGateOpen(true)} onEditName={profile.editName} onResetName={profile.resetName} onLogout={() => supabase.auth.signOut()} onGuestSignUp={startAccountFlow} streak={duelSummary?.streak?.current || 0} cleanupCount={cleanupCount} />
    <main className="main-content" id="home">
      <header className="mobile-header">
        <button className="mobile-brand" onClick={() => setMenuOpen(true)}><span className="brand-mark"><span /></span><span>photo<span className="brand-light">mind</span></span></button>
        <button className="mobile-menu-button" aria-label="Open categories" onClick={() => setMenuOpen(true)}><span /><span /><span /></button>
      </header>
      {!session && !guestBannerDismissed && <aside className="guest-banner"><span>You're browsing as a guest. Sign up to upload photos and play Daily Duel.</span><button onClick={startAccountFlow}>Sign up</button><button className="guest-banner-close" aria-label="Dismiss guest notice" onClick={dismissGuestBanner}>×</button></aside>}
      <div className="content-wrap">
        <section className="welcome-row">
          <div><div className="eyebrow"><span className="eyebrow-dot" /> YOUR PERSONAL PHOTO LIBRARY</div>
            <h1>{profile.isReturning ? 'Welcome back' : 'Welcome'}, {profile.name}</h1>
            <div className="dashboard-meta-row"><div className={`photo-total profile-photo-total ${countPulse ? 'memory-count-pulse' : ''}`}><strong>{photos.length}</strong><span>photos in your library</span></div><FlameStreak count={duelSummary?.streak?.current || 0} /></div>
            <p className="welcome-subtitle">A little space for all the things you want to remember.</p>
          </div>
        </section>
        {activeCategory === 'Cleanup' && session ? <CleanupPage onReviewCount={setCleanupCount} /> : isDuelPage ? <DailyDuel libraryPhotos={apiPhotos} displayName={profile.name} onSummary={setDuelSummary} /> : <>
          <PhotoToolbar query={query} onQueryChange={(value) => value ? setQuery(value) : clearSearch()} onSearch={runSearch} onUpload={() => fileInput.current?.click()} onCamera={() => setCameraOpen(true)} uploading={uploading} suggestions={suggestions} searchOpen={searchOpen} onSearchOpen={() => { setSearchOpen(true); loadSuggestions(); }} guest={!session} onLocked={() => setGateOpen(true)} />
          <input ref={fileInput} className="hidden-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple aria-label="Choose photos to upload" onChange={uploadPhotos} />
          {message && <div className={`status-message ${message.startsWith('Could not') || message.includes('failed') ? 'status-error' : ''}`} role="status">{message}<button onClick={() => setMessage('')} aria-label="Dismiss message"><Icon name="close" size={15} /></button></div>}
          {searchResult?.understood && <div className="understood-row"><span>Searching for</span><div className="chip-list">
            {searchResult.understood.keywords.map((item) => <button key={`k-${item}`} className="search-chip removable-chip" onClick={() => removeSearchChip('keywords', item)}>{item}<Icon name="close" size={13} /></button>)}
            {searchResult.understood.tags.map((item) => <button key={`t-${item}`} className="search-chip removable-chip" onClick={() => removeSearchChip('tags', item)}>{item}<Icon name="close" size={13} /></button>)}
            {searchResult.understood.category && <button className="search-chip removable-chip" onClick={() => removeSearchChip('category', searchResult.understood.category)}>{searchResult.understood.category}<Icon name="close" size={13} /></button>}
          </div></div>}
          {searching && <div className="searching-state">Understanding your search...</div>}
          <PhotoGallery photos={photos} activeCategory={activeCategory} query={searchResult ? '' : query} isFallback={!searchResult && isFallback} alternatives={searchResult?.alternatives || []} onAlternative={runSearch} searchActive={Boolean(searchResult)} highlightNewest={highlightNewest} signedIn={Boolean(session)} onFavorite={toggleFavorite} />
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
    {gateOpen && <GateModal onClose={() => setGateOpen(false)} onSignUp={startAccountFlow} />}
  </div>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
