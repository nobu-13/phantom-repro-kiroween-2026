import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/cinzel-decorative/latin-700.css';
import '@fontsource/cinzel-decorative/latin-900.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/cormorant-garamond/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-600.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/screens.css';
import { App } from './App.tsx';
import { resolveStudioApi } from './api.ts';
import { StoreProvider } from './state/store.tsx';

const container = document.getElementById('root');
if (container === null) throw new Error('root element missing');
createRoot(container).render(
  <StrictMode>
    <StoreProvider api={resolveStudioApi()}>
      <App />
    </StoreProvider>
  </StrictMode>,
);
