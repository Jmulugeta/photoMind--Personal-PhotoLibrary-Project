import { useEffect, useState } from 'react';
import { apiFetch } from '../../api';
import CameraCapture from '../CameraCapture';
import DuelPhoto from './DuelPhoto';

export default function DuelEntryForm({ libraryPhotos, displayName, onEntered }) {
  const [source, setSource] = useState('library');
  const [photoId, setPhotoId] = useState(libraryPhotos[0]?.id || '');
  const [file, setFile] = useState(null);
  const [consent, setConsent] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [localPreview, setLocalPreview] = useState('');

  useEffect(() => {
    if (!libraryPhotos.length || photoId) return;
    setPhotoId(libraryPhotos[0].id);
  }, [libraryPhotos, photoId]);

  useEffect(() => {
    if (!file) {
      setLocalPreview('');
      return undefined;
    }
    const imageUrl = URL.createObjectURL(file);
    setLocalPreview(imageUrl);
    return () => URL.revokeObjectURL(imageUrl);
  }, [file]);

  async function enter(event) {
    event.preventDefault();
    if (!consent || (source === 'library' && !photoId) || (source === 'upload' && !file)) return;
    setSubmitting(true);
    setError('');
    // Send the same multipart fields documented by /api/duel/enter.
    const body = new FormData();
    body.append('consent', 'true');
    body.append('display_name', displayName || 'Guest');
    if (source === 'library') body.append('photo_id', String(photoId));
    else body.append('file', file);
    try {
      const response = await apiFetch('/api/duel/enter', { method: 'POST', body });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        if (response.status === 409) throw new Error("You've already entered today's duel.");
        if (response.status === 413) throw new Error('Choose a photo that is 10 MB or smaller.');
        if (response.status >= 500) throw new Error('The photo could not be uploaded right now. Please try again.');
        throw new Error(result.detail || 'That photo could not be added. Please try again.');
      }
      await onEntered();
    } catch (enterError) {
      setError(enterError instanceof TypeError ? 'Could not upload this photo. Check your connection and try again.' : enterError.message || 'That photo could not be uploaded. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function selectFile(event) {
    setFile(event.target.files?.[0] || null);
    setSource('upload');
    setError('');
  }

  return <>
    <section className="duel-entry-panel">
      <div className="duel-source-tabs">
        <button type="button" className={source === 'library' ? 'active' : ''} onClick={() => { setSource('library'); setError(''); }}>From my library</button>
        <button type="button" className={source === 'upload' ? 'active' : ''} onClick={() => { setSource('upload'); setError(''); }}>Upload a photo</button>
      </div>
      {source === 'library' ? <label className="duel-field-label">Choose a photo
        <select value={photoId} onChange={(event) => setPhotoId(event.target.value)} disabled={!libraryPhotos.length}>
          {libraryPhotos.map((photo) => <option key={photo.id} value={photo.id}>{photo.description || photo.filename}</option>)}
        </select>
        {!libraryPhotos.length && <small>Your library is empty. Upload or take a photo to enter.</small>}
      </label> : <label className="duel-upload-label">
        <span>{file ? file.name : 'Choose a JPEG, PNG, WebP, or GIF photo'}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={selectFile} />
      </label>}
      <button type="button" className="duel-camera-button" onClick={() => { setError(''); setCameraOpen(true); }}>Take Photo</button>
      {(source === 'upload' && localPreview) && <img className="duel-entry-preview" src={localPreview} alt="Selected duel photo" />}
      {source === 'library' && photoId && <DuelPhoto className="duel-entry-preview" photoUrl={libraryPhotos.find((photo) => String(photo.id) === String(photoId))?.path} alt="Selected library photo" />}
      <label className="duel-consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
        <span>This photo will be shown to other players for 24 hours.</span>
      </label>
      {error && <p className="duel-error" role="alert">{error}</p>}
      <button className="duel-primary-button" onClick={enter} disabled={!consent || submitting || (source === 'library' && !photoId) || (source === 'upload' && !file)}>{submitting ? 'Entering...' : "Enter today's duel"}</button>
    </section>
    {cameraOpen && <CameraCapture onClose={() => setCameraOpen(false)} onSave={async (photoFile) => { setFile(photoFile); setSource('upload'); return true; }} onCollected={() => {}} />}
  </>;
}
