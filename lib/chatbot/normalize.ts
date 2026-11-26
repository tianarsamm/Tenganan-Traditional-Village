// Normalisasi teks perintah dan pembaca harga (rupiah).
// Dipakai oleh klasifikasi lokal dan nanti oleh validator.

const SLANG: Record<string, string> = {
  yg: "yang",
  dgn: "dengan",
  utk: "untuk",
  tlg: "tolong",
  tolongin: "tolong",
  jadiin: "jadikan",
  jdi: "jadi",
  liat: "lihat",
  lht: "lihat",
  tmbah: "tambah",
  nambah: "tambah",
  tambahin: "tambahkan",
  apus: "hapus",
  hpus: "hapus",
  hapusin: "hapus",
  gnti: "ganti",
  gantiin: "ganti",
  ubahin: "ubah",
  ngubah: "ubah",
  tampilin: "tampilkan",
  harganya: "harga",
  hrg: "harga",
  hrga: "harga",
  dagangan: "produk",
  jualan: "produk",
  barang: "produk",
  gak: "tidak",
  nggak: "tidak",
  ga: "tidak",
  enggak: "tidak",
  tdk: "tidak",
};

/** Huruf kecil, buang tanda baca, samakan singkatan umum. */
export function normalizeText(input: string): string {
  let s = input.toLowerCase();
  s = s.replace(/[“”‘’"'`]/g, " ");
  s = s.replace(/[^a-z0-9,.\s]/g, " ");
  // Titik atau koma hanya dipertahankan bila berada di antara dua angka (1.500.000 atau 1,8)
  s = s.replace(/(?<!\d)[.,]|[.,](?!\d)/g, " ");
  // "rp1.500.000" -> "rp 1.500.000"
  s = s.replace(/\brp(?=\d)/g, "rp ");
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => SLANG[t] ?? t)
    .join(" ");
}

export function tokenize(normalized: string): string[] {
  return normalized.split(/\s+/).filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Pembaca harga                                                       */
/* ------------------------------------------------------------------ */

const MIN_HARGA = 100;
const MAX_HARGA = 10_000_000_000;

function dec(s: string): number {
  return Number(s.replace(",", "."));
}

/**
 * Membaca satu harga dari teks yang sudah dinormalisasi.
 * Mengembalikan null bila tidak ada harga, atau bila ada lebih dari satu harga berbeda (ambigu).
 * Contoh: "2 juta", "1,8 juta", "1jt 800", "750rb", "350 ribu", "rp 1.500.000", "1500000"
 */
export function parsePrice(text: string): number | null {
  let t = ` ${text} `;
  // Buang ukuran agar tidak terbaca sebagai harga: 30x200 cm, 20 cm
  t = t.replace(/\b\d+\s*x\s*\d+(?:\s*(?:cm|m))?\b/g, " ");
  t = t.replace(/\b\d+(?:[.,]\d+)?\s*(?:cm|mm|meter)\b/g, " ");

  const groups: RegExp[] = [
    // 1 juta, 1,8 juta, 1jt 800 (800 dibaca ribuan), 2 juta 500 ribu
    /(\d+(?:[.,]\d+)?)\s*(?:juta|jt)\b(?:\s+(\d{2,3})\b(?:\s*(?:ribu|rb|k)\b)?)?/g,
    // 750rb, 350 ribu, 500k
    /(\d+(?:[.,]\d+)?)\s*(?:ribu|rb|k)\b/g,
    // rp 1.500.000
    /\brp\s*(\d{1,3}(?:\.\d{3})+|\d+)/g,
    // 1500000 atau 1.500.000
    /\b(\d{1,3}(?:\.\d{3})+|\d{4,10})\b/g,
  ];

  for (let g = 0; g < groups.length; g++) {
    const values: number[] = [];
    for (const m of t.matchAll(groups[g])) {
      let v: number;
      if (g === 0) v = Math.round(dec(m[1]) * 1_000_000) + (m[2] ? Number(m[2]) * 1000 : 0);
      else if (g === 1) v = Math.round(dec(m[1]) * 1000);
      else v = Number(m[1].replace(/\./g, ""));
      values.push(v);
    }
    if (values.length === 0) continue;
    const uniq = Array.from(new Set(values));
    if (uniq.length !== 1) return null;
    const v = uniq[0];
    return Number.isFinite(v) && v >= MIN_HARGA && v <= MAX_HARGA ? v : null;
  }
  return null;
}

/** Benar bila seluruh teks hanya berisi harga (tanpa kata lain, selain "rupiah" dan penutup sopan). */
export function isPriceOnly(text: string): boolean {
  const cleaned = text
    .replace(/\b(?:rupiah|perak|ya|dong|aja|saja|deh|ok|oke|tolong|mohon)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return false;
  const ok =
    /^(?:rp\s*)?\d+(?:[.,]\d+)*\s*(?:juta|jt|ribu|rb|k)?(?:\s+\d{2,3}(?:\s*(?:ribu|rb|k))?)?$/.test(cleaned);
  return ok && parsePrice(cleaned) !== null;
}

/** "kain gringsing merah" -> "Kain Gringsing Merah" */
export function titleCase(s: string): string {
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}