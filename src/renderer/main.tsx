import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import './appearance/shell.css';
import './appearance/scene.css';
import './appearance/studio.css';
import './overview/overview.css';
import './overview/insights.css';
import './components/import.css';
import './components/sync/sync.css';
import './motion.css';
import './appearance/matrix.css';
import './appearance/materials.css';
import './appearance/connection.css';
import './appearance/icons.css';
import './appearance/desktop.css';
import './appearance/classic.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
