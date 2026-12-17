/**
 * Kebijakan sesi login: batas idle dan id sesi untuk memisahkan riwayat
 * belajar antar sesi. Modul murni (tanpa DOM/localStorage) supaya bisa
 * dites dengan skrip standalone:
 *   npx tsx test-session-policy.ts
 */

// Sesi kedaluwarsa setelah 3 jam tanpa aktivitas pengguna.
export const SESSION_IDLE_MS = 3 * 60 * 60 * 1000;

export function isSessionIdleExpired(
  savedAt: number,
  now: number,
  idleMs: number = SESSION_IDLE_MS,
): boolean {
  if (!Number.isFinite(savedAt) || !Number.isFinite(now)) return false;
  return now - savedAt > idleMs;
}

/**
 * Buat id unik per sesi login. crypto.randomUUID dipakai bila tersedia
 * (lebih kuat); jika tidak, jatuh ke timestamp + nilai acak.
 */
export function generateSessionId(
  now: number = Date.now(),
  random: string = Math.random().toString(36).slice(2, 10),
): string {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (typeof uuid === "string" && uuid.length > 0) return uuid;
  } catch {
    // crypto.randomUUID tidak tersedia; pakai fallback di bawah.
  }
  return `sess-${now.toString(36)}-${random}`;
}

/**
 * Kunci notebook Study Coach. Mengandung id sesi login supaya percakapan
 * dan materi hanya terlihat pada sesi login yang sama, dan otomatis kosong
 * saat pengguna login ulang.
 */
export function buildStudyNotebookKey(
  userId: string | null | undefined,
  sessionId: string | null | undefined,
  taskId: string | null | undefined,
): string {
  const user = userId && userId.trim().length > 0 ? userId : "guest";
  const session =
    sessionId && sessionId.trim().length > 0 ? sessionId : "anon";
  const task = taskId && taskId.trim().length > 0 ? taskId : "none";
  return `${user}:${session}:${task}`;
}
