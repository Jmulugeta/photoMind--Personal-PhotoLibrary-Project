import { useEffect, useState } from 'react';
import { apiFetch } from '../../api';

export default function DuelPhoto({ photoUrl, alt = 'Duel photo', className = '' }) {
  const [source, setSource] = useState('');

  useEffect(() => {
    setSource('');
    if (!photoUrl) {
      return undefined;
    }
    if (!photoUrl.startsWith('/')) {
      setSource(photoUrl);
      return undefined;
    }
    let active = true;
    let objectUrl = '';
    apiFetch(photoUrl)
      .then((response) => {
        if (!response.ok) throw new Error('Could not load this duel photo.');
        return response.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (active) setSource(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photoUrl]);

  return source ? <img className={className} src={source} alt={alt} /> : <div className={`${className} duel-photo-placeholder`} role="img" aria-label={alt} />;
}
