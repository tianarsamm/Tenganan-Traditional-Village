// Validator: memeriksa usulan perintah (dari klasifikasi lokal ATAU dari model) sebelum ada konfirmasi.
// Dua jalur itu bermuara ke fungsi yang sama, sehingga aturan validasinya tidak bisa berbeda.
// Fungsi ini murni (tidak memanggil jaringan). Daftar produk keluarga diberikan dari luar.

import { matchProduct, uniqueProducts, type ProductLite } from "./match";
import { normalizeText, tokenize, titleCase } from "./normalize";
import type { ToolName } from "./examples";

export const HARGA_MIN = 100;
export const HARGA_MAX = 100_000_000; // pelindung salah ketik (kelebihan nol); sesuaikan bila perlu
export const NAMA_MAX = 100;
export const DESKRIPSI_MAX = 500;

export type Action =
  | { tool: "tambah_produk"; params: { nama: string; deskripsi?: string; harga: number }; summary: string }
  | {
      tool: "ubah_produk";
      target: ProductLite;
      params: { harga?: number; nama_baru?: string; deskripsi_baru?: string };
      summary: string;
    }
  | { tool: "hapus_produk"; target: ProductLite; summary: string };

export type Validation =
  | { ok: true; kind: "action"; action: Action }
  | { ok: true; kind: "list"; items: ProductLite[]; message: string }
  | { ok: false; kind: "choose"; reason: "ambiguous" | "suggest"; message: string; options: ProductLite[] }
  | { ok: false; kind: "invalid"; message: string };

/** 1800000 -> "Rp1.800.000" */
export function formatRupiah(n: number): string {
  return "Rp" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/* ---------------- pembersih nilai dari sumber yang tidak dipercaya ---------------- */

function cleanText(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s || undefined;
}

/** Terima angka bulat atau string angka bulat. Selain itu dianggap tidak valid. */
function toInt(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return Number.isInteger(v) ? v : undefined;
  if (typeof v === "string" && /^\d{1,12}$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

function hargaError(v: unknown): string | null {
  const n = toInt(v);
  if (n === undefined) return "Harga harus berupa angka, misalnya 1.500.000.";
  if (n < HARGA_MIN) return `Harga terlalu kecil (${formatRupiah(n)}). Periksa kembali.`;
  if (n > HARGA_MAX) return `Harga terlalu besar (${formatRupiah(n)}). Periksa kembali angkanya.`;
  return null;
}

function sameName(a: string, b: string): boolean {
  return tokenize(normalizeText(a)).join(" ") === tokenize(normalizeText(b)).join(" ");
}

function numbered(options: ProductLite[]): string {
  return options.map((p, i) => `${i + 1}. ${p.nama_id} (${formatRupiah(p.harga)})`).join("\n");
}

function chooseFor(
  m: { status: "ambiguous" | "suggest"; candidates: ProductLite[] },
  verb: string
): Validation {
  if (m.status === "suggest") {
    const one = m.candidates.length === 1;
    return {
      ok: false,
      kind: "choose",
      reason: "suggest",
      options: m.candidates,
      message: one
        ? `Nama itu mirip dengan "${m.candidates[0].nama_id}". Apakah itu produk yang ingin Anda ${verb}?`
        : `Nama itu mirip dengan beberapa produk. Pilih produk yang ingin Anda ${verb}:\n${numbered(m.candidates)}`,
    };
  }
  return {
    ok: false,
    kind: "choose",
    reason: "ambiguous",
    options: m.candidates,
    message: `Ada beberapa produk yang cocok. Pilih produk yang ingin Anda ${verb}:\n${numbered(m.candidates)}`,
  };
}

/* ---------------- validasi per fungsi ---------------- */

export function validateCommand(
  tool: ToolName,
  rawArgs: Record<string, unknown>,
  productsRaw: ProductLite[]
): Validation {
  const products = uniqueProducts(productsRaw);
  const args = rawArgs ?? {};

  switch (tool) {
    case "lihat_produk": {
      const kw = cleanText(args.kata_kunci);
      const tokens = kw ? tokenize(normalizeText(kw)).filter((t) => t !== "produk") : [];
      const items = tokens.length
        ? products.filter((p) => {
            const pt = tokenize(normalizeText(p.nama_id));
            return tokens.every((t) => pt.includes(t));
          })
        : products;
      if (products.length === 0) {
        return { ok: true, kind: "list", items: [], message: "Anda belum memiliki produk." };
      }
      if (items.length === 0) {
        return { ok: true, kind: "list", items: [], message: `Tidak ada produk yang cocok dengan "${kw}".` };
      }
      return {
        ok: true,
        kind: "list",
        items,
        message: kw ? `Produk yang cocok dengan "${kw}":` : "Produk Anda:",
      };
    }

    case "tambah_produk": {
      const nama = cleanText(args.nama);
      if (!nama) return { ok: false, kind: "invalid", message: "Nama produk belum disebutkan." };
      if (nama.length > NAMA_MAX) {
        return { ok: false, kind: "invalid", message: `Nama produk terlalu panjang (maksimal ${NAMA_MAX} huruf).` };
      }
      if (args.harga === undefined || args.harga === null) {
        return { ok: false, kind: "invalid", message: "Harga produk belum disebutkan." };
      }
      const he = hargaError(args.harga);
      if (he) return { ok: false, kind: "invalid", message: he };
      const harga = toInt(args.harga)!;

      const deskripsi = cleanText(args.deskripsi);
      if (deskripsi && deskripsi.length > DESKRIPSI_MAX) {
        return { ok: false, kind: "invalid", message: `Deskripsi terlalu panjang (maksimal ${DESKRIPSI_MAX} huruf).` };
      }
      const dup = products.find((p) => sameName(p.nama_id, nama));
      if (dup) {
        return {
          ok: false,
          kind: "invalid",
          message: `Produk "${dup.nama_id}" sudah ada. Gunakan nama lain, atau minta ubah harganya.`,
        };
      }
      const finalName = titleCase(nama);
      return {
        ok: true,
        kind: "action",
        action: {
          tool: "tambah_produk",
          params: { nama: finalName, harga, ...(deskripsi ? { deskripsi } : {}) },
          summary: `Tambah produk "${finalName}" dengan harga ${formatRupiah(harga)}?`,
        },
      };
    }

    case "ubah_produk": {
      const nama = cleanText(args.nama_produk);
      if (!nama) return { ok: false, kind: "invalid", message: "Produk yang ingin diubah belum disebutkan." };

      const hasHarga = args.harga !== undefined && args.harga !== null;
      const namaBaru = cleanText(args.nama_baru);
      const deskBaru = cleanText(args.deskripsi_baru);
      if (!hasHarga && !namaBaru && !deskBaru) {
        return { ok: false, kind: "invalid", message: "Belum ada yang diubah. Sebutkan harga, nama, atau deskripsi baru." };
      }
      if (hasHarga) {
        const he = hargaError(args.harga);
        if (he) return { ok: false, kind: "invalid", message: he };
      }
      if (namaBaru && namaBaru.length > NAMA_MAX) {
        return { ok: false, kind: "invalid", message: `Nama baru terlalu panjang (maksimal ${NAMA_MAX} huruf).` };
      }
      if (deskBaru && deskBaru.length > DESKRIPSI_MAX) {
        return { ok: false, kind: "invalid", message: `Deskripsi terlalu panjang (maksimal ${DESKRIPSI_MAX} huruf).` };
      }

      if (products.length === 0) return { ok: false, kind: "invalid", message: "Anda belum memiliki produk." };
      const m = matchProduct(nama, products);
      if (m.status === "not_found") {
        return { ok: false, kind: "invalid", message: `Produk "${nama}" tidak ditemukan di daftar produk Anda.` };
      }
      if (m.status !== "found") return chooseFor(m, "ubah");

      const target = m.product;
      const harga = hasHarga ? toInt(args.harga)! : undefined;
      if (harga !== undefined && harga === target.harga && !namaBaru && !deskBaru) {
        return {
          ok: false,
          kind: "invalid",
          message: `Harga "${target.nama_id}" sudah ${formatRupiah(target.harga)}. Tidak ada yang perlu diubah.`,
        };
      }
      if (namaBaru) {
        const dup = products.find((p) => p.documentId !== target.documentId && sameName(p.nama_id, namaBaru));
        if (dup) {
          return { ok: false, kind: "invalid", message: `Nama "${dup.nama_id}" sudah dipakai produk lain.` };
        }
      }

      const parts: string[] = [];
      if (harga !== undefined) parts.push(`harga dari ${formatRupiah(target.harga)} menjadi ${formatRupiah(harga)}`);
      if (namaBaru) parts.push(`nama menjadi "${titleCase(namaBaru)}"`);
      if (deskBaru) parts.push("deskripsi");
      return {
        ok: true,
        kind: "action",
        action: {
          tool: "ubah_produk",
          target,
          params: {
            ...(harga !== undefined ? { harga } : {}),
            ...(namaBaru ? { nama_baru: titleCase(namaBaru) } : {}),
            ...(deskBaru ? { deskripsi_baru: deskBaru } : {}),
          },
          summary: `Ubah ${parts.join(", ")} pada "${target.nama_id}"?`,
        },
      };
    }

    case "hapus_produk": {
      const nama = cleanText(args.nama_produk);
      if (!nama) return { ok: false, kind: "invalid", message: "Produk yang ingin dihapus belum disebutkan." };
      if (products.length === 0) return { ok: false, kind: "invalid", message: "Anda belum memiliki produk." };

      const m = matchProduct(nama, products);
      if (m.status === "not_found") {
        return { ok: false, kind: "invalid", message: `Produk "${nama}" tidak ditemukan di daftar produk Anda.` };
      }
      if (m.status !== "found") return chooseFor(m, "hapus");

      return {
        ok: true,
        kind: "action",
        action: {
          tool: "hapus_produk",
          target: m.product,
          summary: `Hapus produk "${m.product.nama_id}" (${formatRupiah(m.product.harga)})? Tindakan ini tidak bisa dibatalkan.`,
        },
      };
    }
  }
}