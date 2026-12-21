import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource-variable/vazirmatn';
import './index.css';
import App from './App';
import { ToastProvider } from './state/toast';
import { MarketRefreshProvider } from './state/refresh';

// ثبت Service Worker فقط برای کش پوستهٔ برنامه (اجرای آفلاین)؛ هیچ دادهٔ بازاری در کش ذخیره نمی‌شود.
registerSW({ immediate: true });

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Root element #root not found');

createRoot(rootEl).render(
  <StrictMode>
    <ToastProvider>
      <MarketRefreshProvider>
        <App />
      </MarketRefreshProvider>
    </ToastProvider>
  </StrictMode>,
);
