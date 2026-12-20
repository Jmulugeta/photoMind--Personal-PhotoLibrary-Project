import { useCallback, useEffect, useRef, useState } from 'react';

function cameraError(error) {
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error?.name)) {
    return 'Camera access was blocked. Allow camera access in your browser settings and try again.';
  }
  if (['NotFoundError', 'DevicesNotFoundError'].includes(error?.name)) {
    return 'No camera was found on this device.';
  }
  if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(error?.name)) {
    return 'The camera is already in use by another app. Close it and try again.';
  }
  return 'Could not start the camera. Check your camera connection and try again.';
}

export default function CameraCapture({ onClose, onSave }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const canvasRef = useRef(null);
  const [facingMode, setFacingMode] = useState('user');
  const [cameraOn, setCameraOn] = useState(true);
  const [photoPreview, setPhotoPreview] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const stopCamera = useCallback(() => {
    // Stop every track so the device camera light turns off.
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function startCamera() {
      setError('');
      setCameraReady(false);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facingMode } },
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setCameraReady(true);
      } catch (cameraFailure) {
        if (!cancelled) setError(cameraError(cameraFailure));
      }
    }
    if (cameraOn) startCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [cameraOn, facingMode, stopCamera]);

  useEffect(() => {
    function handleKey(event) {
      if (event.key === 'Escape' && !saving) onClose();
      if (event.code === 'Space' && !photoPreview && !saving) {
        event.preventDefault();
        takePhoto();
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, photoPreview, saving]);

  function takePhoto() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth) return;
    // Draw the current video frame into a canvas so it can be previewed and saved.
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    setPhotoPreview(canvas.toDataURL('image/jpeg', 0.92));
    setCameraOn(false);
  }

  async function savePhoto() {
    if (!canvasRef.current || saving) return;
    setSaving(true);
    try {
      const blob = await new Promise((resolve) => canvasRef.current.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) throw new Error('Could not prepare this photo. Please retake it.');
      const saved = await onSave(new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      if (saved === false) throw new Error('Photo could not be uploaded. Please try again.');
      onClose();
    } catch (saveError) {
      setError(saveError.message || 'Could not save this photo. Please try again.');
      setSaving(false);
    }
  }

  return <div className="camera-overlay" role="dialog" aria-modal="true" aria-label="Take a photo">
    <button className="camera-close" onClick={onClose} disabled={saving} aria-label="Close camera">X</button>
    {error && <div className="camera-error" role="alert">{error}</div>}
    <div className="camera-preview-wrap">
      {photoPreview ? <img className="camera-preview" src={photoPreview} alt="Photo preview" /> : <video className="camera-preview" ref={videoRef} autoPlay playsInline muted />}
      {!photoPreview && !error && !cameraReady && <span className="camera-loading">Starting camera...</span>}
    </div>
    <canvas ref={canvasRef} className="camera-canvas" />
    <div className="camera-controls">
      {photoPreview ? <><button className="camera-secondary" onClick={() => { setPhotoPreview(''); setCameraOn(true); }} disabled={saving}>Retake</button>
        <button className="camera-save" onClick={savePhoto} disabled={saving}>{saving ? 'Saving...' : 'Save'}</button></> : <>
        <button className="camera-flip" onClick={() => setFacingMode((mode) => mode === 'user' ? 'environment' : 'user')} disabled={!cameraReady}>Flip camera</button>
        <button className="camera-shutter" onClick={takePhoto} aria-label="Take photo" disabled={!cameraReady}><span /></button>
        <span className="camera-control-spacer" />
      </>}
    </div>
  </div>;
}
