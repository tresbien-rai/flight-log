import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-500.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import { App } from './App';
import { takeRedirectResult } from './lib/googleRedirect';
import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/controls.css';
import './styles/filters.css';
import './styles/ledger.css';
import './styles/detail.css';
import './styles/import.css';
import './styles/audit.css';
import './styles/report.css';
import './styles/entry.css';

// Before the router reads the address: Google may have just sent the pilot back with a token.
takeRedirectResult();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
