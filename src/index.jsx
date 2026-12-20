import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import './components/ModalBase.css';
import App from './App';
import { AuthProvider } from "./context/AuthContext";
import { ServerProvider } from "./context/ServerContext";

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <AuthProvider>
      <ServerProvider>
        <App />
      </ServerProvider>
    </AuthProvider>
  </React.StrictMode>
);

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

