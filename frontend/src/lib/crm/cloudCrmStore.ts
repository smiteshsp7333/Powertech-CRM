import { Enquiry, EnquiryAttachment } from '../../types';

const REDIS_ENQUIRIES_KEY = 'powertech_crm_enquiries_clean_v3';
const REDIS_ENQUIRIES_VERSION_KEY = 'powertech_crm_enquiries_version_v1';
const REDIS_ATT_PREFIX = 'powertech_crm_att_';

let serverEnquiriesMemoryCache: Enquiry[] | null = null;
const serverAttachmentCache = new Map<string, string>();
let serverEnquiriesVersionCache: string = String(Date.now());
let hasPurgedOldRedisKeys = false;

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

async function redisCommand(command: unknown[]): Promise<{ ok: boolean; result?: any; error?: string }> {
  const { url, token } = getCredentials();
  if (!url || !token) {
    return { ok: true, result: null };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
    cache: 'no-store',
  });

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // Non-JSON response
  }

  if (!res.ok || (json && json.error)) {
    const errMsg = json?.error || `Redis HTTP ${res.status}`;
    return { ok: false, error: errMsg };
  }

  return { ok: true, result: json?.result };
}

export async function getCloudEnquiriesVersion(): Promise<string> {
  const { url, token } = getCredentials();
  if (url && token) {
    try {
      const resp = await redisCommand(['GET', REDIS_ENQUIRIES_VERSION_KEY]);
      if (resp.ok && resp.result) {
        serverEnquiriesVersionCache = String(resp.result);
        return serverEnquiriesVersionCache;
      }
      await bumpCloudEnquiriesVersion();
      return serverEnquiriesVersionCache;
    } catch (err) {
      console.error('Error reading CRM enquiries version from Redis:', err);
    }
  }
  return serverEnquiriesVersionCache;
}

export async function bumpCloudEnquiriesVersion(): Promise<string> {
  serverEnquiriesVersionCache = String(Date.now());
  const { url, token } = getCredentials();
  if (url && token) {
    try {
      await redisCommand(['SET', REDIS_ENQUIRIES_VERSION_KEY, serverEnquiriesVersionCache]);
    } catch (err) {
      console.error('Error updating CRM enquiries version in Redis:', err);
    }
  }
  return serverEnquiriesVersionCache;
}

function getInitialEnquiries(): Enquiry[] {
  return [];
}

const DEMO_NAMES = ['rajesh sharma', 'aditya deshmukh', 'apex solar', 'voltech'];

async function saveAttachmentBody(attId: string, fileData: string): Promise<boolean> {
  serverAttachmentCache.set(attId, fileData);
  const { url, token } = getCredentials();
  if (!url || !token) return true;

  const resp = await redisCommand(['SET', `${REDIS_ATT_PREFIX}${attId}`, fileData]);
  if (!resp.ok) {
    throw new Error(
      `Failed to save attachment "${attId}" to cloud storage (${resp.error}). Try compressing or uploading a smaller file.`
    );
  }
  return true;
}

async function getAttachmentBody(attId: string): Promise<string | undefined> {
  if (serverAttachmentCache.has(attId)) {
    return serverAttachmentCache.get(attId);
  }
  const { url, token } = getCredentials();
  if (!url || !token) return undefined;

  try {
    const resp = await redisCommand(['GET', `${REDIS_ATT_PREFIX}${attId}`]);
    if (resp.ok && typeof resp.result === 'string' && resp.result.length > 0) {
      serverAttachmentCache.set(attId, resp.result);
      return resp.result;
    }
  } catch (err) {
    console.error(`Error fetching attachment ${attId}:`, err);
  }
  return undefined;
}

async function externalizeAttachments(attachments: EnquiryAttachment[] = []): Promise<EnquiryAttachment[]> {
  if (!attachments || attachments.length === 0) return [];
  const result: EnquiryAttachment[] = [];
  for (const att of attachments) {
    if (att.fileData) {
      await saveAttachmentBody(att.id, att.fileData);
    }
    const { fileData: _omitted, ...meta } = att;
    result.push(meta);
  }
  return result;
}

export async function getCloudEnquiries(): Promise<Enquiry[]> {
  const { url, token } = getCredentials();

  if (url && token) {
    try {
      if (!hasPurgedOldRedisKeys) {
        hasPurgedOldRedisKeys = true;
        redisCommand(['DEL', 'powertech_crm_enquiries_prod_v2', 'powertech_crm_enquiries_prod']).catch(() => {});
      }

      const resp = await redisCommand(['GET', REDIS_ENQUIRIES_KEY]);

      if (!resp.ok) {
        throw new Error(resp.error || 'Failed to read enquiries from Redis');
      }

      if (resp.result !== null && resp.result !== undefined) {
        const parsed = typeof resp.result === 'string' ? JSON.parse(resp.result) : resp.result;
        if (Array.isArray(parsed)) {
          const clean = parsed.filter(
            (e: Enquiry) =>
              !e.id.startsWith('enq-demo') &&
              !DEMO_NAMES.some(
                (dn) =>
                  e.customerName?.toLowerCase().includes(dn) ||
                  e.companyName?.toLowerCase().includes(dn)
              )
          );

          // Automatically migrate any legacy inline Base64 attachments into separate Redis keys
          let migratedAny = false;
          const slimmed: Enquiry[] = [];
          for (const enq of clean) {
            if (!enq.attachments || enq.attachments.length === 0) {
              slimmed.push(enq);
              continue;
            }
            const nextAtts: EnquiryAttachment[] = [];
            for (const att of enq.attachments) {
              if (att.fileData) {
                try {
                  await saveAttachmentBody(att.id, att.fileData);
                  const { fileData: _stripped, ...meta } = att;
                  nextAtts.push(meta);
                  migratedAny = true;
                } catch {
                  // Keep inline if individual externalization failed so data is never lost
                  nextAtts.push(att);
                }
              } else {
                nextAtts.push(att);
              }
            }
            slimmed.push({ ...enq, attachments: nextAtts });
          }

          if (migratedAny) {
            await saveCloudEnquiries(slimmed);
          } else {
            serverEnquiriesMemoryCache = slimmed;
          }
          return slimmed;
        }
      }

      // Only initialize empty array when key does not exist yet in Redis (result === null)
      const initial: Enquiry[] = [];
      await saveCloudEnquiries(initial);
      return initial;
    } catch (err) {
      console.error('Error reading CRM enquiries from Cloud Redis:', err);
      if (serverEnquiriesMemoryCache) {
        return serverEnquiriesMemoryCache;
      }
      throw err;
    }
  }

  if (!serverEnquiriesMemoryCache) {
    serverEnquiriesMemoryCache = getInitialEnquiries();
  }
  return serverEnquiriesMemoryCache;
}

export async function getCloudEnquiryById(id: string): Promise<Enquiry | null> {
  const all = await getCloudEnquiries();
  const found = all.find((e) => e.id === id);
  if (!found) return null;

  if (!found.attachments || found.attachments.length === 0) {
    return found;
  }

  const hydratedAttachments = await Promise.all(
    found.attachments.map(async (att) => {
      if (att.fileData) return att;
      const body = await getAttachmentBody(att.id);
      return body ? { ...att, fileData: body } : att;
    })
  );

  return {
    ...found,
    attachments: hydratedAttachments,
  };
}

export async function saveCloudEnquiries(enquiries: Enquiry[]): Promise<Enquiry[]> {
  // Always ensure attachment bodies are externalized before writing main list key
  const slimmed: Enquiry[] = [];
  for (const enq of enquiries) {
    if (enq.attachments && enq.attachments.some((a) => Boolean(a.fileData))) {
      const metaOnly = await externalizeAttachments(enq.attachments);
      slimmed.push({ ...enq, attachments: metaOnly });
    } else {
      slimmed.push(enq);
    }
  }

  const { url, token } = getCredentials();
  if (url && token) {
    const resp = await redisCommand(['SET', REDIS_ENQUIRIES_KEY, JSON.stringify(slimmed)]);
    if (!resp.ok) {
      throw new Error(`Cloud database write failed (${resp.error}). Changes were not saved.`);
    }
    serverEnquiriesMemoryCache = slimmed;
    await bumpCloudEnquiriesVersion();
  } else {
    serverEnquiriesMemoryCache = slimmed;
    await bumpCloudEnquiriesVersion();
  }

  return slimmed;
}

export async function saveSingleCloudEnquiry(enquiry: Enquiry): Promise<Enquiry[]> {
  const current = await getCloudEnquiries();
  const slimAttachments = await externalizeAttachments(enquiry.attachments || []);
  const slimEnquiry: Enquiry = { ...enquiry, attachments: slimAttachments };

  const index = current.findIndex((e) => e.id === slimEnquiry.id);
  let updatedList: Enquiry[];
  if (index >= 0) {
    updatedList = [...current];
    updatedList[index] = {
      ...current[index],
      ...slimEnquiry,
    };
  } else {
    updatedList = [slimEnquiry, ...current];
  }

  return await saveCloudEnquiries(updatedList);
}

export async function updateEnquiryField(
  id: string,
  rawFields: Partial<Enquiry> & { performedBy?: string },
  performedBy = 'System User'
): Promise<{ success: boolean; enquiry?: Enquiry; error?: string }> {
  const current = await getCloudEnquiries();
  const index = current.findIndex((e) => e.id === id);

  if (index === -1) {
    return { success: false, error: 'Enquiry not found' };
  }

  const existing = current[index];
  const { performedBy: fieldActor, ...fields } = rawFields;
  const actor = performedBy !== 'Super Admin' ? performedBy : fieldActor || performedBy;

  const changesDesc = Object.entries(fields)
    .filter(([k]) => k !== 'timeline' && k !== 'attachments')
    .map(([k, v]) => {
      if (k === 'assignedUser' && v && typeof v === 'object') {
        return `assigned to ${(v as any).name || 'Sales'}`;
      }
      return `${k} updated to ${String(v)}`;
    })
    .join(', ');

  const newTimelineItem = {
    id: `tl-${Date.now()}`,
    action: 'FIELD_UPDATED',
    description: changesDesc || 'Record modified',
    performedBy: actor,
    createdAt: new Date().toISOString(),
  };

  let nextAttachments = existing.attachments || [];
  if (Array.isArray(fields.attachments)) {
    nextAttachments = await externalizeAttachments(fields.attachments);
  }

  const updated: Enquiry = {
    ...existing,
    ...fields,
    attachments: nextAttachments,
    timeline: [newTimelineItem, ...(existing.timeline || [])],
  };

  const updatedList = [...current];
  updatedList[index] = updated;

  await saveCloudEnquiries(updatedList);
  return { success: true, enquiry: updated };
}

export async function deleteCloudEnquiry(id: string): Promise<Enquiry[]> {
  const current = await getCloudEnquiries();
  const target = current.find((e) => e.id === id);
  const filtered = current.filter((e) => e.id !== id);
  const saved = await saveCloudEnquiries(filtered);

  // Clean up orphaned attachment keys cleanly in background
  if (target?.attachments?.length) {
    for (const att of target.attachments) {
      serverAttachmentCache.delete(att.id);
      redisCommand(['DEL', `${REDIS_ATT_PREFIX}${att.id}`]).catch(() => {});
    }
  }

  return saved;
}
