import type { AuthSession } from "./userProfile";
import {
  SESSION_IDLE_MS,
  generateSessionId,
  isSessionIdleExpired,
} from "./sessionPolicy";

/**
 * Penyimpanan sesi login di browser agar pengguna tidak perlu login ulang
 * setiap halaman dimuat ulang (refresh) atau aplikasi dibuka kembali.
 * Token yang sama tetap dikirim ke API seperti biasa setelah dipulihkan.
 *
 * Sesi bersifat IDLE: batas waktu dihitung dari aktivitas terakhir, bukan
 * dari waktu login. Jika pengguna tidak menyentuh aplikasi melebihi batas
 * idle, sesi dihapus otomatis dan pengguna harus login lagi.
 */

const STORAGE_KEY = "ngolab.session.v1";

interface StoredSession extends AuthSession {
  savedAt: number;
  // Id unik per login. Stabil selama sesi (refresh tidak mengubahnya) sehingga
  // riwayat Study Coach tetap tersambung, tetapi berubah pada login berikutnya
  // supaya percakapan dan materi lama tidak bocor ke sesi baru.
  sessionId: string;
}

function storage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    // Mode privat sebagian browser melempar error saat menulis.
    const probeKey = `${STORAGE_KEY}.probe`;
    window.localStorage.setItem(probeKey, "1");
    window.localStorage.removeItem(probeKey);
    return window.localStorage;
  } catch {
    return null;
  }
}

function isValidSession(value: unknown): value is StoredSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<StoredSession>;
  return (
    typeof session.token === "string" &&
    session.token.trim().length > 0 &&
    !!session.user &&
    typeof session.user === "object" &&
    typeof (session.user as { id?: unknown }).id === "string" &&
    (session.user as { id: string }).id.trim().length > 0 &&
    Number.isFinite(session.savedAt) &&
    typeof session.sessionId === "string" &&
    session.sessionId.trim().length > 0
  );
}

function readStoredSession(): StoredSession | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isValidSession(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveAuthSession(session: AuthSession): void {
  const store = storage();
  if (!store) return;
  try {
    const stored: StoredSession = {
      ...session,
      savedAt: Date.now(),
      sessionId: generateSessionId(),
    };
    store.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Penyimpanan penuh atau ditolak browser; sesi tetap berjalan di memori.
  }
}

/**
 * Perbarui waktu aktivitas terakhir tanpa mengubah identitas sesi.
 * Dipanggil saat ada interaksi pengguna supaya sesi tidak kedaluwarsa
 * selama aplikasi benar-benar dipakai.
 */
export function touchAuthSession(): void {
  const store = storage();
  if (!store) return;
  try {
    const parsed = readStoredSession();
    if (!parsed) return;
    store.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...parsed, savedAt: Date.now() }),
    );
  } catch {
    // Abaikan kegagalan penyimpanan; pemeriksaan idle tetap berjalan.
  }
}

/** Id sesi login saat ini, atau null bila tidak ada sesi valid. */
export function getAuthSessionId(): string | null {
  const parsed = readStoredSession();
  return parsed ? parsed.sessionId : null;
}

/** Apakah sesi tersimpan sudah melewati batas idle (harus logout)? */
export function isAuthSessionExpired(now: number = Date.now()): boolean {
  const store = storage();
  if (!store) return false;
  let raw: string | null = null;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isValidSession(parsed)) return true;
    return isSessionIdleExpired(parsed.savedAt, now);
  } catch {
    return false;
  }
}

export function loadAuthSession(): AuthSession | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isValidSession(parsed)) {
      store.removeItem(STORAGE_KEY);
      return null;
    }
    if (isSessionIdleExpired(parsed.savedAt, Date.now())) {
      store.removeItem(STORAGE_KEY);
      return null;
    }
    return { user: parsed.user, token: parsed.token };
  } catch {
    return null;
  }
}

export function clearAuthSession(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(STORAGE_KEY);
  } catch {
    // Tidak ada yang perlu ditangani bila penghapusan gagal.
  }
}
