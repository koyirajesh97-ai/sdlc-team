import React from 'react';
import { STATUS_COLOR, SQUAD_COLOR } from '../theme.js';
import { STATUS_LABEL, initials } from '../derive.js';

// Each status has its own shape as well as its own colour, so it never relies on colour alone.
export function StatusIcon({ status = 'none', size = 14 }) {
  const c = STATUS_COLOR[status] || STATUS_COLOR.none;
  const s = size, h = s / 2;
  const shape = {
    working: <circle cx={h} cy={h} r={h - 1.5} fill={c} />,
    idle: <circle cx={h} cy={h} r={h - 2} fill="none" stroke={c} strokeWidth="2" />,
    blocked: <g><circle cx={h} cy={h} r={h - 1.5} fill={c} /><rect x={h - 3.5} y={h - 1} width="7" height="2" fill="#fff" /></g>,
    waiting: <g><path d={`M${h} 1.5 L${s - 1.5} ${s - 2} L1.5 ${s - 2} Z`} fill={c} /><rect x={h - 0.9} y={h - 2.2} width="1.8" height="4" fill="#fff" /><rect x={h - 0.9} y={h + 2.6} width="1.8" height="1.6" fill="#fff" /></g>,
    on_break: <g><rect x="2" y={h - 3} width={s - 6} height="7" rx="1.5" fill={c} /><path d={`M${s - 4} ${h - 1.5} h1.5 a1.6 1.6 0 0 1 0 3.2 h-1.5`} fill="none" stroke={c} strokeWidth="1.4" /></g>,
    off_duty: <path d={`M${h + 2} 2 A${h - 1.5} ${h - 1.5} 0 1 0 ${s - 1.5} ${h + 2} A${h - 3} ${h - 3} 0 0 1 ${h + 2} 2 Z`} fill={c} />,
    none: <circle cx={h} cy={h} r={h - 2} fill="none" stroke={c} strokeWidth="1.6" strokeDasharray="2.2 2.2" />
  }[status] || null;
  return <svg className="status-icon" width={s} height={s} viewBox={`0 0 ${s} ${s}`} aria-hidden="true">{shape}</svg>;
}

export function StatusChip({ status, stale }) {
  return (
    <span className={`status-chip st-${status}${stale ? ' is-stale' : ''}`}>
      <StatusIcon status={status} size={12} />{STATUS_LABEL[status] || 'No current status'}
    </span>
  );
}

export function Face({ person, size = 26 }) {
  const bg = SQUAD_COLOR[person && person.squad] || SQUAD_COLOR.eng;
  return <span className="face" style={{ width: size, height: size, background: bg, fontSize: size * 0.4 }} aria-hidden="true">{initials(person && person.name)}</span>;
}

export function RoleTag({ title }) { return title ? <span className="role-tag">{title}</span> : null; }

export function Empty({ title, children }) {
  return <div className="empty"><p className="empty-title">{title}</p>{children && <p>{children}</p>}</div>;
}

export function KindIcon({ kind }) {
  const p = {
    search: 'M7 2a5 5 0 1 0 3.1 8.9l3 3 1.1-1.1-3-3A5 5 0 0 0 7 2Zm0 1.6a3.4 3.4 0 1 1 0 6.8 3.4 3.4 0 0 1 0-6.8Z',
    fetch: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM3.2 7.2h2.3c.1-1.6.4-3 .9-4A5 5 0 0 0 3.2 7.2Zm0 1.6a5 5 0 0 0 3.2 4c-.5-1-.8-2.4-.9-4H3.2Zm3.9 0c.2 2.4 1 3.9.9 3.9s.7-1.5.9-3.9H7.1Zm1.8-1.6C8.7 4.8 8 3.3 8 3.3s-.8 1.5-.9 3.9h1.8Zm1.6 0h2.3a5 5 0 0 0-3.2-4c.5 1 .8 2.4.9 4Zm0 1.6c-.1 1.6-.4 3-.9 4a5 5 0 0 0 3.2-4h-2.3Z',
    shell: 'M2 3h12v10H2V3Zm1.5 1.5v7h9v-7h-9Zm1 1.2 2.6 2.3-2.6 2.3-.8-.9L5.4 8 3.7 6.6l.8-.9ZM8 9.6h3.5V11H8V9.6Z',
    file: 'M4 1.5h5.5L13 5v9.5H4V1.5Zm1.5 1.5v10h6V6H9V3H5.5Zm1 5h4v1.2h-4V8Zm0 2.3h4v1.2h-4v-1.2Z',
    'search-code': 'M2 4h7v1.4H2V4Zm0 3h5v1.4H2V7Zm0 3h4v1.4H2V10Zm9-2.5a2.5 2.5 0 1 1-1.1 4.7l-1.6 1.6-1-1 1.6-1.6A2.5 2.5 0 0 1 11 7.5Zm0 1.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Z',
    delegate: 'M5.5 2.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM1.5 13c0-2.4 1.8-4 4-4s4 1.6 4 4h-8Zm9.7-6.8 3.3 2.8-3.3 2.8-.9-1 1.4-1.2H8.5V8.2h3.2l-1.4-1.2.9-.8Z',
    question: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm0 9.3a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Zm0-6.6c1.4 0 2.5.9 2.5 2.2 0 1-.6 1.5-1.2 1.9-.5.3-.6.5-.6 1v.3H7.3v-.4c0-.9.4-1.4 1-1.8.5-.3.8-.5.8-1 0-.5-.5-.8-1.1-.8-.6 0-1.1.4-1.2 1L5.4 6.4C5.6 5 6.6 4.2 8 4.2Z',
    other: 'M3 7h10v2H3V7Z'
  }[kind] || 'M3 7h10v2H3V7Z';
  return <svg className={`kind-icon k-${kind}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={p} fill="currentColor" fillRule="evenodd" /></svg>;
}
