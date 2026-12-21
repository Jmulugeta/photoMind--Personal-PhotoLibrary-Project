import { useEffect, useState } from 'react';

const PROFILE_NAME_KEY = 'photomind-display-name';

function profileKey(email) {
  return email ? `${PROFILE_NAME_KEY}:${email.toLowerCase()}` : PROFILE_NAME_KEY;
}

function readProfile(email) {
  try {
    const saved = localStorage.getItem(profileKey(email))?.trim().slice(0, 24) || '';
    const name = saved || email?.split('@')[0].trim().slice(0, 24) || '';
    return {
      name,
      isReturning: Boolean(name),
      modalOpen: !name,
      modalMode: 'welcome',
    };
  } catch {
    // Keep the library usable when browser storage is blocked.
    return { name: 'Guest', isReturning: false, modalOpen: false, modalMode: 'welcome' };
  }
}

export default function useProfile(email) {
  const [profile, setProfile] = useState(() => readProfile(email));

  useEffect(() => {
    // Reuse the account email as the initial name when an account is active.
    setProfile(readProfile(email));
  }, [email]);

  function saveName(value) {
    const name = value.trim().slice(0, 24);
    if (!name) return false;
    try {
      localStorage.setItem(profileKey(email), name);
      setProfile((current) => ({ ...current, name, modalOpen: false }));
    } catch {
      setProfile({ name: 'Guest', isReturning: false, modalOpen: false, modalMode: 'welcome' });
    }
    return true;
  }

  function skipWelcome() {
    saveName('Guest');
  }

  function editName() {
    setProfile((current) => ({ ...current, modalOpen: true, modalMode: 'edit' }));
  }

  function closeEdit() {
    setProfile((current) => ({ ...current, modalOpen: false }));
  }

  function resetName() {
    try {
      localStorage.removeItem(profileKey(email));
      setProfile({ name: '', isReturning: false, modalOpen: true, modalMode: 'welcome' });
    } catch {
      setProfile({ name: 'Guest', isReturning: false, modalOpen: false, modalMode: 'welcome' });
    }
  }

  return { ...profile, saveName, skipWelcome, editName, closeEdit, resetName };
}
