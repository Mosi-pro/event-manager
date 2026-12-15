import React from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty, initials } from '../lib/ui.jsx';

export function ContactCard({ c }) {
  const tel = c.phone ? c.phone.replace(/[^+0-9]/g, '') : '';
  return (
    <div className="card contact-card">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="avatar">{initials(c.name)}</div>
        <div className="grow">
          <div className="label ellipsis">{c.role || 'Ansprechpartner'}</div>
          <div className="h2 ellipsis" style={{ marginTop: 2 }}>{c.name}</div>
        </div>
      </div>
      {c.description ? <p className="muted pre" style={{ margin: 0, fontSize: 13 }}>{c.description}</p> : null}
      {(c.phone || c.email) ? (
        <div className="contact-actions">
          {c.phone ? <a className="btn sm" href={`tel:${tel}`}><Icon name="phone" size={15} />{c.phone}</a> : null}
          {c.email ? <a className="btn sm ghost" href={`mailto:${c.email}`} style={{ maxWidth: '100%' }}><Icon name="mail" size={15} /><span className="ellipsis">{c.email}</span></a> : null}
        </div>
      ) : null}
    </div>
  );
}

export default function ContactsView({ ctx, full }) {
  const { contacts } = ctx.state;
  return (
    <section style={{ paddingTop: full ? 10 : 0 }}>
      <div className="row-between" style={{ marginBottom: 16 }}>
        {full ? <h1 className="display" style={{ fontSize: 'clamp(32px,5vw,48px)' }}>Ansprechpartner</h1> : <h2 className="h1" style={{ fontSize: 22 }}>Ansprechpartner</h2>}
        {!full && contacts.length > 4 ? <button className="btn ghost sm" onClick={() => ctx.go('contacts')}>Alle <Icon name="arrowUpRight" size={14} /></button> : null}
      </div>
      {!contacts.length ? <Empty icon="users" title="Noch keine Ansprechpartner hinterlegt" /> : (
        <div className="grid-2 stack-sm" style={full ? { gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' } : undefined}>
          {(full ? contacts : contacts.slice(0, 4)).map((c) => <ContactCard key={c.id} c={c} />)}
        </div>
      )}
    </section>
  );
}
