import { NextRequest, NextResponse } from 'next/server';
import {
  listSuperAdminSessions,
  upsertSuperAdminSession,
  removeSuperAdminSession,
} from '../../../lib/auth/cloudSessionStore';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function extractClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.headers.get('x-real-ip') || 'Unknown';
}

export async function GET() {
  try {
    const sessions = await listSuperAdminSessions();
    return NextResponse.json({
      success: true,
      activeCount: sessions.length,
      sessions,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load sessions' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const browserId = String(body.browserId || '').trim();
    if (!browserId) {
      return NextResponse.json(
        { success: false, error: 'Missing browserId' },
        { status: 400 }
      );
    }

    const result = await upsertSuperAdminSession({
      browserId,
      userName: String(body.userName || 'Super Admin'),
      identifier: String(body.identifier || 'Dubai@3050'),
      portal: body.portal === 'CRM' ? 'CRM' : 'LEDGER',
      userAgent: req.headers.get('user-agent') || 'Unknown Browser',
      ip: extractClientIp(req),
      isExplicitLogin: Boolean(body.isExplicitLogin),
    });

    return NextResponse.json({
      success: true,
      revoked: result.revoked,
      activeCount: result.sessions.length,
      sessions: result.sessions,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update session' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const browserId = req.nextUrl.searchParams.get('browserId');
    const revoke = req.nextUrl.searchParams.get('revoke') === '1';

    if (!browserId) {
      return NextResponse.json(
        { success: false, error: 'Missing browserId' },
        { status: 400 }
      );
    }

    const sessions = await removeSuperAdminSession(browserId, revoke);
    return NextResponse.json({
      success: true,
      activeCount: sessions.length,
      sessions,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to remove session' },
      { status: 500 }
    );
  }
}
