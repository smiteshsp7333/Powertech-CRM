import { NextRequest, NextResponse } from 'next/server';
import {
  getCloudLedgerEntries,
  saveSingleCloudEntry,
  deleteSingleCloudEntry,
  getCloudLedgerSettings,
  saveCloudLedgerSettings,
  toggleCloudDateUnlock,
  getCloudLedgerVersion,
} from '../../../lib/ledger/cloudStore';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const clientVersion = req.nextUrl.searchParams.get('version');
    const serverVersion = await getCloudLedgerVersion();

    if (clientVersion && serverVersion && clientVersion === serverVersion) {
      return NextResponse.json({
        success: true,
        unchanged: true,
        version: serverVersion,
      });
    }

    const [entries, settings] = await Promise.all([
      getCloudLedgerEntries(),
      getCloudLedgerSettings(),
    ]);
    return NextResponse.json({ success: true, entries, settings, version: serverVersion });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch cloud data' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const entry = body.entry;

    if (!entry || !entry.companyId || !entry.date) {
      return NextResponse.json(
        { success: false, error: 'Invalid entry payload. Missing companyId or date.' },
        { status: 400 }
      );
    }

    const updated = await saveSingleCloudEntry(entry);
    const version = await getCloudLedgerVersion();
    return NextResponse.json({ success: true, entries: updated, version });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save cloud entry' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    let settings;
    if (body.date && typeof body.unlock === 'boolean') {
      settings = await toggleCloudDateUnlock(
        body.date,
        body.unlock,
        body.updatedBy || 'Super Admin'
      );
    } else if (Array.isArray(body.unlockedDates)) {
      settings = await saveCloudLedgerSettings({
        unlockedDates: body.unlockedDates,
        updatedAt: new Date().toISOString(),
        updatedBy: body.updatedBy || 'Super Admin',
      });
    } else if (typeof body.allowNov18Update === 'boolean') {
      settings = await toggleCloudDateUnlock(
        '2026-11-18',
        body.allowNov18Update,
        body.updatedBy || 'Super Admin'
      );
    } else {
      settings = await getCloudLedgerSettings();
    }
    const version = await getCloudLedgerVersion();
    return NextResponse.json({ success: true, settings, version });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update ledger settings' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get('companyId');
    const date = searchParams.get('date');

    if (!companyId || !date) {
      return NextResponse.json(
        { success: false, error: 'Missing companyId or date parameter' },
        { status: 400 }
      );
    }

    const updated = await deleteSingleCloudEntry(companyId, date);
    const version = await getCloudLedgerVersion();
    return NextResponse.json({ success: true, entries: updated, version });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete entry' },
      { status: 500 }
    );
  }
}
