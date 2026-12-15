import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, storage, uid } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { Empty, Spinner, useToast } from '../lib/ui.jsx';
import { dateKey, fmtDay, fmtTime } from '../lib/time.js';

const MAX_LEN = 1000;

function mergeMessages(list, incoming) {
  if (!incoming || !incoming.length) return list;
  const map = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) if (!m.deleted) map.set(m.id, m);
  return [...map.values()].sort((a, b) => a.id - b.id);
}

/**
 * Chat-Zustand: lebt oberhalb der Chat-Ansicht, damit auch auf anderen Seiten
 * neue Nachrichten ankommen (Ungelesen-Zähler) und die Ausgangs-Warteschlange
 * weiterarbeitet.
 */
export function useChat({ socket, token, me, active, onAuthError }) {
  const toast = useToast();
  const pendingKey = `em_pending_${token.slice(0, 12)}`;
  const readKey = `em_lastread_${token.slice(0, 12)}`;
  const [messages, setMessages] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pending, setPending] = useState(() => {
    try { return JSON.parse(storage.get(pendingKey) || '[]').map((p) => ({ ...p, status: 'queued' })); } catch (_) { return []; }
  });
  const [lastRead, setLastRead] = useState(() => Number(storage.get(readKey)) || 0);
  const msgsRef = useRef(messages);
  msgsRef.current = messages;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const lastSync = useRef(Date.now());
  const flushing = useRef(false);
  const canRead = !!(me && me.canRead);

  useEffect(() => { storage.set(pendingKey, JSON.stringify(pending.map(({ clientId, body, ts }) => ({ clientId, body, ts })))); }, [pending, pendingKey]);

  // Erstes Laden
  useEffect(() => {
    if (!canRead) { setMessages([]); setLoaded(true); return; }
    let cancel = false;
    api('/api/messages?limit=60', { token }).then((r) => {
      if (cancel) return;
      setMessages(r.messages);
      setHasMore(r.hasMore);
      setLoaded(true);
      lastSync.current = Date.now();
    }).catch((e) => { if (!onAuthError(e)) setLoaded(true); });
    return () => { cancel = true; };
  }, [canRead, token, onAuthError]);

  const sendOne = useCallback((p) => new Promise((resolve) => {
    if (!socket || !socket.connected) { resolve('queued'); return; }
    socket.timeout(10000).emit('chat:send', { body: p.body, clientId: p.clientId }, (err, res) => {
      if (err) { resolve('queued'); return; }
      if (res && res.ok) {
        setMessages((l) => mergeMessages(l, [res.message]));
        setPending((l) => l.filter((x) => x.clientId !== p.clientId));
        resolve('sent');
      } else {
        const msg = (res && res.error) || 'Senden fehlgeschlagen';
        setPending((l) => l.map((x) => (x.clientId === p.clientId ? { ...x, status: 'failed', error: msg } : x)));
        toast({ type: 'error', title: 'Nachricht nicht gesendet', body: msg });
        resolve('failed');
      }
    });
  }), [socket, toast]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      for (const p of pendingRef.current.filter((x) => x.status !== 'failed')) {
        const r = await sendOne(p);
        if (r === 'queued') break;
      }
    } finally { flushing.current = false; }
  }, [sendOne]);

  // Echtzeit-Ereignisse
  useEffect(() => {
    if (!socket) return undefined;
    const onNew = (m) => {
      setMessages((l) => mergeMessages(l, [m]));
      if (m.clientId) setPending((l) => l.filter((x) => x.clientId !== m.clientId || m.pid !== (me && me.id)));
    };
    const onDeleted = ({ id }) => setMessages((l) => l.filter((m) => m.id !== id));
    const onRestored = (m) => setMessages((l) => mergeMessages(l, [m]));
    const onConnect = () => {
      if (!canRead) { flush(); return; }
      const afterId = msgsRef.current.length ? msgsRef.current[msgsRef.current.length - 1].id : 0;
      socket.timeout(10000).emit('chat:sync', { afterId, since: lastSync.current - 5000 }, (err, res) => {
        if (!err && res && res.ok) {
          lastSync.current = res.serverTime || Date.now();
          setMessages((l) => {
            const del = new Set(res.deleted || []);
            return mergeMessages(l.filter((m) => !del.has(m.id)), res.messages);
          });
        }
        flush();
      });
    };
    socket.on('chat:new', onNew);
    socket.on('chat:deleted', onDeleted);
    socket.on('chat:restored', onRestored);
    socket.on('connect', onConnect);
    if (socket.connected) onConnect();
    return () => {
      socket.off('chat:new', onNew);
      socket.off('chat:deleted', onDeleted);
      socket.off('chat:restored', onRestored);
      socket.off('connect', onConnect);
    };
  }, [socket, canRead, flush, me]);

  const send = useCallback((body) => {
    const p = { clientId: uid(), body, ts: Date.now(), status: 'sending' };
    setPending((l) => [...l, p]);
    pendingRef.current = [...pendingRef.current, p];
    setTimeout(flush, 0);
  }, [flush]);

  const retry = (clientId) => {
    setPending((l) => l.map((x) => (x.clientId === clientId ? { ...x, status: 'sending', error: undefined } : x)));
    pendingRef.current = pendingRef.current.map((x) => (x.clientId === clientId ? { ...x, status: 'sending' } : x));
    setTimeout(flush, 0);
  };
  const discard = (clientId) => setPending((l) => l.filter((x) => x.clientId !== clientId));

  const loadOlder = useCallback(async () => {
    if (loadingOlder || !hasMore || !msgsRef.current.length) return false;
    setLoadingOlder(true);
    try {
      const r = await api(`/api/messages?limit=50&before=${msgsRef.current[0].id}`, { token });
      setMessages((l) => mergeMessages(l, r.messages));
      setHasMore(r.hasMore);
      return true;
    } catch (e) {
      onAuthError(e);
      return false;
    } finally { setLoadingOlder(false); }
  }, [loadingOlder, hasMore, token, onAuthError]);

  const maxId = messages.length ? messages[messages.length - 1].id : 0;
  const markRead = useCallback(() => {
    if (maxId > lastRead) { setLastRead(maxId); storage.set(readKey, String(maxId)); }
  }, [maxId, lastRead, readKey]);

  const myId = me && me.id;
  const unread = canRead ? messages.filter((m) => m.id > lastRead && m.pid !== myId).length : 0;

  return { messages, pending, loaded, hasMore, loadingOlder, loadOlder, send, retry, discard, unread, markRead, active };
}

export default function ChatView({ ctx }) {
  const { chat, me, state, conn } = ctx;
  const tz = state.event.timezone;
  const scrollRef = useRef(null);
  const atBottom = useRef(true);
  const prevHeight = useRef(null);
  const [showJump, setShowJump] = useState(false);
  const [text, setText] = useState('');
  const coarse = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const taRef = useRef(null);

  const scrollToBottom = (smooth) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  // Nach neuen Nachrichten nur dann nach unten scrollen, wenn man bereits unten war.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevHeight.current !== null) {
      el.scrollTop = el.scrollHeight - prevHeight.current; // Position nach dem Nachladen älterer Nachrichten halten
      prevHeight.current = null;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
      chat.markRead();
    } else {
      setShowJump(true);
    }
  }, [chat.messages.length, chat.pending.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { scrollToBottom(false); chat.markRead(); }, [chat.loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = async () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (atBottom.current) { setShowJump(false); chat.markRead(); }
    if (el.scrollTop < 80 && chat.hasMore && !chat.loadingOlder) {
      prevHeight.current = el.scrollHeight;
      const ok = await chat.loadOlder();
      if (!ok) prevHeight.current = null;
    }
  };

  const autoGrow = () => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(160, ta.scrollHeight) + 'px';
  };

  const submit = () => {
    const body = text.replace(/\s+$/g, '').replace(/^\n+/, '');
    if (!body.trim() || body.length > MAX_LEN) return;
    chat.send(body);
    setText('');
    atBottom.current = true;
    requestAnimationFrame(() => { autoGrow(); scrollToBottom(false); });
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  if (!me.canRead) {
    return (
      <div className="chat-page" style={{ paddingTop: 10 }}>
        <div className="card"><Empty icon="eyeOff" title="Kein Chat-Zugriff">Dein Veranstaltungscode ({me.group}) berechtigt nicht zum Lesen des Chats.</Empty></div>
      </div>
    );
  }

  // Liste mit Datums-Trennern aufbauen
  const rows = [];
  let lastDay = null;
  for (const m of chat.messages) {
    const dk = dateKey(m.ts, tz);
    if (dk !== lastDay) { rows.push({ sep: true, key: 'd' + dk, label: fmtDay(m.ts, tz) }); lastDay = dk; }
    rows.push({ m, key: 'm' + m.id });
  }

  return (
    <div className="chat-page" style={{ paddingTop: 4, paddingBottom: 10 }}>
      <div className="card chat-frame" style={{ position: 'relative' }}>
        <div className="chat-head row-between">
          <div className="row">
            <Icon name="chat" size={18} />
            <span className="h2">Allgemeiner Chat</span>
          </div>
          <div className="row gap-6">
            <span className="chip"><span className={`dot ${conn === 'online' ? 'green' : 'orange'}`} style={{ width: 6, height: 6, boxShadow: 'none' }} />{ctx.online} online</span>
          </div>
        </div>
        <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
          {chat.loadingOlder ? <div className="row" style={{ justifyContent: 'center', padding: 8 }}><Spinner /></div> : null}
          {!chat.hasMore && chat.loaded && chat.messages.length > 0 ? <div className="dim tiny" style={{ textAlign: 'center', padding: '6px 0 10px' }}>Beginn des Chatverlaufs</div> : null}
          {!chat.loaded ? <div className="center-page" style={{ minHeight: 200 }}><Spinner /></div> : null}
          {chat.loaded && !chat.messages.length && !chat.pending.length ? <Empty icon="chat" title="Noch keine Nachrichten">{me.canWrite ? 'Schreib die erste Nachricht!' : 'Hier erscheinen die Nachrichten des Teams.'}</Empty> : null}
          {rows.map((r) => (r.sep ? (
            <div key={r.key} className="day-sep"><span>{r.label}</span></div>
          ) : (
            <MessageRow key={r.key} m={r.m} mine={r.m.pid === me.id} tz={tz} />
          )))}
          {chat.pending.map((p) => (
            <div key={p.clientId} className={`msg-row mine ${p.status === 'failed' ? 'failed' : 'pending'}`}>
              <div className="msg">
                <div className="msg-body">{p.body}</div>
                <div className="msg-time">
                  {p.status === 'failed' ? (
                    <span style={{ color: 'var(--red)' }}>
                      {p.error || 'Fehlgeschlagen'} · <button className="btn xs ghost" style={{ color: '#0d0d0e' }} onClick={() => chat.retry(p.clientId)}>Erneut</button>
                      <button className="btn xs ghost" style={{ color: '#0d0d0e' }} onClick={() => chat.discard(p.clientId)}>Verwerfen</button>
                    </span>
                  ) : (conn === 'online' ? 'Wird gesendet …' : 'Wartet auf Verbindung …')}
                </div>
              </div>
            </div>
          ))}
        </div>
        {showJump ? (
          <button className="btn sm new-msgs primary" onClick={() => { atBottom.current = true; setShowJump(false); scrollToBottom(true); chat.markRead(); }}>
            <Icon name="arrowDown" size={15} />Neue Nachrichten
          </button>
        ) : null}
        {me.canWrite ? (
          <div>
            {text.length > MAX_LEN * 0.8 ? <div className={`char-count ${text.length > MAX_LEN ? 'over' : ''}`} style={{ background: 'var(--card)', padding: '4px 16px 0' }}>{text.length} / {MAX_LEN}</div> : null}
            <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <textarea
                ref={taRef} rows={1} value={text} placeholder="Nachricht schreiben …" aria-label="Nachricht"
                onChange={(e) => { setText(e.target.value); autoGrow(); }} onKeyDown={onKeyDown} enterKeyHint={coarse ? 'enter' : 'send'}
              />
              <button className="send-btn" type="submit" disabled={!text.trim() || text.length > MAX_LEN} aria-label="Senden">
                <Icon name="send" size={19} stroke={2} />
              </button>
            </form>
          </div>
        ) : (
          <div className="readonly-bar"><Icon name="eye" size={15} style={{ verticalAlign: '-3px', marginRight: 6 }} />Nur lesen – deine Gruppe „{me.group}“ hat keine Schreibberechtigung.</div>
        )}
      </div>
    </div>
  );
}

function MessageRow({ m, mine, tz }) {
  const isAdmin = m.pid === null || m.pid === undefined;
  return (
    <div className={`msg-row ${mine ? 'mine' : ''} ${isAdmin ? 'admin' : ''}`}>
      <div className="msg">
        {!mine ? (
          <div className="msg-head">
            <span className="who">{m.name}</span>
            {m.group ? <span className="grp">{m.group}</span> : null}
          </div>
        ) : null}
        <div className="msg-body">{m.body}</div>
        <div className="msg-time">{fmtTime(m.ts, tz)}</div>
      </div>
    </div>
  );
}
