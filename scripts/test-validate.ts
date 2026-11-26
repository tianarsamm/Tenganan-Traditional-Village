// Jalankan: npm run chatbot:test-validate
import { validateCommand, formatRupiah, type Validation } from "../lib/chatbot/validate";
import type { ProductLite } from "../lib/chatbot/match";
import type { ToolName } from "../lib/chatbot/examples";

const P: ProductLite[] = [
  { documentId: "a1", nama_id: "Kain Gringsing Merah", harga: 2000000 },
  { documentId: "b2", nama_id: "Kain Gringsing Hitam", harga: 3000000 },
  { documentId: "c3", nama_id: "Selendang Tenun Biru", harga: 350000 },
  { documentId: "d4", nama_id: "Kain Tenun Biru", harga: 750000 },
];

type Check = (v: Validation) => boolean;
type Case = { name: string; tool: ToolName; args: Record<string, unknown>; products?: ProductLite[]; check: Check };

const actionIs =
  (tool: string, targetId?: string): Check =>
  (v) =>
    v.ok && v.kind === "action" && v.action.tool === tool && (!targetId || ("target" in v.action && v.action.target.documentId === targetId));
const invalidWith =
  (text: string): Check =>
  (v) =>
    !v.ok && v.kind === "invalid" && v.message.includes(text);
const chooseIds =
  (reason: string, ids: string[]): Check =>
  (v) =>
    !v.ok && v.kind === "choose" && v.reason === reason && JSON.stringify(v.options.map((o) => o.documentId)) === JSON.stringify(ids);

const CASES: Case[] = [
  { name: "hapus nama persis", tool: "hapus_produk", args: { nama_produk: "kain gringsing merah" }, check: actionIs("hapus_produk", "a1") },
  { name: "hapus nama kurang spesifik -> pilih", tool: "hapus_produk", args: { nama_produk: "gringsing" }, check: chooseIds("ambiguous", ["a1", "b2"]) },
  { name: "hapus 'kain biru' -> hanya satu cocok", tool: "hapus_produk", args: { nama_produk: "kain biru" }, check: actionIs("hapus_produk", "d4") },
  { name: "hapus tidak ditemukan", tool: "hapus_produk", args: { nama_produk: "tas kulit" }, check: invalidWith("tidak ditemukan") },
  { name: "hapus tanpa nama", tool: "hapus_produk", args: {}, check: invalidWith("belum disebutkan") },
  { name: "hapus saat belum punya produk", tool: "hapus_produk", args: { nama_produk: "kain biru" }, products: [], check: invalidWith("belum memiliki produk") },
  { name: "hapus salah ketik -> saran", tool: "hapus_produk", args: { nama_produk: "gringsin merah" }, check: chooseIds("suggest", ["a1"]) },
  {
    name: "hapus produk ganda (draft+published) dihitung satu",
    tool: "hapus_produk",
    args: { nama_produk: "kain gringsing merah" },
    products: [P[0], { ...P[0] }, P[1]],
    check: actionIs("hapus_produk", "a1"),
  },
  { name: "ubah harga normal", tool: "ubah_produk", args: { nama_produk: "kain gringsing merah", harga: 1800000 }, check: (v) => actionIs("ubah_produk", "a1")(v) && v.ok === true && v.kind === "action" && v.action.summary.includes("dari Rp2.000.000 menjadi Rp1.800.000") },
  { name: "ubah harga sama dengan sekarang", tool: "ubah_produk", args: { nama_produk: "selendang biru", harga: 350000 }, check: invalidWith("sudah Rp350.000") },
  { name: "ubah harga: nama unik sebagian", tool: "ubah_produk", args: { nama_produk: "selendang", harga: 400000 }, check: actionIs("ubah_produk", "c3") },
  { name: "ubah harga terlalu kecil", tool: "ubah_produk", args: { nama_produk: "kain gringsing merah", harga: 1 }, check: invalidWith("terlalu kecil") },
  { name: "ubah harga terlalu besar (kelebihan nol)", tool: "ubah_produk", args: { nama_produk: "kain gringsing merah", harga: 1800000000 }, check: invalidWith("terlalu besar") },
  { name: "ubah harga bukan angka", tool: "ubah_produk", args: { nama_produk: "kain gringsing merah", harga: "murah" }, check: invalidWith("berupa angka") },
  { name: "ubah harga desimal ditolak", tool: "ubah_produk", args: { nama_produk: "kain gringsing merah", harga: 1800000.5 }, check: invalidWith("berupa angka") },
  { name: "ubah tanpa perubahan", tool: "ubah_produk", args: { nama_produk: "kain biru" }, check: invalidWith("Belum ada yang diubah") },
  { name: "ubah produk ambigu", tool: "ubah_produk", args: { nama_produk: "kain gringsing", harga: 500000 }, check: chooseIds("ambiguous", ["a1", "b2"]) },
  { name: "ubah produk salah ketik", tool: "ubah_produk", args: { nama_produk: "gringsin merah", harga: 500000 }, check: chooseIds("suggest", ["a1"]) },
  { name: "ubah produk tidak ada", tool: "ubah_produk", args: { nama_produk: "tas kulit", harga: 500000 }, check: invalidWith("tidak ditemukan") },
  { name: "ubah nama", tool: "ubah_produk", args: { nama_produk: "kain tenun biru", nama_baru: "kain tenun biru tua" }, check: (v) => v.ok === true && v.kind === "action" && v.action.tool === "ubah_produk" && v.action.params.nama_baru === "Kain Tenun Biru Tua" },
  { name: "ubah nama bentrok dengan produk lain", tool: "ubah_produk", args: { nama_produk: "kain tenun biru", nama_baru: "Selendang Tenun Biru" }, check: invalidWith("sudah dipakai") },
  { name: "tambah normal", tool: "tambah_produk", args: { nama: "kain baru", harga: 1000000 }, check: (v) => v.ok === true && v.kind === "action" && v.action.tool === "tambah_produk" && v.action.params.nama === "Kain Baru" && v.action.summary.includes("Rp1.000.000") },
  { name: "tambah harga string angka (dari model)", tool: "tambah_produk", args: { nama: "kain baru", harga: "1800000" }, check: (v) => v.ok === true && v.kind === "action" && v.action.tool === "tambah_produk" && v.action.params.harga === 1800000 },
  { name: "tambah nama sudah ada", tool: "tambah_produk", args: { nama: "kain gringsing merah", harga: 2000000 }, check: invalidWith("sudah ada") },
  { name: "tambah nama kosong", tool: "tambah_produk", args: { nama: "  ", harga: 1000 }, check: invalidWith("Nama produk belum") },
  { name: "tambah tanpa harga", tool: "tambah_produk", args: { nama: "kain baru" }, check: invalidWith("Harga produk belum") },
  { name: "tambah harga terlalu besar", tool: "tambah_produk", args: { nama: "kain baru", harga: 200000000 }, check: invalidWith("terlalu besar") },
  { name: "tambah nama terlalu panjang", tool: "tambah_produk", args: { nama: "k".repeat(101), harga: 1000 }, check: invalidWith("terlalu panjang") },
  { name: "tambah nama berisi karakter kontrol dibersihkan", tool: "tambah_produk", args: { nama: "kain\u0000 baru\n", harga: 1000 }, check: (v) => v.ok === true && v.kind === "action" && v.action.tool === "tambah_produk" && v.action.params.nama === "Kain Baru" },
  { name: "lihat semua", tool: "lihat_produk", args: {}, check: (v) => v.ok === true && v.kind === "list" && v.items.length === 4 },
  { name: "lihat kata kunci", tool: "lihat_produk", args: { kata_kunci: "biru" }, check: (v) => v.ok === true && v.kind === "list" && v.items.map((i) => i.documentId).join() === "c3,d4" },
  { name: "lihat tidak ada yang cocok", tool: "lihat_produk", args: { kata_kunci: "hijau" }, check: (v) => v.ok === true && v.kind === "list" && v.items.length === 0 && v.message.includes("Tidak ada") },
  { name: "lihat saat belum punya produk", tool: "lihat_produk", args: {}, products: [], check: (v) => v.ok === true && v.kind === "list" && v.message.includes("belum memiliki") },
];

let pass = 0;
for (const c of CASES) {
  const v = validateCommand(c.tool, c.args, c.products ?? P);
  const ok = c.check(v);
  if (ok) pass++;
  const brief = v.ok
    ? v.kind === "action"
      ? `AKSI: ${v.action.summary}`
      : `DAFTAR (${v.items.length}): ${v.message}`
    : v.kind === "choose"
      ? `PILIH (${v.reason}): ${v.options.map((o) => o.nama_id).join(" | ")}`
      : `TOLAK: ${v.message}`;
  console.log(`${ok ? "LULUS" : "GAGAL"} ${c.name}\n      ${brief.replace(/\n/g, " / ")}`);
}
console.log(`\nLulus ${pass}/${CASES.length}`);

const R: [number, string][] = [
  [1800000, "Rp1.800.000"],
  [350000, "Rp350.000"],
  [1500, "Rp1.500"],
  [100, "Rp100"],
];
let rp = 0;
for (const [n, want] of R) if (formatRupiah(n) === want) rp++;
console.log(`Format rupiah lulus ${rp}/${R.length}`);
if (pass !== CASES.length || rp !== R.length) process.exit(1);