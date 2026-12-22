import {init} from './demo'
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './lightTheme.css';
import { initColorTheme } from './lib/colorTheme';
import { installCompressedLocalStorage } from './lib/compressedLocalStorage';
import { installPerformanceDebug } from './lib/performanceDebug';
import { applyPwaIconsToDocument } from './lib/pwaIconStorage';

installCompressedLocalStorage();
installPerformanceDebug();
if(!localStorage.getItem('dongshan_color_theme_v1'))localStorage.setItem('dongshan_color_theme_v1','light');
initColorTheme();
init();
applyPwaIconsToDocument();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

