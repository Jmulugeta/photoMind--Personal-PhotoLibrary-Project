import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../../api';
import './CleanupPage.css';

const DEFAULTS = { large_mb: 3, old_days: 30, dup_distance: 5, blur: 60 };
const REASONS = { duplicate: 'Duplicate', burst: 'Similar shot', blurry: 'Blurry', dark: 'Too dark or bright', screenshot: 'Screenshot', large: 'Large file', old: 'Older photo' };
const CONFIDENCE = { high: 'High confidence: this pattern is usually reliable.', medium: 'Medium confidence: review the photo before removing it.', low: 'Low confidence: this is a gentle suggestion based on a threshold.' };

function bytes(value = 0) {
  if (value < 1024 * 1024) return `${Math.max(0, value / 1024).toFixed(0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function readSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('photomind-cleanup-settings') || '{}') }; }
  catch { return DEFAULTS; }
}

function ImageThumb({ image, alt, className = '' }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (image?.startsWith('/')) apiFetch(image).then((response) => response.ok ? response.blob() : Promise.reject()).then((blob) => {
      objectUrl = URL.createObjectURL(blob);
      if (active) setSrc(objectUrl); else URL.revokeObjectURL(objectUrl);
    }).catch(() => {});
    else setSrc(image || '');
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [image]);
  return src ? <img className={className} src={src} alt={alt || ''} loading="lazy" /> : <span className={`cleanup-image-placeholder ${className}`} />;
}

function flattenSections(sections = []) {
  return sections.flatMap((section) => (section.groups || []).flatMap((group) => group.items.map((item) => ({ ...item, filename: item.filename || decodeURIComponent((item.image || '').split('/').pop() || ''), groupId: group.id, sectionKey: section.key })))
    .concat((section.items || []).map((item) => ({ ...item, filename: item.filename || decodeURIComponent((item.image || '').split('/').pop() || ''), sectionKey: section.key }))));
}

export default function CleanupPage({ onReviewCount }) {
  const [settings, setSettings] = useState(readSettings);
  const [data, setData] = useState(null);
  const [trash, setTrash] = useState([]);
  const [history, setHistory] = useState([]);
  const [tab, setTab] = useState('review');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelScan, setCancelScan] = useState(false);
  const [toast, setToast] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quick, setQuick] = useState(false);
  const [quickIndex, setQuickIndex] = useState(0);
  const [quickDone, setQuickDone] = useState({ freed: 0, kept: 0, favorited: 0 });
  const [quickUndo, setQuickUndo] = useState([]);
  const [quickKeeps, setQuickKeeps] = useState([]);
  const quickKeepsSaved = useRef(false);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const pointer = useRef(null);
  const focusBeforeLightbox = useRef(null);
  const preselectedDuplicates = useRef(false);

  const loadSuggestions = useCallback(async (nextSettings = settings, shouldLoad = true) => {
    if (shouldLoad) setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams(Object.entries(nextSettings).map(([key, value]) => [key, String(value)]));
      const response = await apiFetch(`/api/cleanup/suggestions?${params}`);
      if (!response.ok) {
        if (response.status === 401) window.dispatchEvent(new CustomEvent('photomind:login-required'));
        const result = await response.json().catch(() => ({}));
        throw new Error(result.detail || 'Could not scan your photos. Please try again.');
      }
      const result = await response.json();
      setData(result);
      onReviewCount?.(result.summary?.reviewable_count || 0);
      return result;
    } catch (loadError) {
      setError(loadError.message || 'Could not scan your photos.');
      return null;
    } finally { if (shouldLoad) setLoading(false); }
  }, [settings, onReviewCount]);

  const loadTrashAndHistory = useCallback(async () => {
    try {
      const [trashResponse, historyResponse] = await Promise.all([apiFetch('/api/cleanup/trash'), apiFetch('/api/cleanup/history')]);
      if (trashResponse.status === 401 || historyResponse.status === 401) window.dispatchEvent(new CustomEvent('photomind:login-required'));
      if (trashResponse.ok) setTrash((await trashResponse.json()).items || []);
      if (historyResponse.ok) setHistory((await historyResponse.json()).history || []);
    } catch { setError('Could not load your trash or history.'); }
  }, []);

  useEffect(() => { loadSuggestions(); loadTrashAndHistory(); }, []);
  useEffect(() => {
    if (cancelScan || !data?.summary?.pending_analysis) return undefined;
    const timer = window.setTimeout(() => loadSuggestions(settings, false), 1200);
    return () => window.clearTimeout(timer);
  }, [data?.summary?.pending_analysis, cancelScan, settings, loadSuggestions]);
  useEffect(() => {
    if (preselectedDuplicates.current || !data) return;
    preselectedDuplicates.current = true;
    const ids = flattenSections(data.sections).filter((item) => item.sectionKey === 'duplicate' && !item.is_best).map((item) => item.id);
    if (ids.length) setSelected(new Set(ids));
  }, [data]);
  useEffect(() => { if (!toast) return undefined; const timer = window.setTimeout(() => setToast(null), 8000); return () => window.clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (!quick || currentQuick || !quickKeeps.length || quickKeepsSaved.current) return;
    quickKeepsSaved.current = true;
    sendIds('/api/cleanup/dismiss', quickKeeps).then(() => loadSuggestions(settings));
  }, [quick, currentQuick, quickKeeps, settings]);

  const allItems = useMemo(() => flattenSections(data?.sections), [data]);
  const reviewItems = useMemo(() => allItems.filter((item) => !item.is_best), [allItems]);
  const selectedItems = allItems.filter((item) => selected.has(item.id));
  const selectedBytes = selectedItems.reduce((sum, item) => sum + (item.size_bytes || 0), 0);

  function saveSettings(next) {
    setSettings(next);
    try { localStorage.setItem('photomind-cleanup-settings', JSON.stringify(next)); } catch { /* Settings still work for this visit. */ }
    setCancelScan(false);
    loadSuggestions(next);
  }

  function toggleItem(item, event) {
    if (item.is_best) return;
    setSelected((current) => {
      const next = new Set(current);
      if (event?.shiftKey && pointer.current?.lastId) {
        const ids = allItems.filter((photo) => photo.sectionKey === item.sectionKey && !photo.is_best).map((photo) => photo.id);
        const a = ids.indexOf(pointer.current.lastId); const b = ids.indexOf(item.id);
        if (a >= 0 && b >= 0) ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((id) => next.add(id));
      } else if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
      pointer.current = { ...(pointer.current || {}), lastId: item.id };
      return next;
    });
  }

  function selectSection(section) {
    const ids = [...(section.items || []), ...(section.groups || []).flatMap((group) => group.items)].filter((item) => !item.is_best).map((item) => item.id);
    setSelected((current) => { const next = new Set(current); const all = ids.every((id) => next.has(id)); ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; });
  }

  async function sendIds(route, ids) {
    if (!ids.length) return null;
    try {
      let combined = {};
      for (let index = 0; index < ids.length; index += 50) {
        const response = await apiFetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photo_ids: ids.slice(index, index + 50) }) });
        const result = await response.json().catch(() => ({}));
        if (response.status === 401) window.dispatchEvent(new CustomEvent('photomind:login-required'));
        if (!response.ok) throw new Error(result.detail || 'That change could not be saved.');
        combined = { ...combined, ...result };
      }
      return combined;
    } catch (actionError) { setError(actionError.message || 'That change could not be saved.'); return null; }
  }

  async function moveToTrash(ids = [...selected]) {
    const result = await sendIds('/api/cleanup/trash', ids);
    if (!result) return;
    setSelected(new Set());
    setToast({ ids, text: `${result.trashed || ids.length} photo${ids.length === 1 ? '' : 's'} moved to trash` });
    await Promise.all([loadSuggestions(settings), loadTrashAndHistory()]);
  }

  async function dismiss(ids = [...selected]) {
    const result = await sendIds('/api/cleanup/dismiss', ids);
    if (!result) return;
    setSelected(new Set());
    await loadSuggestions(settings);
  }

  async function restore(ids) {
    const result = await sendIds('/api/cleanup/restore', ids);
    if (result) { setToast(null); await Promise.all([loadTrashAndHistory(), loadSuggestions(settings)]); }
  }

  async function forever(ids) {
    if (!window.confirm(`Delete ${ids.length} photo${ids.length === 1 ? '' : 's'} forever? This cannot be undone.`)) return;
    try {
      const response = await apiFetch('/api/cleanup/empty-trash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photo_ids: ids }) });
      if (response.status === 401) window.dispatchEvent(new CustomEvent('photomind:login-required'));
      if (!response.ok) throw new Error('Could not delete these photos forever.');
      await Promise.all([loadTrashAndHistory(), loadSuggestions(settings)]);
    } catch (actionError) { setError(actionError.message); }
  }

  async function emptyTrash() {
    if (!trash.length || !window.confirm(`Empty trash and permanently delete ${trash.length} photo${trash.length === 1 ? '' : 's'}?`)) return;
    try {
      const response = await apiFetch('/api/cleanup/empty-trash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
      if (response.status === 401) window.dispatchEvent(new CustomEvent('photomind:login-required'));
      if (!response.ok) throw new Error('Could not empty the trash.');
      await Promise.all([loadTrashAndHistory(), loadSuggestions(settings)]);
    } catch (actionError) { setError(actionError.message); }
  }

  function openLightbox(items, index) {
    focusBeforeLightbox.current = document.activeElement;
    setLightbox({ items, index });
  }

  useEffect(() => {
    if (!lightbox) return undefined;
    function keys(event) {
      if (event.key === 'Escape') setLightbox(null);
      else if (event.key === 'ArrowRight') setLightbox((value) => ({ ...value, index: (value.index + 1) % value.items.length }));
      else if (event.key === 'ArrowLeft') setLightbox((value) => ({ ...value, index: (value.index + value.items.length - 1) % value.items.length }));
      else if (event.key === 'Tab') {
        const controls = [...document.querySelectorAll('.cleanup-lightbox button')];
        if (!controls.length) return;
        const first = controls[0]; const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    window.addEventListener('keydown', keys);
    document.querySelector('.cleanup-lightbox-close')?.focus();
    return () => { window.removeEventListener('keydown', keys); focusBeforeLightbox.current?.focus?.(); };
  }, [lightbox]);

  async function favorite(photo, shouldRefresh = true) {
    try {
      const response = await apiFetch(`/api/photos/${photo.id}/favorite`, { method: 'POST' });
      if (response.status === 401) window.dispatchEvent(new CustomEvent('photomind:login-required'));
      if (!response.ok) throw new Error('Favorite could not be updated.');
      const result = await response.json();
      try {
        const favorites = new Set(JSON.parse(localStorage.getItem('photomind-favorites') || '[]'));
        if (result.favorite) favorites.add(photo.id); else favorites.delete(photo.id);
        localStorage.setItem('photomind-favorites', JSON.stringify([...favorites]));
      } catch { /* The favorite still saves on the server. */ }
      if (shouldRefresh) await loadSuggestions(settings);
      return true;
    } catch (favoriteError) { setError(favoriteError.message); }
  }

  async function quickAction(kind) {
    const item = reviewItems[quickIndex];
    if (!item) return;
    if (kind === 'trash') {
      const result = await sendIds('/api/cleanup/trash', [item.id]);
      if (!result) return;
      setQuickUndo((stack) => [...stack, { kind, item }]);
      setQuickDone((value) => ({ ...value, freed: value.freed + (item.size_bytes || 0) }));
    } else if (kind === 'keep') {
      setQuickUndo((stack) => [...stack, { kind, item }]);
      setQuickKeeps((ids) => [...ids, item.id]);
      setQuickDone((value) => ({ ...value, kept: value.kept + 1 }));
    } else {
      if (!await favorite(item, false)) return;
      setQuickUndo((stack) => [...stack, { kind, item }]);
      setQuickDone((value) => ({ ...value, favorited: value.favorited + 1 }));
    }
    setQuickIndex((value) => value + 1);
  }

  async function undoQuick() {
    const previous = quickUndo[quickUndo.length - 1];
    if (!previous) return;
    if (previous.kind === 'trash') await sendIds('/api/cleanup/restore', [previous.item.id]);
    if (previous.kind === 'favorite') await favorite(previous.item, false);
    if (previous.kind === 'keep') setQuickKeeps((ids) => ids.filter((id) => id !== previous.item.id));
    setQuickUndo((stack) => stack.slice(0, -1));
    setQuickIndex((value) => Math.max(0, value - 1));
    setQuickDone((value) => ({ ...value,
      freed: previous.kind === 'trash' ? Math.max(0, value.freed - (previous.item.size_bytes || 0)) : value.freed,
      kept: previous.kind === 'keep' ? Math.max(0, value.kept - 1) : value.kept,
      favorited: previous.kind === 'favorite' ? Math.max(0, value.favorited - 1) : value.favorited,
    }));
  }

  useEffect(() => {
    if (!quick) return undefined;
    function keys(event) {
      if (event.key === 'ArrowLeft') quickAction('trash');
      if (event.key === 'ArrowRight') quickAction('keep');
      if (event.key === 'ArrowUp') quickAction('favorite');
      if (event.key.toLowerCase() === 'z' && quickIndex > 0) undoQuick();
      if (event.key === 'Escape') setQuick(false);
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [quick, quickIndex, reviewItems, quickUndo]);

  const summary = data?.summary;
  const currentQuick = reviewItems[quickIndex];
  const dragKind = drag.x < -25 ? 'trash' : drag.x > 25 ? 'keep' : drag.y < -25 ? 'favorite' : '';

  return <section className="cleanup-page">
    <header className="cleanup-page-heading"><div><span className="cleanup-eyebrow">A LITTLE ROOM TO BREATHE</span><h2>Cleanup</h2><p>Find photos you might want to review, then decide what stays.</p></div><div className="cleanup-head-actions"><button className="cleanup-secondary" onClick={() => { setQuick(true); setQuickIndex(0); setQuickDone({ freed: 0, kept: 0, favorited: 0 }); setQuickUndo([]); setQuickKeeps([]); quickKeepsSaved.current = false; }}>Quick review</button><div className="cleanup-settings-wrap"><button className="cleanup-secondary" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((open) => !open)}>Settings</button>{settingsOpen && <Settings settings={settings} onSave={saveSettings} />}</div></div></header>
    <nav className="cleanup-tabs" aria-label="Cleanup views"><button className={tab === 'review' ? 'active' : ''} onClick={() => setTab('review')}>Review</button><button className={tab === 'trash' ? 'active' : ''} onClick={() => { setTab('trash'); loadTrashAndHistory(); }}>Trash <span>{trash.length}</span></button><button className={tab === 'history' ? 'active' : ''} onClick={() => { setTab('history'); loadTrashAndHistory(); }}>History</button></nav>
    {error && <div className="cleanup-error" role="alert">{error}<button onClick={() => { loadSuggestions(); loadTrashAndHistory(); }}>Retry</button></div>}
    {tab === 'review' ? loading && !data ? <Loading /> : !summary || summary.total_photos === 0 ? <div className="cleanup-empty"><span>✓</span><h3>Your library is tidy</h3><p>There are no photos to review right now.</p></div> : <>
      <div className="cleanup-summary-grid">{[['To review', summary.reviewable_count], ['Can free', bytes(summary.reclaimable_bytes)], ['In trash', `${summary.trash_count} · ${bytes(summary.trash_bytes)}`], ['Freed so far', bytes(summary.freed_total_bytes)]].map(([label, value]) => <div className="cleanup-summary-card" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      {summary.pending_analysis > 0 && !cancelScan && <div className="cleanup-scan" role="status" aria-live="polite"><div><span>Scanning your library: {summary.total_photos - summary.pending_analysis} of {summary.total_photos}</span><button onClick={() => setCancelScan(true)}>Cancel</button></div><progress max={summary.total_photos || 1} value={summary.total_photos - summary.pending_analysis} /></div>}
      {summary.pending_analysis > 0 && cancelScan && <p className="cleanup-scan-paused">Scan paused. <button onClick={() => setCancelScan(false)}>Continue scan</button></p>}
      <div className="cleanup-filter-row" aria-label="Filter review sections"><button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All {summary.reviewable_count}</button>{(data.sections || []).map((section) => <button key={section.key} className={filter === section.key ? 'active' : ''} onClick={() => setFilter(filter === section.key ? 'all' : section.key)}>{section.title} <b>{section.count}</b></button>)}</div>
      {(data.sections || []).filter((section) => filter === 'all' || filter === section.key).length ? <div className="cleanup-sections">{(data.sections || []).filter((section) => filter === 'all' || filter === section.key).map((section) => <Section key={section.key} section={section} selected={selected} onSelect={toggleItem} onSelectAll={() => selectSection(section)} onOpen={openLightbox} />)}</div> : <div className="cleanup-empty"><span>✓</span><h3>Your library is tidy</h3><p>Nothing matches this review filter.</p></div>}
    </> : tab === 'trash' ? <TrashView items={trash} onRestore={restore} onDelete={forever} onEmpty={emptyTrash} /> : <HistoryView items={history} />}
    {selected.size > 0 && tab === 'review' && <div className="cleanup-action-bar" aria-live="polite"><span>{selected.size} selected</span><button className="cleanup-danger-button" onClick={() => moveToTrash()}>Move {selected.size} to trash <small>(free {bytes(selectedBytes)})</small></button><button className="cleanup-secondary" onClick={() => dismiss()}>Keep {selected.size}</button></div>}
    {toast && <div className="cleanup-toast" role="status">{toast.text}<button onClick={() => restore(toast.ids)}>Undo</button></div>}
    {lightbox && <div className="cleanup-lightbox" role="dialog" aria-modal="true" aria-label="Compare suggested photos" onMouseDown={(event) => event.target === event.currentTarget && setLightbox(null)}><button className="cleanup-lightbox-close" aria-label="Close comparison" onClick={() => setLightbox(null)}>×</button><button className="cleanup-lightbox-arrow left" aria-label="Previous photo" onClick={() => setLightbox((value) => ({ ...value, index: (value.index + value.items.length - 1) % value.items.length }))}>‹</button><div className="cleanup-lightbox-grid">{lightbox.items.map((item, index) => <article className={index === lightbox.index ? 'current' : ''} key={item.id} onClick={() => setLightbox((value) => ({ ...value, index }))}><ImageThumb image={item.image} alt={item.filename} /><strong>{item.is_best ? '♛ Best photo' : item.filename || 'Suggested photo'}</strong><span>{item.width || '—'} × {item.height || '—'} · {bytes(item.size_bytes)}</span><span>Sharpness {item.sharpness ?? '—'} (higher is sharper)</span><span>Brightness {item.brightness ?? '—'} (0–255)</span><span>{item.uploaded_at ? new Date(item.uploaded_at).toLocaleDateString() : 'Date unknown'}</span></article>)}</div><button className="cleanup-lightbox-arrow right" aria-label="Next photo" onClick={() => setLightbox((value) => ({ ...value, index: (value.index + 1) % value.items.length }))}>›</button></div>}
    {quick && <div className="cleanup-quick-overlay"><button className="cleanup-quick-close" onClick={() => setQuick(false)}>Close ×</button>{currentQuick ? <><div className="cleanup-quick-progress">{quickIndex + 1} of {reviewItems.length}</div><div className={`cleanup-quick-card ${dragKind ? `hint-${dragKind}` : ''}`} style={{ transform: `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x / 22}deg)` }} onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); pointer.current = { x: event.clientX, y: event.clientY }; }} onPointerMove={(event) => { if (pointer.current?.x != null) setDrag({ x: event.clientX - pointer.current.x, y: event.clientY - pointer.current.y }); }} onPointerUp={() => { const { x, y } = drag; setDrag({ x: 0, y: 0 }); pointer.current = null; if (x < -90) quickAction('trash'); else if (x > 90) quickAction('keep'); else if (y < -80) quickAction('favorite'); }}><span className="cleanup-drag-hint">{dragKind === 'trash' ? 'Trash' : dragKind === 'keep' ? 'Keep' : dragKind === 'favorite' ? 'Favorite' : ''}</span><span className="cleanup-reason-chip">{REASONS[currentQuick.primary_reason]}</span><ImageThumb image={currentQuick.image} alt={currentQuick.filename} /><div><h3>{currentQuick.filename || 'Photo to review'}</h3><span>{bytes(currentQuick.size_bytes)}</span></div></div><div className="cleanup-quick-actions"><button className="trash" onClick={() => quickAction('trash')}>← Trash</button><button className="keep" onClick={() => quickAction('keep')}>Keep →</button><button className="favorite" onClick={() => quickAction('favorite')}>↑ Favorite</button></div><p>Use ←, →, ↑ or Z to undo the last step.</p></> : <div className="cleanup-quick-summary"><div className="memory-check-ring"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="m13 25 7 7 15-16" /></svg></div><h2>Review complete</h2><strong>Freed {bytes(quickDone.freed)}, kept {quickDone.kept}, favorited {quickDone.favorited}</strong><button className="cleanup-primary" onClick={() => { setQuick(false); loadSuggestions(settings); loadTrashAndHistory(); }}>Done</button></div>}</div>}
  </section>;
}

function Section({ section, selected, onSelect, onSelectAll, onOpen }) {
  const groups = section.groups || [];
  const solo = section.items || [];
  const removable = [...solo, ...groups.flatMap((group) => group.items)].filter((item) => !item.is_best);
  return <article className="cleanup-section"><header><div><h3>{section.title} <span className="cleanup-confidence" title={CONFIDENCE[section.confidence]}>{section.confidence}</span></h3><p>{section.description}</p></div><div className="cleanup-section-tools"><strong>{bytes(section.reclaimable_bytes)} reclaimable</strong><button onClick={onSelectAll}>{removable.every((item) => selected.has(item.id)) ? 'Clear' : 'Select all'}</button></div></header>
    {groups.map((group) => <div className="cleanup-group" key={group.id}>{group.items.map((item, index) => <PhotoTile key={item.id} item={item} selected={selected.has(item.id)} onSelect={(event) => onSelect(item, event)} onOpen={() => onOpen(group.items, index)} />)}</div>)}
    {solo.length > 0 && <div className="cleanup-tiles">{solo.map((item, index) => <PhotoTile key={item.id} item={item} selected={selected.has(item.id)} onSelect={(event) => onSelect(item, event)} onOpen={() => onOpen(solo, index)} />)}</div>}
  </article>;
}

function PhotoTile({ item, selected, onSelect, onOpen }) {
  return <article className={`cleanup-tile ${item.is_best ? 'is-best' : ''} ${selected ? 'is-selected' : ''}`}><button className="cleanup-thumb-button" onClick={onOpen} aria-label={`View ${item.filename || 'photo'} details`}><ImageThumb image={item.image} alt={item.filename} /><span>{item.is_best ? '♛ Best' : REASONS[item.primary_reason]}</span></button><div className="cleanup-tile-info"><strong>{bytes(item.size_bytes)}</strong>{!item.is_best && <label><input type="checkbox" checked={selected} onChange={onSelect} aria-label={`Select ${item.filename || 'photo'} for trash`} /></label>}</div></article>;
}

function Settings({ settings, onSave }) {
  const [draft, setDraft] = useState(settings);
  const field = (key, label, type = 'number') => <label>{label}<input type={type} value={draft[key]} min={key === 'old_days' ? 0 : 0.1} step={key === 'dup_distance' ? 1 : 'any'} onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })} /></label>;
  return <div className="cleanup-settings-popover"><h3>Review settings</h3>{field('large_mb', 'Large file size (MB)')}{field('old_days', 'Old after (days)')}<label>Duplicate strictness<select value={draft.dup_distance} onChange={(event) => setDraft({ ...draft, dup_distance: Number(event.target.value) })}><option value="3">Strict</option><option value="5">Normal</option><option value="8">Loose</option></select></label>{field('blur', 'Blur sensitivity')}<button className="cleanup-primary" onClick={() => onSave(draft)}>Save settings</button><button className="cleanup-link" onClick={() => { try { localStorage.removeItem('photomind-cleanup-settings'); } catch {} onSave(DEFAULTS); }}>Reset to defaults</button></div>;
}

function TrashView({ items, onRestore, onDelete, onEmpty }) {
  if (!items.length) return <div className="cleanup-empty"><span>✓</span><h3>Trash is empty</h3><p>Photos you move here can be restored for a limited time.</p></div>;
  return <><div className="cleanup-trash-heading"><h3>{items.length} photos in trash</h3><button className="cleanup-danger-button" onClick={onEmpty}>Empty trash</button></div><div className="cleanup-trash-grid">{items.map((item) => <article key={item.id}><ImageThumb image={item.image} alt={item.filename} /><span className="cleanup-days-left">{item.days_left} days left</span><strong>{item.filename}</strong><div><button onClick={() => onRestore([item.id])}>Restore</button><button className="cleanup-link" onClick={() => onDelete([item.id])}>Delete forever</button></div></article>)}</div></>;
}

function HistoryView({ items }) {
  if (!items.length) return <div className="cleanup-empty"><h3>No cleanup history yet</h3><p>Your recent changes will appear here.</p></div>;
  return <div className="cleanup-history-list">{items.map((item, index) => <div key={`${item.created_at}-${index}`}><strong>{item.action.replace('_', ' ')}</strong><span>{item.photo_count} photo{item.photo_count === 1 ? '' : 's'} · {bytes(item.bytes)}</span><time>{new Date(item.created_at).toLocaleString()}</time></div>)}</div>;
}

function Loading() { return <div className="cleanup-loading" aria-label="Loading cleanup suggestions"><span /><span /><span /></div>; }
