/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import LandingPage from './pages/LandingPage';
import MobileLogin from './pages/MobileLogin';
import MobileAppLayout from './pages/MobileAppLayout';
import GameContainerMobile from './pages/GameContainerMobile';
import type { AppUser } from './data/appData';
import { API_BASE_URL } from './lib/api';
import { normalizeUserProfile } from './lib/userProfile';
import {
  redirectToPointLabAuth,
  extractTokenFromLocationHash,
} from './lib/pointlabSso';
import {
  loadAuthSession,
  saveAuthSession,
  clearAuthSession,
  touchAuthSession,
  isAuthSessionExpired,
} from './lib/authSession';

type MobileAppState = 'landing' | 'login' | 'hub' | 'playing';

function consumeSsoTokenFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromHash = extractTokenFromLocationHash(window.location.hash);
    const searchParams = new URLSearchParams(window.location.search);
    const fromSearch = (
      searchParams.get('token') ||
      searchParams.get('sso_token') ||
      ''
    ).trim();
    const token = fromHash || fromSearch || null;
    if (!token) return null;

    searchParams.delete('token');
    searchParams.delete('sso_token');
    const cleanSearch = searchParams.toString();
    const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
    window.history.replaceState({}, document.title, cleanUrl);
    return token;
  } catch {
    return null;
  }
}

// Pulihkan sesi tersimpan sekali saat aplikasi dimuat agar refresh tidak
// mengembalikan pengguna ke halaman login.
const restoredSession = loadAuthSession();
const initialSsoToken = consumeSsoTokenFromLocation();

export default function App() {
  const [state, setState] = useState<MobileAppState>(
    restoredSession ? 'hub' : 'landing',
  );
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [activeGame, setActiveGame] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(
    restoredSession?.user ?? null,
  );
  const [authToken, setAuthToken] = useState<string | null>(
    initialSsoToken ?? restoredSession?.token ?? null,
  );
  const [ssoPending, setSsoPending] = useState<boolean>(Boolean(initialSsoToken));

  useEffect(() => {
    if (!initialSsoToken) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/users/profile`, {
          cache: 'no-store',
          headers: { Authorization: `Bearer ${initialSsoToken}` },
        });
        if (!res.ok) throw new Error(`SSO profile status ${res.status}`);
        const data = await res.json();
        const rawUser = data?.user ?? data;
        if (!rawUser?.id || cancelled) return;
        const normalized = normalizeUserProfile(rawUser);
        saveAuthSession({ user: normalized, token: initialSsoToken });
        setCurrentUser(normalized);
        setAuthToken(initialSsoToken);
        setState('hub');
      } catch (err) {
        console.warn('Gagal memulihkan sesi SSO dari PointLab:', err);
      } finally {
        if (!cancelled) setSsoPending(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-logout saat pengguna idle melebihi batas sesi (3 jam tanpa aktivitas).
  useEffect(() => {
    if (!currentUser) return;
    let lastTouch = 0;
    const recordActivity = () => {
      const now = Date.now();
      // Throttle penulisan: cukup catat aktivitas tiap 30 detik.
      if (now - lastTouch < 30_000) return;
      lastTouch = now;
      touchAuthSession();
    };
    const events: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "scroll",
      "mousemove",
      "touchstart",
    ];
    events.forEach((event) =>
      window.addEventListener(event, recordActivity, { passive: true }),
    );
    const logoutIfIdle = () => {
      if (!isAuthSessionExpired()) return;
      clearAuthSession();
      setCurrentUser(null);
      setAuthToken(null);
      setState("landing");
    };
    const timer = window.setInterval(logoutIfIdle, 60_000);
    document.addEventListener("visibilitychange", logoutIfIdle);
    return () => {
      events.forEach((event) =>
        window.removeEventListener(event, recordActivity),
      );
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", logoutIfIdle);
    };
  }, [currentUser]);

  // Transitions
  const toLanding = () => setState('landing');
  const toLogin = () => setState('login');
  const toHub = () => setState('hub');

  const openAuth = (tab: 'login' | 'register') => {
    // Pengguna langsung diarahkan ke portal login/register resmi PointLab
    redirectToPointLabAuth(tab);
  };
  
  const startGame = (gameId: string) => {
    // Aturan bisnis: hanya member aktif yang dapat memainkan fitur mini game
    if (!currentUser) {
      redirectToPointLabAuth('login');
      return;
    }
    setActiveGame(gameId);
    setState('playing');
  };

  const closeGame = () => {
    setActiveGame(null);
    setState('hub');
  };

  if (ssoPending && !currentUser) {
    return (
      <div className="min-h-screen w-full bg-[#FAF9F6] flex items-center justify-center p-6">
        <div role="status" className="rounded-3xl bg-white border border-slate-200 px-6 py-5 shadow-lg text-sm font-bold text-slate-700">
          Menghubungkan sesi akun dari PointLab...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#FAF9F6] flex justify-center selection:bg-[#D97706]/30 selection:text-slate-900">
      <AnimatePresence mode="wait">
        {state === 'landing' && !currentUser && (
          <motion.div
            className="w-full"
            key="landing"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <LandingPage onOpenAuth={openAuth} />
          </motion.div>
        )}

        {state === 'login' && (
          <motion.div 
            className="w-full flex justify-center"
            key="login"
            initial={{ y: 20, opacity: 0 }} 
            animate={{ y: 0, opacity: 1 }} 
            exit={{ y: -20, opacity: 0 }}
          >
            <MobileLogin 
              initialTab={authTab}
              onBackHome={toLanding}
              onLogin={(session) => {
                if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
                  document.activeElement.blur();
                }
                saveAuthSession(session);
                setCurrentUser(session.user);
                setAuthToken(session.token);
                toHub();
              }} 
            />
          </motion.div>
        )}

        {/* Keep the hub mounted behind games so the study timer and activity tracking keep running. */}
        {state !== 'login' && state !== 'landing' && currentUser && (
          <motion.div 
            className="w-full flex justify-center"
            key="hub"
            initial={{ scale: 1.05, opacity: 0 }} 
            animate={{ scale: 1, opacity: 1 }} 
            exit={{ scale: 0.95, opacity: 0 }}
          >
            <MobileAppLayout 
              key={currentUser.id}
              initialUser={currentUser}
              accessToken={authToken}
              onLogout={() => {
                clearAuthSession();
                setCurrentUser(null);
                setAuthToken(null);
                toLanding();
              }}
              onPlay={startGame}
            />
          </motion.div>
        )}

      </AnimatePresence>

      <AnimatePresence>
        {state === 'playing' && activeGame && (
          <motion.div 
            className="w-full flex justify-center absolute inset-0 z-50"
            key="playing"
            initial={{ y: "100%" }} 
            animate={{ y: 0 }} 
            transition={{ type: "spring", damping: 25, stiffness: 200 }}
            exit={{ y: "100%" }}
          >
            <GameContainerMobile 
              userId={currentUser?.id ?? null}
              gameId={activeGame}
              memberId={currentUser?.memberId ?? null}
              accessToken={authToken}
              onPointsEarned={(points) => setCurrentUser((previous) => (previous ? { ...previous, points, pointsAvailable: true } : previous))}
              onClose={closeGame} 
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
