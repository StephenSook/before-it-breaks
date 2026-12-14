import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { frameHasSize } from './frame.ts';
import './page.css';

const root = document.getElementById('root');
if (root === null) throw new Error('The page has no root element.');

await frameHasSize();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
