import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/dm-sans';
import '../shared/denim.css';
import { LanguageProvider } from '../shared/i18n';
import ScannerApp from './ScannerApp';
// After ScannerApp, so the order of the scanner's style sheets stays as it was.
import { ScreenBoundary } from '../shared/render-boundary';
import './scanner-shell.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode><LanguageProvider><ScreenBoundary home="/scan" name="scanner app"><ScannerApp /></ScreenBoundary></LanguageProvider></StrictMode>,
);
