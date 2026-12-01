'use client';

import React, { useState } from 'react';
import { Monitor, Smartphone, Globe, RefreshCw, LogOut, X, ShieldCheck } from 'lucide-react';
import type { SuperAdminBrowserSession } from '../../lib/auth/cloudSessionStore';
import {
  getOrCreateBrowserId,
  fetchSuperAdminSessions,
  removeSuperAdminSession,
} from '../../lib/auth/browserSession';

interface SuperAdminBrowsersModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessions: SuperAdminBrowserSession[];
  onSessionsChange: (sessions: SuperAdminBrowserSession[]) => void;
}

function formatRelative(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export default function SuperAdminBrowsersModal({
  isOpen,
  onClose,
  sessions,
  onSessionsChange,
}: SuperAdminBrowsersModalProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  if (!isOpen) return null;

  const currentBrowserId = getOrCreateBrowserId();

  const handleRefresh = async () => {
    setRefreshing(true);
    const res = await fetchSuperAdminSessions();
    if (res) {
      onSessionsChange(res.sessions);
    }
    setRefreshing(false);
  };

  const handleRevoke = async (browserId: string) => {
    setRevokingId(browserId);
    const updated = await removeSuperAdminSession(browserId, true);
    if (updated) {
      onSessionsChange(updated);
    }
    setRevokingId(null);
  };

  const activeRecentlyCount = sessions.filter(
    (s) => Date.now() - new Date(s.lastSeenAt).getTime() <= 10 * 60 * 1000
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
      <div className="relative w-full max-w-2xl bg-[#0d1527] border border-slate-700 rounded-2xl p-6 shadow-2xl">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white tracking-tight flex items-center gap-2">
                <span>Super Admin Logged-In Browsers</span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  {sessions.length} {sessions.length === 1 ? 'Browser' : 'Browsers'}
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {activeRecentlyCount} active in the last 10 mins • Live across Billing Ledger &amp; CRM
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors cursor-pointer"
              title="Refresh active browsers"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
          {sessions.length === 0 ? (
            <div className="text-center py-8 text-xs text-slate-400">
              No active Super Admin browser sessions recorded yet.
            </div>
          ) : (
            sessions.map((sess) => {
              const isCurrent = sess.browserId === currentBrowserId;
              const isMobile =
                sess.deviceLabel.includes('iPhone') ||
                sess.deviceLabel.includes('Android') ||
                sess.deviceLabel.includes('iPad');
              const isLiveNow = Date.now() - new Date(sess.lastSeenAt).getTime() <= 10 * 60 * 1000;

              return (
                <div
                  key={sess.browserId}
                  className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                    isCurrent
                      ? 'bg-blue-950/30 border-blue-500/40'
                      : 'bg-[#0b1329] border-slate-800'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-center shrink-0 text-blue-400">
                      {isMobile ? (
                        <Smartphone className="w-4 h-4" />
                      ) : (
                        <Monitor className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-white">{sess.deviceLabel}</span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            sess.portal === 'LEDGER'
                              ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                              : 'bg-blue-500/15 text-blue-400 border-blue-500/30'
                          }`}
                        >
                          {sess.portal}
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-600 text-white">
                            This Browser
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1">
                          <Globe className="w-3 h-3" />
                          IP: {sess.ip}
                        </span>
                        <span>•</span>
                        <span>Login: {new Date(sess.loggedInAt).toLocaleString('en-IN')}</span>
                        <span>•</span>
                        <span className={isLiveNow ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                          Active: {formatRelative(sess.lastSeenAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!isCurrent && (
                    <button
                      type="button"
                      onClick={() => handleRevoke(sess.browserId)}
                      disabled={revokingId === sess.browserId}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 self-end sm:self-center"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{revokingId === sess.browserId ? 'Removing...' : 'Force Logout'}</span>
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="pt-4 mt-4 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
          <span>Forcing logout signs that browser out on its next sync.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
