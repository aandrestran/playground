import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/tailwind.css';
import '@/styles/tokens.css';
import '@/styles/hud.css';
import { App } from '@/App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
