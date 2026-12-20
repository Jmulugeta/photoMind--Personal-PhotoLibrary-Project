import { useState } from 'react';

const PROFILE_NAME_KEY = 'photomind-display-name';

function readProfile() {
  try {
    const name = localStorage.getItem(PROFILE_NAME_KEY)?.trim().slice(0, 24) || '';
    return {
      name,
      isReturning: Boolean(name),
      modalOpen: !name,
      modalMode: 'welcome',
      storageAvailable: true,
    };
  } catch {
    // Keep the library usable when browser storage is blocked.
    return { name: 'Guest', isReturning: false, modalOpen: false, modalMode: 'welcome', storageAvailable: false };
  }
}

export default function useProfile() {
  const [profile, setProfile] = useState(readProfile);

  function saveName(value) {
    const name = value.trim().slice(0, 24);
    if (!name) return false;
    try {
      localStorage.setItem(PROFILE_NAME_KEY, name);
      setProfile((current) => ({ ...current, name, modalOpen: false, storageAvailable: true }));
    } catch {
      setProfile({ name: 'Guest', isReturning: false, modalOpen: false, modalMode: 'welcome', storageAvailable: false });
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
      localStorage.removeItem(PROFILE_NAME_KEY);
      setProfile({ name: '', isReturning: false, modalOpen: true, modalMode: 'welcome', storageAvailable: true });
    } catch {
      setProfile({ name: 'Guest', isReturning: false, modalOpen: false, modalMode: 'welcome', storageAvailable: false });
    }
  }

  return { ...profile, saveName, skipWelcome, editName, closeEdit, resetName };
}
