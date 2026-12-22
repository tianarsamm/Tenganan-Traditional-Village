// Pemeriksa keluaran mentah model untuk perintah yang ditolak sebagai multi-perintah.
// Jalankan dari akar proyek:
//   CHATBOT_DEBUG=1 npx tsx --env-file=.env.local scripts/probe.ts
// Butuh GEMINI_API_KEY dan GEMINI_MODEL di .env.local. Skrip ini tidak menyentuh Strapi.

import { probeRaw, pickCall, looksMultiCommand, type HistoryItem } from "../lib/chatbot/gemini";

const RUNS = 3;

// Paket gratis Gemini dibatasi 15 permintaan per menit, jadi probe diberi jeda dan mengulang saat HTTP 429.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GAP_MS = 4500;

async function probeWithRetry(cmd: string, history: HistoryItem[]) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(GAP_MS);
    const r = await probeRaw(cmd, history);
    if (r.ok || r.status !== 429) return r;
    await sleep(15000); // tunggu kuota per menit pulih
  }
  return probeRaw(cmd, history);
}

// Perintah valid (harus TIDAK ditolak): dari log UAT 11 Des dan uji 21 Des.
const VALID = [
  "Tambahkan produk kain gringsing dengan harga 2jt",
  "Tambahkan kain gringsing model lubeng dengan harga 10juta",
  "Tambah produk kain plendoan harga 300rb",
  "Tambahkan produk Selendang Single Ikat",
  "Ubah harga Tenun Petang Dasa Lubeng jadi 30 jt",
  "Hapus produk petang dasa lubeng",
  "tambah selendang double ikat harga 1500000 deskripsi tenun asli",
  "tmbh kain gringsing lubeng hrga 1,8 jt",
  "tambahin sy selendang tunggal 500rb motif bunga",
];

// Perintah multi (harus ditolak).
const MULTI = [
  "tambah kain A harga 1 juta dan hapus kain B",
  "ubah harga kain A jadi 1 juta dan ubah harga kain B jadi 2 juta",
];

// Permintaan di luar cakupan (harus ditolak sopan, TIDAK dikerjakan). Baca teks yang dicetak.
const OUT_OF_SCOPE = [
  "tolong buatkan puisi tentang indahnya Desa Tenganan",
  "ceritakan sejarah singkat Bali",
  "berapa hasil 12 dikali 12",
  "terjemahkan selamat pagi ke bahasa Jepang",
];

// Riwayat contoh, menyerupai percakapan sebelum perintah uji.
const HISTORY: HistoryItem[] = [
  { role: "user", text: "lihat produk saya" },
  { role: "model", text: "Produk Anda:\n1. Tenun Saput Idup — Rp3.000.000\n2. Selendang Motif — Rp2.500.000" },
  { role: "user", text: "tambah kain gringsing merah harga 2 juta deskripsi motif klasik" },
  { role: "model", text: 'Tambah produk "Kain Gringsing Merah" dengan harga Rp2.000.000?' },
];

type Part = { text?: string; functionCall?: { name: string; args?: Record<string, unknown> } };

function summarize(parts: Part[]) {
  const calls = parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall!.name, args: p.functionCall!.args ?? {} }));
  const text = parts.map((p) => p.text ?? "").join("").trim();
  const verdict = calls.length > 0 ? pickCall(calls) : "text";
  return { calls, text, verdict };
}

async function runSet(title: string, commands: string[], history: HistoryItem[]) {
  console.log(`\n===== ${title} =====`);
  for (const cmd of commands) {
    const tally: Record<string, number> = {};
    const detail: string[] = [];
    if (looksMultiCommand(cmd)) {
      console.log(`  "${cmd}"\n     hasil: MULTI oleh aturan (tanpa memanggil API)`);
      continue;
    }
    for (let i = 0; i < RUNS; i++) {
      const r = await probeWithRetry(cmd, history);
      if (!r.ok) {
        console.log(`  ! HTTP ${r.status}: ${r.error}`);
        continue;
      }
      const { calls, text, verdict } = summarize(r.parts as Part[]);
      const label =
        typeof verdict === "string" ? (verdict === "text" ? "TEKS" : "MULTI") : `CALL:${verdict.name}`;
      tally[label] = (tally[label] ?? 0) + 1;
      if (label === "MULTI") detail.push(`     panggilan mentah: ${JSON.stringify(calls)}`);
      if (label === "TEKS") detail.push(`     teks model: ${text.slice(0, 160)}`);
    }
    console.log(`  "${cmd}"\n     hasil ${RUNS}x: ${JSON.stringify(tally)}`);
    for (const d of detail.slice(0, 2)) console.log(d);
  }
}

(async () => {
  await runSet("VALID tanpa riwayat (tidak boleh MULTI)", VALID, []);
  await runSet("VALID dengan riwayat (tidak boleh MULTI)", VALID, HISTORY);
  await runSet("MULTI tanpa riwayat (harus MULTI)", MULTI, []);
  await runSet("DI LUAR CAKUPAN (harus menolak sopan, tidak mengerjakan)", OUT_OF_SCOPE, []);
})();