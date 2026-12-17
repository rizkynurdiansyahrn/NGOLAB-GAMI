// Uji murni (tanpa network) untuk pemetaan sitasi KMS -> sumber aktif pengguna.
// Jalankan: node --test tests/kms-citations.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { buildKmsCitations } from "../server/kms-study-client.mjs";

const active = [
  {
    id: "src-a",
    name: "ANALISIS SERTA EVALUASI DARI PERBANDINGAN PENGELOLAAN SAMPAH KANTIN.pdf",
    sections: [{ text: "Pengelolaan sampah kantin asrama putra dan putri menghasilkan data perbandingan volume harian yang berbeda signifikan." }],
    enabled: true,
  },
  {
    id: "src-b",
    name: "Catatan Kuliah",
    sections: [{ text: "Catatan kedua berisi ringkasan materi." }],
    enabled: false,
  },
];

test("buildKmsCitations: sumber KMS cocok by id memakai id sumber aktif", () => {
  const citations = buildKmsCitations(
    [{ document_id: "src-a", document_name: "ANALISIS SERTA EVALUASI DARI PERBANDINGAN PENGELOLAAN SAMPAH KANTIN.pdf", page: 2 }],
    active,
  );
  assert.equal(citations.length, 1);
  assert.equal(citations[0].sourceId, "src-a");
  assert.equal(citations[0].location, "Halaman 2");
});

test("buildKmsCitations: sumber KMS TIDAK cocok dialihkan ke sumber aktif, bukan document_id KMS", () => {
  const citations = buildKmsCitations(
    [{ document_id: "kms-doc-999", document_name: "Dokumen Lain", page: 1 }],
    active,
  );
  assert.equal(citations.length, 1);
  assert.equal(citations[0].sourceId, "src-a"); // primarySource, bukan kms-doc-999
  assert.equal(citations[0].sourceName, "ANALISIS SERTA EVALUASI DARI PERBANDINGAN PENGELOLAAN SAMPAH KANTIN.pdf");
});

test("buildKmsCitations: cocok by nama (normalisasi en-dash & ekstensi)", () => {
  const citations = buildKmsCitations(
    [{ document_id: "apa-saja", document_name: "ANALISIS SERTA EVALUASI DARI PERBANDINGAN PENGELOLAAN SAMPAH KANTIN.pdf" }],
    active,
  );
  assert.equal(citations.length, 1);
  assert.equal(citations[0].sourceId, "src-a");
});

test("buildKmsCitations: KMS sources kosong -> 1 fallback citation ke sumber aktif", () => {
  const citations = buildKmsCitations([], active);
  assert.equal(citations.length, 1);
  assert.equal(citations[0].sourceId, "src-a");
  assert.ok(citations[0].quote.length >= 12);
});

test("buildKmsCitations: tanpa sumber aktif -> citations kosong", () => {
  const citations = buildKmsCitations([{ document_id: "kms-doc-1", document_name: "X" }], []);
  assert.equal(citations.length, 0);
});

test("buildKmsCitations: setiap rujukan punya sourceId/sourceName/location/quote & menunjuk sumber aktif", () => {
  const citations = buildKmsCitations(
    [
      { document_id: "src-a", document_name: "ANALISIS SERTA EVALUASI DARI PERBANDINGAN PENGELOLAAN SAMPAH KANTIN.pdf", page: 1 },
      { document_id: "kms-doc-77", document_name: "Dokumen Tak Dikenal", chunk_id: "c3" },
    ],
    active,
  );
  assert.equal(citations.length, 2);
  for (const citation of citations) {
    assert.ok(citation.sourceId);
    assert.ok(citation.sourceName);
    assert.ok(citation.location);
    assert.ok(typeof citation.quote === "string" && citation.quote.length > 0);
  }
  // Yang tidak cocok tetap menunjuk sumber aktif, bukan document_id KMS.
  const ids = citations.map((citation) => citation.sourceId);
  assert.ok(ids.includes("src-a"));
  assert.ok(!ids.includes("kms-doc-77"));
  assert.ok(!ids.includes("kms-doc-999"));
});
