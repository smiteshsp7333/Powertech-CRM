export interface SuperAdminBrowserSession {
  browserId: string;
  userName: string;
  identifier: string;
  portal: 'LEDGER' | 'CRM';
  deviceLabel: string;
  userAgent: string;
  ip: string;
  loggedInAt: string;
  lastSeenAt: string;
}

interface SessionStorePayload {
  sessions: Record<string, SuperAdminBrowserSession>;
  revokedIds: string[];
}

const REDIS_SESSIONS_KEY = 'powertech_superadmin_sessions_v1';
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

let serverSessionCache: SessionStorePayload = {
  sessions: {},
  revokedIds: [],
};

function getCredentials() {
  const url =
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    process.env.NEXT_PUBLIC_UPSTASH_REDIS_REST_URL;

  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    process.env.NEXT_PUBLIC_UPSTASH_REDIS_REST_TOKEN;

  return { url, token };
}

export function parseDeviceLabel(ua: string): string {
  const lower = ua.toLowerCase();

  let browser = 'Browser';
  if (lower.includes('edg/')) browser = 'Edge';
  else if (lower.includes('opr/') || lower.includes('opera')) browser = 'Opera';
  else if (lower.includes('chrome') && !lower.includes('edg/')) browser = 'Chrome';
  else if (lower.includes('safari') && !lower.includes('chrome')) browser = 'Safari';
  else if (lower.includes('firefox')) browser = 'Firefox';

  let os = 'Device';
  if (lower.includes('iphone')) os = 'iPhone';
  else if (lower.includes('ipad')) os = 'iPad';
  else if (lower.includes('android')) os = 'Android';
  else if (lower.includes('windows')) os = 'Windows';
  else if (lower.includes('mac os') || lower.includes('macintosh')) os = 'Mac';
  else if (lower.includes('linux')) os = 'Linux';

  return `${browser} on ${os}`;
}

function pruneStaleSessions(payload: SessionStorePayload): SessionStorePayload {
  const cutoff = Date.now() - SESSION_MAX_AGE_MS;
  const cleanSessions: Record<string, SuperAdminBrowserSession> = {};
  for (const [id, sess] of Object.entries(payload.sessions || {})) {
    const ts = new Date(sess.lastSeenAt || sess.loggedInAt).getTime();
    if (!Number.isNaN(ts) && ts >= cutoff) {
      cleanSessions[id] = sess;
    }
  }
  return {
    sessions: cleanSessions,
    revokedIds: Array.isArray(payload.revokedIds) ? payload.revokedIds.slice(-100) : [],
  };
}

async function readStore(): Promise<SessionStorePayload> {
  const { url, token } = getCredentials();
  if (url && token) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(['GET', REDIS_SESSIONS_KEY]),
        cache: 'no-store',
      });
      if (res.ok) {
        const json = await res.json();
        if (json && json.result) {
          const parsed = typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
          if (parsed && typeof parsed === 'object') {
            serverSessionCache = pruneStaleSessions({
              sessions: parsed.sessions || {},
              revokedIds: parsed.revokedIds || [],
            });
            return serverSessionCache;
          }
        }
      }
    } catch (err) {
      console.error('Failed to read Super Admin sessions from Redis:', err);
    }
  }
  return pruneStaleSessions(serverSessionCache);
}

async function writeStore(payload: SessionStorePayload): Promise<void> {
  const pruned = pruneStaleSessions(payload);
  serverSessionCache = pruned;
  const { url, token } = getCredentials();
  if (url && token) {
    try {
      await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(['SET', REDIS_SESSIONS_KEY, JSON.stringify(pruned)]),
        cache: 'no-store',
      });
    } catch (err) {
      console.error('Failed to persist Super Admin sessions to Redis:', err);
    }
  }
}

function sortSessions(sessionsMap: Record<string, SuperAdminBrowserSession>): SuperAdminBrowserSession[] {
  return Object.values(sessionsMap).sort(
    (a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime()
  );
}

export async function listSuperAdminSessions(): Promise<SuperAdminBrowserSession[]> {
  const store = await readStore();
  return sortSessions(store.sessions);
}

export async function upsertSuperAdminSession(input: {
  browserId: string;
  userName: string;
  identifier: string;
  portal: 'LEDGER' | 'CRM';
  userAgent: string;
  ip: string;
  isExplicitLogin?: boolean;
}): Promise<{ revoked: boolean; sessions: SuperAdminBrowserSession[] }> {
  const store = await readStore();
  const now = new Date().toISOString();

  // If this browser was explicitly revoked remotely and this is only a background heartbeat, tell it to log out
  if (!input.isExplicitLogin && store.revokedIds.includes(input.browserId)) {
    return { revoked: true, sessions: sortSessions(store.sessions) };
  }

  // On explicit fresh login, clear any prior revocation for this browserId
  const nextRevokedIds = input.isExplicitLogin
    ? store.revokedIds.filter((id) => id !== input.browserId)
    : store.revokedIds;

  const existing = store.sessions[input.browserId];
  store.sessions[input.browserId] = {
    browserId: input.browserId,
    userName: input.userName || existing?.userName || 'Super Admin',
    identifier: input.identifier || existing?.identifier || 'Dubai@3050',
    portal: input.portal,
    deviceLabel: parseDeviceLabel(input.userAgent),
    userAgent: input.userAgent,
    ip: input.ip,
    loggedInAt: input.isExplicitLogin || !existing ? now : existing.loggedInAt,
    lastSeenAt: now,
  };

  store.revokedIds = nextRevokedIds;
  await writeStore(store);

  return { revoked: false, sessions: sortSessions(store.sessions) };
}

export async function removeSuperAdminSession(
  browserId: string,
  revoke = false
): Promise<SuperAdminBrowserSession[]> {
  const store = await readStore();
  delete store.sessions[browserId];
  if (revoke && !store.revokedIds.includes(browserId)) {
    store.revokedIds = [...store.revokedIds, browserId].slice(-100);
  }
  await writeStore(store);
  return sortSessions(store.sessions);
}
