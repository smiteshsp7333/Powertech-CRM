'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { UserSession, CompanyDailyEntry } from '../../types/ledger';
import {
  loadAllEntries,
  saveCompanyDailyEntry,
  computeConsolidatedSummary,
  sanitizeEntry,
  getLocalTodayDateStr,
  isValidIsoDate,
  STORAGE_KEY,
} from '../../lib/ledger/store';
import {
  syncSuperAdminSession,
  fetchSuperAdminSessions,
  removeSuperAdminSession,
} from '../../lib/auth/browserSession';
import type { SuperAdminBrowserSession } from '../../lib/auth/cloudSessionStore';
import SuperAdminBrowsersModal from '../common/SuperAdminBrowsersModal';
import ExecutiveHeader from './ExecutiveHeader';
import MasterConsolidatedView from './MasterConsolidatedView';
import CompanyEntryView from './CompanyEntryView';
import DailyEntryModal from './DailyEntryModal';

export default function DailyBillingLedgerTerminal() {
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserSession | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalTodayDateStr());
  const [activeView, setActiveView] = useState<'DAILY' | 'MONTHLY'>('DAILY');
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string | null>(null);
  const [zoomPercent, setZoomPercent] = useState<number>(100);

  const [entries, setEntries] = useState<Record<string, CompanyDailyEntry>>({});
  const [ledgerSettings, setLedgerSettings] = useState<{
    unlockedDates: string[];
    updatedAt?: string;
    updatedBy?: string;
  }>({
    unlockedDates: ['2026-11-18'],
  });

  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [modalCompanyId, setModalCompanyId] = useState<string | undefined>(undefined);
  const [dateAuthModalOpen, setDateAuthModalOpen] = useState(false);
  const [browsersModalOpen, setBrowsersModalOpen] = useState(false);
  const [adminSessions, setAdminSessions] = useState<SuperAdminBrowserSession[]>([]);

  const ledgerVersionRef = useRef<string | null>(null);
  const lastSyncAtRef = useRef<number>(0);
  const lastAutoTodayRef = useRef<string>(getLocalTodayDateStr());

  const handleSafeSetSelectedDate = (nextDate: string) => {
    if (!isValidIsoDate(nextDate)) return;
    setSelectedDate(nextDate);
  };

  // Compute the newest date that actually has submitted ledger entries
  const latestEntryDate = useMemo(() => {
    const dates = Object.values(entries)
      .map((e) => e.date)
      .filter((d) => isValidIsoDate(d))
      .sort((a, b) => b.localeCompare(a));
    return dates[0] || undefined;
  }, [entries]);

  const syncFromCloud = async (force = false) => {
    if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }
    const now = Date.now();
    if (!force && now - lastSyncAtRef.current < 15000) {
      return;
    }

    try {
      const url =
        !force && ledgerVersionRef.current
          ? `/api/ledger?version=${encodeURIComponent(ledgerVersionRef.current)}`
          : '/api/ledger';
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        lastSyncAtRef.current = Date.now();
        const data = await res.json();
        if (data?.unchanged) {
          if (data.version) ledgerVersionRef.current = String(data.version);
          return;
        }
        if (data) {
          if (data.version) ledgerVersionRef.current = String(data.version);
          if (data.entries) {
            const sanitizedMap: Record<string, CompanyDailyEntry> = {};
            Object.keys(data.entries).forEach((k) => {
              sanitizedMap[k] = sanitizeEntry(data.entries[k]);
            });
            setEntries(sanitizedMap);
            if (typeof window !== 'undefined') {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizedMap));
            }
          }
          if (data.settings) {
            const dates = Array.isArray(data.settings.unlockedDates)
              ? data.settings.unlockedDates
              : data.settings.allowNov18Update
              ? ['2026-11-18']
              : [];
            setLedgerSettings({
              ...data.settings,
              unlockedDates: dates,
            });
          }
        }
      }
    } catch (err) {
      console.error('Failed to sync from cloud ledger:', err);
    }
  };

  useEffect(() => {
    setIsMounted(true);

    let activeUser: UserSession | null = null;
    if (typeof window !== 'undefined') {
      const rawUser = localStorage.getItem('billing_ledger_session');
      if (!rawUser) {
        router.replace('/login');
        return;
      }
      try {
        const parsed = JSON.parse(rawUser);
        if (parsed && (parsed.email || parsed.username)) {
          activeUser = parsed;
          setCurrentUser(parsed);
        } else {
          router.replace('/login');
          return;
        }
      } catch (e) {
        localStorage.removeItem('billing_ledger_session');
        router.replace('/login');
        return;
      }
    }

    // 1. Initial fast local load
    const loaded = loadAllEntries();
    setEntries(loaded);

    // 2. Fetch latest live cloud database
    syncFromCloud(true);

    // Register / check Super Admin browser session
    const trackAdminSession = async (force = false) => {
      if (!activeUser || activeUser.role !== 'SUPER_ADMIN') return;
      if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const sessRes = await syncSuperAdminSession({
        portal: 'LEDGER',
        userName: activeUser.name || 'Super Admin',
        identifier: activeUser.username || activeUser.email || 'Dubai@3050',
        force,
      });
      if (sessRes) {
        if (sessRes.revoked) {
          localStorage.removeItem('billing_ledger_session');
          router.replace('/login');
          return;
        }
        setAdminSessions(sessRes.sessions);
      }
    };
    trackAdminSession(true);

    // 3. Lightweight 60s sync (skipped automatically when tab is hidden or nothing changed)
    const interval = setInterval(() => {
      syncFromCloud(false);
      trackAdminSession(false);
    }, 60000);

    // 4. Refresh when returning to tab (guarded by 15s cooldown) and auto-advance date across midnight
    const checkRolloverDate = () => {
      const currentToday = getLocalTodayDateStr();
      if (currentToday !== lastAutoTodayRef.current) {
        const prevToday = lastAutoTodayRef.current;
        lastAutoTodayRef.current = currentToday;
        setSelectedDate((curr) => (curr === prevToday ? currentToday : curr));
      }
    };

    const handleFocus = () => {
      checkRolloverDate();
      syncFromCloud(false);
      trackAdminSession(false);
    };
    window.addEventListener('focus', handleFocus);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkRolloverDate();
        syncFromCloud(false);
        trackAdminSession(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [router]);

  const handleLogout = async () => {
    if (currentUser?.role === 'SUPER_ADMIN') {
      await removeSuperAdminSession();
    }
    if (typeof window !== 'undefined') {
      localStorage.removeItem('billing_ledger_session');
    }
    router.replace('/login');
  };

  const handleSaveEntry = async (entry: CompanyDailyEntry) => {
    // Optimistic local update
    saveCompanyDailyEntry(entry);
    const updated = loadAllEntries();
    setEntries(updated);

    // Push to cloud backend
    try {
      const res = await fetch('/api/ledger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.version) ledgerVersionRef.current = String(data.version);
        if (data && data.entries) {
          setEntries(data.entries);
          if (typeof window !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data.entries));
          }
        }
      }
    } catch (err) {
      console.error('Failed to publish entry to cloud API:', err);
    }
  };

  const handleEditCompany = (companyId: string) => {
    setModalCompanyId(companyId);
    setEntryModalOpen(true);
  };

  const handleToggleDatePermission = async (targetDate: string, unlock: boolean) => {
    let newDates = [...(ledgerSettings.unlockedDates || [])];
    if (unlock) {
      if (!newDates.includes(targetDate)) newDates.push(targetDate);
    } else {
      newDates = newDates.filter((d) => d !== targetDate);
    }
    setLedgerSettings((prev) => ({ ...prev, unlockedDates: newDates }));

    try {
      const res = await fetch('/api/ledger', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: targetDate,
          unlock,
          updatedBy: currentUser?.name || 'Super Admin',
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.version) ledgerVersionRef.current = String(data.version);
        if (data && data.settings) {
          const dates = Array.isArray(data.settings.unlockedDates)
            ? data.settings.unlockedDates
            : ['2026-11-18'];
          setLedgerSettings({ ...data.settings, unlockedDates: dates });
        }
      }
    } catch (err) {
      console.error('Failed to toggle date permission:', err);
    }
  };

  const handleToggleNov18Permission = (enabled: boolean) => {
    handleToggleDatePermission('2026-11-18', enabled);
  };

  if (!isMounted || !currentUser) {
    return (
      <div className="min-h-screen bg-[#070c18] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
          <span className="text-xs text-slate-400">Loading Multi-Company Ledger...</span>
        </div>
      </div>
    );
  }

  const { summaries, grandTotal } = computeConsolidatedSummary(selectedDate, entries);
  const isOperator = currentUser.role === 'COMPANY_USER';

  return (
    <div className="min-h-screen bg-[#070c18] text-slate-100 antialiased pb-16 selection:bg-blue-600 selection:text-white">
      <ExecutiveHeader
        activeView={activeView}
        setActiveView={setActiveView}
        currentUser={currentUser}
        onLogout={handleLogout}
        onOpenEntryModal={() => {
          setModalCompanyId(currentUser.companyId);
          setEntryModalOpen(true);
        }}
        onOpenDateAuthModal={() => setDateAuthModalOpen(true)}
        unlockedDatesCount={ledgerSettings.unlockedDates?.length || 0}
        activeBrowsersCount={adminSessions.length}
        onOpenBrowsersModal={async () => {
          setBrowsersModalOpen(true);
          const fresh = await fetchSuperAdminSessions();
          if (fresh) setAdminSessions(fresh.sessions);
        }}
        zoomPercent={zoomPercent}
        onChangeZoom={setZoomPercent}
      />

      <main
        className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 transition-all"
        style={zoomPercent !== 100 ? { zoom: zoomPercent / 100 } : undefined}
      >
        {isOperator ? (
          <CompanyEntryView
            currentUser={currentUser}
            selectedDate={selectedDate}
            unlockedDates={ledgerSettings.unlockedDates}
            allowNov18Update={ledgerSettings.unlockedDates?.includes('2026-11-18')}
          />
        ) : (
          <MasterConsolidatedView
            selectedDate={selectedDate}
            setSelectedDate={handleSafeSetSelectedDate}
            latestEntryDate={latestEntryDate}
            activeView={activeView}
            summaries={summaries}
            grandTotal={grandTotal}
            onEditCompany={handleEditCompany}
            selectedCompanyFilter={selectedCompanyFilter}
            setSelectedCompanyFilter={setSelectedCompanyFilter}
            unlockedDates={ledgerSettings.unlockedDates}
            onToggleDatePermission={handleToggleDatePermission}
            ledgerSettings={{
              allowNov18Update: ledgerSettings.unlockedDates?.includes('2026-11-18'),
            }}
            onToggleNov18Permission={handleToggleNov18Permission}
            showDateAuthModal={dateAuthModalOpen}
            setShowDateAuthModal={setDateAuthModalOpen}
          />
        )}
      </main>

      <DailyEntryModal
        isOpen={entryModalOpen}
        onClose={() => setEntryModalOpen(false)}
        selectedDate={selectedDate}
        defaultCompanyId={modalCompanyId}
        onSave={handleSaveEntry}
        allEntries={entries}
        existingEntry={
          modalCompanyId ? entries[`${modalCompanyId}_${selectedDate}`] : undefined
        }
      />

      <SuperAdminBrowsersModal
        isOpen={browsersModalOpen}
        onClose={() => setBrowsersModalOpen(false)}
        sessions={adminSessions}
        onSessionsChange={setAdminSessions}
      />
    </div>
  );
}
