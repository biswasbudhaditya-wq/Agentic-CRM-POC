import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './theme.css';
import './workspace.css';

const root = document.getElementById('root');
if (!root) throw new Error('The workspace root is missing.');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
