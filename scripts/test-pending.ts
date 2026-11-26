// Jalankan: npm run chatbot:test-pending
// Memakai kunci uji sendiri, tidak membaca .env.local.
process.env.CHATBOT_SECRET = "kunci-uji-chatbot-tidak-dipakai-produksi-0123456789";

import { sealPending, openPending, PENDING_TTL_SECONDS, type PendingPayload } from "../lib/chatbot/pending";

const KELUARGA_A = "sw5eovrb7seda7gwdo7g2qfi";
const KELUARGA_B = "keluargabbbbbbbbbbbbbbbbb";

const confirm: PendingPayload = {
  kind: "confirm",
  tool: "ubah_produk",
  target: { documentId: "nrkpk1tgz9rdxf7pb87rvcog", nama_id: "Kain Gringsing Merah", harga: 2000000 },
  params: { harga: 1800000 },
  summary: 'Ubah harga dari Rp2.000.000 menjadi Rp1.800.000 pada "Kain Gringsing Merah"?',
};

const choose: PendingPayload = {
  kind: "choose",
  tool: "hapus_produk",
  args: { nama_produk: "gringsing" },
  options: [
    { documentId: "a1", nama_id: "Kain Gringsing Merah" },
    { documentId: "b2", nama_id: "Kain Gringsing Hitam" },
  ],
};

const tambah: PendingPayload = {
  kind: "confirm",
  tool: "tambah_produk",
  params: { nama: "Kain Gringsing Hitam", harga: 3000000, deskripsi: "Tenun ikat dobel dengan pewarna alami" },
  summary: 'Tambah produk "Kain Gringsing Hitam" dengan harga Rp3.000.000?',
  terjemahan: { nama_en: "Black Gringsing Cloth", deskripsi_en: "Double ikat weaving with natural dyes" },
};

let pass = 0;
let total = 0;
function check(name: string, ok: boolean, detail = "") {
  total++;
  if (ok) pass++;
  console.log(`${ok ? "LULUS" : "GAGAL"} ${name}${detail ? " -> " + detail : ""}`);
}

const T0 = 1_700_000_000_000;

// 1. Bolak-balik
{
  const { token, id } = sealPending(confirm, KELUARGA_A, T0);
  const r = openPending(token, KELUARGA_A, T0 + 1000);
  check("aksi konfirmasi dapat dibuka kembali", r.ok && r.id === id && JSON.stringify(r.payload) === JSON.stringify(confirm));
}
{
  const { token } = sealPending(choose, KELUARGA_A, T0);
  const r = openPending(token, KELUARGA_A, T0 + 1000);
  check("daftar pilihan dapat dibuka kembali", r.ok && r.payload.kind === "choose" && r.payload.options.length === 2);
}
{
  const { token } = sealPending(tambah, KELUARGA_A, T0);
  const r = openPending(token, KELUARGA_A, T0 + 1000);
  check(
    "aksi tambah beserta terjemahan dapat dibuka kembali",
    r.ok && r.payload.kind === "confirm" && r.payload.terjemahan?.nama_en === "Black Gringsing Cloth"
  );
}

// 2. Terikat ke pemilik
{
  const { token } = sealPending(confirm, KELUARGA_A, T0);
  const r = openPending(token, KELUARGA_B, T0 + 1000);
  check("keluarga lain tidak bisa memakai token", !r.ok && r.reason === "wrong_owner");
}

// 3. Kedaluwarsa
{
  const { token } = sealPending(confirm, KELUARGA_A, T0);
  const dalam = openPending(token, KELUARGA_A, T0 + (PENDING_TTL_SECONDS - 1) * 1000);
  const luar = openPending(token, KELUARGA_A, T0 + (PENDING_TTL_SECONDS + 1) * 1000);
  check("masih berlaku sebelum batas waktu", dalam.ok);
  check("ditolak setelah batas waktu", !luar.ok && luar.reason === "expired");
}

// 4. Diubah atau rusak
{
  const { token } = sealPending(confirm, KELUARGA_A, T0);
  const i = Math.floor(token.length / 2);
  const rusak = token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
  const r = openPending(rusak, KELUARGA_A, T0 + 1000);
  check("token yang diubah satu karakter ditolak", !r.ok && r.reason === "invalid");
}
{
  const r1 = openPending("", KELUARGA_A, T0);
  const r2 = openPending("bukan-token", KELUARGA_A, T0);
  const r3 = openPending("A".repeat(200), KELUARGA_A, T0);
  check("token kosong atau sembarang ditolak", [r1, r2, r3].every((r) => !r.ok && r.reason === "invalid"));
}
{
  const { token } = sealPending(confirm, KELUARGA_A, T0);
  const dipotong = token.slice(0, token.length - 8);
  const r = openPending(dipotong, KELUARGA_A, T0 + 1000);
  check("token terpotong ditolak", !r.ok && r.reason === "invalid");
}

// 5. Kunci berbeda tidak bisa membuka
{
  const { token } = sealPending(confirm, KELUARGA_A, T0);
  const asli = process.env.CHATBOT_SECRET;
  process.env.CHATBOT_SECRET = "kunci-lain-yang-juga-panjang-sekali-9876543210";
  const r = openPending(token, KELUARGA_A, T0 + 1000);
  process.env.CHATBOT_SECRET = asli;
  check("token dari kunci lain ditolak", !r.ok && r.reason === "invalid");
}

// 6. Kunci wajib ada dan cukup panjang
{
  const asli = process.env.CHATBOT_SECRET;
  let kosongError = false;
  let pendekError = false;
  delete process.env.CHATBOT_SECRET;
  try {
    sealPending(confirm, KELUARGA_A, T0);
  } catch {
    kosongError = true;
  }
  process.env.CHATBOT_SECRET = "pendek";
  try {
    sealPending(confirm, KELUARGA_A, T0);
  } catch {
    pendekError = true;
  }
  process.env.CHATBOT_SECRET = asli;
  check("kunci kosong menimbulkan error konfigurasi", kosongError);
  check("kunci kurang dari 32 karakter menimbulkan error", pendekError);
}

// 7. Pengenal unik dan ukuran muat di cookie
{
  const a = sealPending(confirm, KELUARGA_A, T0);
  const b = sealPending(confirm, KELUARGA_A, T0);
  check("tiap token punya pengenal dan isi berbeda", a.id !== b.id && a.token !== b.token);
  const besar = sealPending(tambah, KELUARGA_A, T0).token.length;
  check("ukuran token masih jauh di bawah batas cookie 4096 byte", besar < 1500, `${besar} karakter`);
}

console.log(`\nLulus ${pass}/${total}`);
if (pass !== total) process.exit(1);