import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';

function initials(name) {
  // Use the first letter from each of the first two name parts.
  return name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] || '').join('').toUpperCase() || 'G';
}

export default function ProfileMenu({ name, email, guest = false, onEdit, onReset, onLogout, onGuestSignUp }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    function handleClick(event) {
      if (!menuRef.current?.contains(event.target)) setOpen(false);
    }
    function handleKey(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleClick);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  function resetProfile() {
    const confirmed = window.confirm('Clear your display name? Your photos will stay in this browser because there is no photo reset option.');
    setOpen(false);
    if (confirmed) onReset();
  }

  return <div className="profile-menu-wrap" ref={menuRef}>
    <button className="profile-button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((value) => !value)}>
      <span className="avatar">{initials(name)}</span>
      <span className="profile-copy"><strong>{name}</strong><small>{email || (guest ? 'Guest' : 'Personal library')}</small></span>
      <Icon name="more" size={19} />
    </button>
    {open && <div className="profile-menu" role="menu">
      <button role="menuitem" onClick={() => { setOpen(false); onEdit(); }}>Edit name</button>
      {!guest && <button role="menuitem" onClick={resetProfile}>Reset my library</button>}
      {guest
        ? <button role="menuitem" onClick={() => { setOpen(false); onGuestSignUp(); }}>Sign up / Log in</button>
        : <button role="menuitem" onClick={() => { setOpen(false); onLogout(); }}>Log out</button>}
    </div>}
  </div>;
}
