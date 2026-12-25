import { useState } from 'react';
import IconButton from './IconButton.jsx';

export default function Header() {
  const [open, setOpen] = useState(false);

  return (
    <header className="header">
      <strong>Fernwood</strong>
      <IconButton
        icon="menu"
        label="Menu"
        className="menu-button"
        aria-expanded={open}
        aria-controls="site-nav"
        onClick={() => setOpen(!open)}
      />
      <nav id="site-nav" className={open ? 'nav open' : 'nav'}>
        <a href="#plants">Plants</a>
        <a href="#newsletter">Newsletter</a>
      </nav>
    </header>
  );
}
