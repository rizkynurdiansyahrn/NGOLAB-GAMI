import React, { lazy, Suspense, useState, useRef } from 'react';
import { ArrowLeft, Trophy, X } from 'lucide-react';
import { dummyGames } from '../data/dummyData';

import { createGameSessionId, earnPoints } from '../lib/pointlab';
import { createOnceGuard } from '../lib/onceGuard';
import {
  capMessage,
  decideAward,
  gamePointsBudgetKey,
  parseBudget,
  recordAward,
  todayKey,
} from '../lib/gamePointsBudget';
import type { CapReason, GamePointsBudget } from '../lib/gamePointsBudget';
import { POINTS_PER_GAME_TARGET, getGameTarget, isTargetReached } from '../lib/gameTargets';

function readBudgetFromStorage(userId: string | null): GamePointsBudget {
  try {
    const raw = localStorage.getItem(gamePointsBudgetKey(userId));
    return parseBudget(raw ? JSON.parse(raw) : null, todayKey());
  } catch {
    return parseBudget(null, todayKey());
  }
}

function writeBudgetToStorage(userId: string | null, budget: GamePointsBudget): void {
  try {
    localStorage.setItem(gamePointsBudgetKey(userId), JSON.stringify(budget));
  } catch {
    // Mode privat: kuota hari ini tidak bertahan, game tetap bisa dimainkan.
  }
}

// Game dimuat terpisah (lazy) supaya bundel awal tetap ringan: hanya game
// yang benar-benar dimainkan yang diunduh pengguna.
interface GameComponentProps {
  onGameOver: (score: number) => void;
  onExit: () => void;
  onScoreChange: (score: number) => void;
}

const LAZY_GAMES: Record<string, React.LazyExoticComponent<React.ComponentType<GameComponentProps>>> = {
  'ngolab-burger': lazy(() => import('../games/NgolabBurger')),
  'ngolab-catch': lazy(() => import('../games/NgolabCatch')),
  'ngolab-traffic-escape': lazy(() => import('../games/NgolabTrafficEscape')),
  'ngolab-fitness-quiz': lazy(() => import('../games/NgolabFitnessQuiz')),
  'ngolab-memory': lazy(() => import('../games/NgolabMemory')),
  'ngolab-astro-drift': lazy(() => import('../games/NgolabAstroDrift')),
  'ngolab-beat-bounce': lazy(() => import('../games/NgolabBeatBounce')),
  'ngolab-neon-merge': lazy(() => import('../games/NgolabNeonMerge')),
  'ngolab-glow-trail': lazy(() => import('../games/NgolabGlowTrail')),
  'ngolab-sky-swipe': lazy(() => import('../games/NgolabSkySwipe')),
  'ngolab-neon-slither': lazy(() => import('../games/NgolabNeonSlither')),
};

function GameLoadingFallback() {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-black text-white">
      <span
        role="status"
        aria-label="Memuat game"
        className="h-10 w-10 animate-spin rounded-full border-3 border-white/20 border-t-[#FF5500]"
      />
      <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
        Memuat game...
      </p>
    </div>
  );
}

interface GameContainerMobileProps {
  userId: string | null;
  gameId: string;
  memberId?: string | null;
  accessToken?: string | null;
  onPointsEarned?: (points: number) => void;
  onClose: () => void;
}

export default function GameContainerMobile({ userId, gameId, memberId, accessToken, onPointsEarned, onClose }: GameContainerMobileProps) {
  const game = dummyGames.find(g => g.id === gameId);
  const target = getGameTarget(gameId);
  const [gameOverData, setGameOverData] = useState<{ score: number; points: number; sync: 'pending' | 'synced' | 'failed' | 'capped' | 'target'; capReason: CapReason | null;
    targetReached: boolean } | null>(null);
  const [replayKey, setReplayKey] = useState(0);

  const latestScoreRef = useRef(0);
  // Sesi hanya dinilai SATU KALI meski dipicu dari beberapa jalur (game over
  // alami, tombol keluar di dalam game, tombol close di header). Id sesi dibuat
  // sekali per game dan dipakai sebagai idempotencyKey earn.
  const sessionGuardRef = useRef(createOnceGuard(() => createGameSessionId(gameId, new Date())));
  const sessionGuard = sessionGuardRef.current;

  const handleScoreChange = (score: number) => {
    latestScoreRef.current = score;
  };

  // Sesi dinilai dari skor akhir (game over alami ATAU pemain close/keluar):
  // target game tercapai -> layak 10 poin (selama kuota harian tersisa),
  // target belum tercapai -> 0 poin.
  const finishSession = async (score: number) => {
    const sessionId = sessionGuard.claim();
    if (!sessionId) return; // sesi sudah dinilai dari jalur lain — jangan earn dua kali
    if (import.meta.env.DEV) console.log(`[${gameId}] Sesi berakhir. Skor akhir:`, score);

    const targetReached = isTargetReached(score, gameId);
    if (!targetReached) {
      setGameOverData({ score, points: 0, sync: 'target', capReason: null, targetReached });
      return;
    }

    // Batas poin harian (sisi aplikasi): maksimal 10 poin per game per hari,
    // maksimal 50 poin total per hari. Game TETAP bisa dimainkan tanpa poin
    // setelah limit tercapai.
    const description = `Menyelesaikan target ${game?.title || gameId} (${target.targetLabel})`;
    const budget = readBudgetFromStorage(userId);
    const decision = decideAward(budget, gameId, POINTS_PER_GAME_TARGET);

    if (decision.points <= 0) {
      setGameOverData({ score, points: 0, sync: 'capped', capReason: decision.reason, targetReached });
      return;
    }

    if (!memberId || !accessToken) {
      setGameOverData({ score, points: decision.points, sync: 'failed', capReason: null, targetReached });
      return;
    }

    // API resmi Loyalty Points (PointLab): POST /api/members/{id}/loyalty/points/earn
    setGameOverData({ score, points: decision.points, sync: 'pending', capReason: null, targetReached });
    try {
      const result = await earnPoints(memberId, accessToken, {
        points: decision.points,
        source: 'GAMIFICATION',
        referenceType: 'GAME_SESSION',
        referenceId: sessionId,
        description,
        idempotencyKey: sessionId,
      });
      // Kuota hanya dicatat setelah server mengonfirmasi, supaya kegagalan
      // jaringan tidak membakar kuota pengguna.
      writeBudgetToStorage(userId, recordAward(budget, gameId, decision.points));
      if (typeof result?.currentPoints === 'number') onPointsEarned?.(result.currentPoints);
      setGameOverData((prev) => (prev ? { ...prev, sync: 'synced' } : prev));
    } catch (err) {
      if (import.meta.env.DEV) console.warn("Gagal mengirim poin ke layanan loyalty:", err);
      setGameOverData((prev) => (prev ? { ...prev, sync: 'failed' } : prev));
    }
  };

  const handleGameOver = (score: number) => {
    void finishSession(score);
  };

  // Pemain menekan close/keluar dari dalam game: selalu kembali ke hub game
  const handleExit = () => {
    if (isTargetReached(latestScoreRef.current, gameId)) {
      void finishSession(latestScoreRef.current);
    }
    setGameOverData(null);
    onClose();
  };

  // Tombol kembali/close di header container: selalu kembali ke hub game
  const handleCloseRequest = () => {
    if (isTargetReached(latestScoreRef.current, gameId)) {
      void finishSession(latestScoreRef.current);
    }
    setGameOverData(null);
    onClose();
  };

  const renderGame = () => {
    const LazyGame = LAZY_GAMES[gameId];
    if (!LazyGame) {
      return <div className="text-white p-4">Game tidak ditemukan</div>;
    }
    return (
      <Suspense fallback={<GameLoadingFallback />}>
        <LazyGame onGameOver={handleGameOver} onExit={handleExit} onScoreChange={handleScoreChange} />
      </Suspense>
    );
  };

  if (!game) return null;

  return (
    <div className="fixed inset-0 z-[100] flex h-[100dvh] min-h-0 w-auto max-w-none flex-col overflow-hidden bg-black font-sans">
      {/* Top Header - Always highest z-index so back/close can always be clicked */}
      <div className="absolute top-0 left-0 right-0 h-20 bg-gradient-to-b from-black/80 to-transparent backdrop-blur-sm flex items-start justify-between px-4 pt-4 z-[120] pointer-events-none">
        
        <div className="flex items-center gap-3 pointer-events-auto">
          <button
            type="button"
            aria-label="Kembali ke halaman sebelumnya"
            title="Kembali ke Hub Game"
            onClick={handleCloseRequest}
            className="w-10 h-10 shrink-0 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center text-white hover:bg-white/20 transition-colors shadow-lg cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5 pointer-events-none" aria-hidden="true" />
          </button>
          <div className="w-12 h-12 rounded-xl bg-gray-900/80 overflow-hidden border border-white/10 p-0.5 shadow-lg backdrop-blur-md">
            <img src={game.thumbnail} alt={game.title} loading="lazy" className="w-full h-full object-cover rounded-[10px]" referrerPolicy="no-referrer" />
          </div>
          <div className="drop-shadow-md">
            <h3 className="font-bold text-white text-sm tracking-tight truncate w-20 sm:w-32">{game.title}</h3>
            <p className="text-[10px] text-gray-300 font-semibold tracking-widest uppercase">{game.category}</p>
            <p className="mt-0.5 text-[10px] font-bold text-[#ffd29a] drop-shadow-md">Target: {target.targetLabel} &rarr; 10 poin</p>
          </div>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <button 
            type="button"
            title="Keluar dari Game"
            onClick={handleCloseRequest}
            className="w-10 h-10 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center text-white hover:bg-white/20 transition-colors shadow-lg cursor-pointer"
          >
            <X className="w-5 h-5 pointer-events-none" />
          </button>
        </div>
      </div>

      {/* Game Content - Resetting key forces full remount on replay */}
      <div key={replayKey} className="absolute inset-x-0 bottom-0 top-20 overflow-hidden bg-black">
        {renderGame()}
      </div>

      {/* Game Over Modal (visual only) */}
      {gameOverData && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center overflow-hidden p-3 sm:p-6">
          <button
            type="button"
            aria-label="Tutup ringkasan permainan"
            className="absolute inset-0 cursor-default bg-[#1b130f]/75 backdrop-blur-md"
            onClick={() => setGameOverData(null)}
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="game-over-title"
            className="relative z-10 max-h-[90dvh] w-full max-w-3xl touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain rounded-[28px] border border-white/70 bg-[#fffaf1] p-5 text-[#3f2921] shadow-[0_28px_90px_rgba(0,0,0,0.38)] sm:rounded-[32px] sm:p-8"
          >
            <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#ffe2b2]/70 blur-2xl" />
            <div className="relative">
              <div className="flex items-start gap-4 sm:gap-5">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[20px] bg-gradient-to-br from-[#ffc54f] to-[#f47a32] text-white shadow-[0_10px_25px_rgba(222,111,43,0.28)] sm:h-[72px] sm:w-[72px] sm:rounded-[24px]">
                  <Trophy className="h-7 w-7 sm:h-9 sm:w-9" strokeWidth={2.4} aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="mb-1 inline-flex rounded-full bg-[#f4ead6] px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#9a603d]">
                    RINGKASAN PERMAINAN
                  </div>
                  <h2 id="game-over-title" className="text-xl font-black leading-tight tracking-tight text-[#39251e] sm:text-3xl">
                    Permainan selesai!
                  </h2>
                  <p className="mt-1.5 text-xs leading-5 text-[#806957] sm:text-sm sm:leading-6">
                    Terima kasih telah bermain <span className="font-extrabold text-[#51392b]">{game?.title}</span>. Ini hasil permainanmu.
                  </p>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2.5 sm:mt-6 sm:gap-3.5">
                <div className="rounded-2xl border border-[#f2e3cd] bg-white/80 p-3.5 sm:p-4">
                  <p className="text-[9px] font-extrabold uppercase tracking-wider text-[#9a7d67] sm:text-[10px] sm:tracking-[0.12em]">Skor akhir</p>
                  <p className="mt-1 text-2xl font-black tabular-nums tracking-tight text-[#39251e] sm:text-3xl">{gameOverData.score.toLocaleString()}</p>
                </div>
                <div className="rounded-2xl border border-[#f4d9bd] bg-[#fff0dc] p-3.5 sm:p-4">
                  <p className="text-[9px] font-extrabold uppercase tracking-wider text-[#a46e43] sm:text-[10px] sm:tracking-[0.12em]">Poin didapat</p>
                  <p className="mt-1 text-2xl font-black tabular-nums tracking-tight text-[#ed6b16] sm:text-3xl">+{gameOverData.points.toLocaleString()} <span className="text-sm sm:text-base">PT</span></p>
                </div>
              </div>

              <p className="mt-3 text-[11px] font-bold text-[#8a6a4b]">
                Target game: {target.targetLabel} (skor {target.targetScore}) &mdash; {gameOverData.targetReached ? 'tercapai' : 'belum tercapai'}
              </p>

              {gameOverData.sync !== 'synced' && (
                <p role="status" className="mt-3 rounded-2xl border border-[#e8d9c2] bg-[#fdf6ea] px-4 py-2.5 text-xs font-bold text-[#8a6a4b]">
                  {gameOverData.sync === 'pending'
                    ? 'Menyinkronkan poin ke sistem...'
                    : gameOverData.sync === 'target'
                      ? 'Target game ini belum tercapai, jadi belum ada poin. Main lagi dan capai targetnya!'
                      : gameOverData.sync === 'capped'
                        ? capMessage(gameOverData.capReason ?? 'game')
                        : 'Poin belum tercatat oleh sistem. Silakan coba lagi nanti.'}
                </p>
              )}

              <div className="mt-5 flex flex-col gap-2.5 sm:mt-6">
                <button
                  type="button"
                  onClick={() => {
                    setGameOverData(null);
                    setReplayKey(prev => prev + 1);
                    latestScoreRef.current = 0;
                  }}
                  className="min-h-12 rounded-2xl bg-gradient-to-r from-[#ff9c24] to-[#f47717] px-5 py-3 text-sm font-extrabold text-[#2f2118] shadow-[0_7px_18px_rgba(225,113,25,0.2)] transition hover:brightness-105 active:scale-[0.98]"
                >
                  Main Lagi
                </button>
                <button
                  type="button"
                  onClick={() => { setGameOverData(null); onClose(); }}
                  className="min-h-12 rounded-2xl bg-gradient-to-r from-[#ff9c24] to-[#f47717] px-5 py-3 text-sm font-extrabold text-[#2f2118] shadow-[0_7px_18px_rgba(225,113,25,0.2)] transition hover:brightness-105 active:scale-[0.98]"
                >
                  Kembali
                </button>
              </div>

              <div className="mt-6 border-t border-[#eadfD1] pt-5 sm:mt-7 sm:pt-6">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-extrabold text-[#4a3328] sm:text-base">Lanjut main yuk</h3>
                  <span className="text-[10px] font-semibold text-[#a28a75]">Pilihan game</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-3 sm:gap-3">
                  {dummyGames.slice(0, 3).map((suggestedGame) => (
                    <div key={suggestedGame.id} className="group overflow-hidden rounded-2xl border border-[#eee1d1] bg-white/80 p-2 transition hover:-translate-y-0.5 hover:shadow-[0_8px_22px_rgba(94,57,35,0.1)]">
                      <img
                        src={suggestedGame.thumbnail}
                        alt={suggestedGame.title}
                        className="h-[72px] w-full rounded-xl object-cover sm:h-[82px]"
                        referrerPolicy="no-referrer"
                      />
                      <div className="px-1 pb-0.5 pt-2 text-center text-[10px] font-extrabold leading-4 text-[#563b2d] sm:text-[11px]">
                        {suggestedGame.title}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
