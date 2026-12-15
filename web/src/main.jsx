import React from 'react';
import { createRoot } from 'react-dom/client';
// Schrift lokal gebündelt (keine Google Fonts)
import '@fontsource/outfit/200.css';
import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import './styles.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(<App />);
