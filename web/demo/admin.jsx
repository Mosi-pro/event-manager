import './bridge.js';
import { prepare } from './bridge.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/outfit/200.css';
import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import '../src/styles.css';
import AdminApp from '../src/admin/AdminApp.jsx';

prepare({ em_admin_token: 'demo-admin' });
createRoot(document.getElementById('root')).render(<AdminApp />);
