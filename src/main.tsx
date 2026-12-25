import '@fontsource-variable/space-grotesk';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { hydrateCachedAppearance } from './lib/appearance';
import './index.css';

hydrateCachedAppearance();

if (import.meta.env.DEV) {
  void import('./lib/devPreview').then((m) => {
    window.setTimeout(() => m.maybeHydrateDevPreview(), 60);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
