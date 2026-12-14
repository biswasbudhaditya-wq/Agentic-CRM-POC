import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { TraditionalCrmPreview } from './TraditionalCrmPreview';
import { TraditionalCrmLive } from './TraditionalCrmLive';
import { CatalogPreview } from './CatalogBrowser';
import { CommercialPreview } from './CommercialWorkspace';
import './theme.css';
import './workspace.css';
import './traditionalPreview.css';
import './traditionalLive.css';
import './catalog.css';
import './commercial.css';
import './subscription.css';
import './advisor.css';
import './order.css';
import './resource.css';

const root = document.getElementById('root');
if (!root) throw new Error('The workspace root is missing.');

createRoot(root).render(
  <StrictMode>
    {window.location.pathname.startsWith('/poc3-quote-preview') ? <CommercialPreview />
      : window.location.pathname.startsWith('/poc3-catalog-preview') ? <CatalogPreview />
      : window.location.pathname.startsWith('/poc3-preview') ? <TraditionalCrmPreview />
      : window.location.pathname.startsWith('/poc3') ? <TraditionalCrmLive /> : <App />}
  </StrictMode>,
);
