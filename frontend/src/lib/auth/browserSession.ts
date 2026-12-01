'use client';

import type { SuperAdminBrowserSession } from './cloudSessionStore';

const BROWSER_ID_KEY = 'powertech_browser_id';
const HEARTBEAT_COOLDOWN_MS = 5 * 60 * 1000;

let lastHeartbeatAt = 0;

export function getOrCreateBrowserId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    let id = localStorage.getItem(BROWSER_ID_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `br-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(BROWSER_ID_KEY, id);
    }
    return id;
  } catch {
    return `br-fallback-${Date.now()}`;
  }
}

export interface SessionSyncResult {
  revoked: boolean;
  activeCount: number;
  sessions: SuperAdminBrowserSession[];
}

export async function syncSuperAdminSession(params: {
  portal: 'LEDGER' | 'CRM';
  userName: string;
  identifier: string;
  isExplicitLogin?: boolean;
  force?: boolean;
}): Promise<SessionSyncResult | null> {
  if (typeof window === 'undefined') return null;
  const now = Date.now();
  if (!params.force && !params.isExplicitLogin && now - lastHeartbeatAt < HEARTBEAT_COOLDOWN_MS) {
    return null;
  }

  try {
    const browserId = getOrCreateBrowserId();
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        browserId,
        portal: params.portal,
        userName: params.userName,
        identifier: params.identifier,
        isExplicitLogin: Boolean(params.isExplicitLogin),
      }),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    lastHeartbeatAt = Date.now();
    const data = await res.json();
    return {
      revoked: Boolean(data.revoked),
      activeCount: Number(data.activeCount || 0),
      sessions: Array.isArray(data.sessions) ? data.sessions : [],
    };
  } catch {
    return null;
  }
}

export async function fetchSuperAdminSessions(): Promise<SessionSyncResult | null> {
  try {
    const res = await fetch('/api/sessions', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      revoked: false,
      activeCount: Number(data.activeCount || 0),
      sessions: Array.isArray(data.sessions) ? data.sessions : [],
    };
  } catch {
    return null;
  }
}

export async function removeSuperAdminSession(targetBrowserId?: string, revoke = false): Promise<SuperAdminBrowserSession[] | null> {
  if (typeof window === 'undefined') return null;
  try {
    const id = targetBrowserId || getOrCreateBrowserId();
    const res = await fetch(
      `/api/sessions?browserId=${encodeURIComponent(id)}${revoke ? '&revoke=1' : ''}`,
      { method: 'DELETE' }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data.sessions) ? data.sessions : [];
  } catch {
    return null;
  }
}
