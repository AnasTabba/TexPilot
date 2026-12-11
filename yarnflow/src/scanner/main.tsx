import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/figtree';
import '../shared/denim.css';
import { LanguageProvider } from '../shared/i18n';
import ScannerApp from './ScannerApp';
import './scanner-shell.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode><LanguageProvider><ScannerApp /></LanguageProvider></StrictMode>,
);
