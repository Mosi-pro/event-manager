import './bridge.js';
import { prepare } from './bridge.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/outfit/200.css';
import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import '../src/styles.css';
import ParticipantApp from '../src/participant/ParticipantApp.jsx';

prepare({ em_token: 'demo-participant', em_notify_hint: 'off', em_device: 'demo-device' });
createRoot(document.getElementById('root')).render(<ParticipantApp />);
