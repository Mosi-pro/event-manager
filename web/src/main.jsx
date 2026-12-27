import React from 'react';
import { createRoot } from 'react-dom/client';
// Schrift lokal gebündelt (keine Google Fonts)
import '@fontsource/outfit/200.css';
import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import './styles.css';
import App from './App.jsx';

/** Zeigt bei einem unerwarteten Fehler eine Meldung statt einer leeren Seite. */
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error(error, info && info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="auth-page">
        <div className="auth-card glass" style={{ textAlign: 'center' }}>
          <h1 className="display" style={{ fontSize: 30 }}>Da ist etwas schiefgelaufen</h1>
          <p className="dim" style={{ margin: '14px 0 22px' }}>Die Seite konnte nicht angezeigt werden. Deine Daten sind sicher gespeichert. Bitte neu laden.</p>
          <button className="btn primary" onClick={() => window.location.reload()}>Neu laden</button>
          <p className="dim tiny" style={{ marginTop: 18, wordBreak: 'break-word' }}>Fehler: {String(this.state.error && this.state.error.message || this.state.error)}</p>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(<ErrorBoundary><App /></ErrorBoundary>);
