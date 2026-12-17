// Uji kebijakan sesi login (batas idle, id sesi, kunci notebook).
// Jalankan dari root repo: npx tsx test-session-policy.ts
import {
  SESSION_IDLE_MS,
  isSessionIdleExpired,
  generateSessionId,
  buildStudyNotebookKey,
} from "./src/lib/sessionPolicy";

let passed = 0;
let failed = 0;

function check(label: string, condition: boolean, detail?: unknown) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label}${detail === undefined ? "" : ` -> ${JSON.stringify(detail)}`}`);
  }
}

// Batas idle = 3 jam.
check("batas idle = 3 jam (ms)", SESSION_IDLE_MS === 3 * 60 * 60 * 1000, SESSION_IDLE_MS);

// isSessionIdleExpired
check("tepat di batas belum kedaluwarsa", !isSessionIdleExpired(0, SESSION_IDLE_MS));
check("satu ms melewati batas -> kedaluwarsa", isSessionIdleExpired(0, SESSION_IDLE_MS + 1));
check("aktivitas 1 detik lalu -> masih aktif", !isSessionIdleExpired(Date.now() - 1000, Date.now()));
check("savedAt NaN -> tidak kedaluwarsa (defensif)", !isSessionIdleExpired(Number.NaN, Date.now()));
check("now NaN -> tidak kedaluwarsa (defensif)", !isSessionIdleExpired(0, Number.NaN));
check("idleMs kustom dipakai", isSessionIdleExpired(1000, 2001, 1000));

// generateSessionId
const id1 = generateSessionId();
const id2 = generateSessionId();
check("id sesi tidak kosong", id1.length > 0 && id2.length > 0);
check("id sesi berbeda antar pemanggilan", id1 !== id2);

// buildStudyNotebookKey
check("userId+sessionId+taskId digabung", buildStudyNotebookKey("u1", "s1", "t1") === "u1:s1:t1");
check("userId null -> guest", buildStudyNotebookKey(null, "s1", "t1") === "guest:s1:t1");
check("userId kosong -> guest", buildStudyNotebookKey("", "s1", "t1") === "guest:s1:t1");
check("sessionId null -> anon", buildStudyNotebookKey("u1", null, "t1") === "u1:anon:t1");
check("taskId null -> none", buildStudyNotebookKey("u1", "s1", null) === "u1:s1:none");
check("kunci beda antar sesi (sessionId beda)", buildStudyNotebookKey("u1", "s1", "t1") !== buildStudyNotebookKey("u1", "s2", "t1"));
check("kunci sama dalam sesi sama", buildStudyNotebookKey("u1", "s1", "t1") === buildStudyNotebookKey("u1", "s1", "t1"));

console.log(`\nTotal: ${passed} lulus, ${failed} gagal`);
if (failed > 0) process.exit(1);
