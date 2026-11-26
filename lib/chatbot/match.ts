// Mencocokkan nama produk yang disebut pengguna dengan produk milik keluarga.
// Model atau klasifikasi lokal hanya memberi teks nama. Produk yang dimaksud ditentukan di sini,
// dari daftar produk keluarga yang diambil server dari Strapi.

import { normalizeText, tokenize } from "./normalize";

export type ProductLite = {
  documentId: string;
  nama_id: string;
  harga: number;
  nama_en?: string | null;
  deskripsi_id?: string | null;
};

export type MatchResult =
  | { status: "found"; product: ProductLite }
  | { status: "ambiguous"; candidates: ProductLite[] } // beberapa produk sama-sama cocok
  | { status: "suggest"; candidates: ProductLite[] } // hanya mirip (salah ketik), minta konfirmasi
  | { status: "not_found" };

const IGNORE = new Set(["produk", "tolong", "dong", "ya"]);
const MAX_OPTIONS = 5;

/** Hapus produk ganda (mis. baris draft dan published) berdasarkan documentId. */
export function uniqueProducts(list: ProductLite[]): ProductLite[] {
  const seen = new Set<string>();
  const out: ProductLite[] = [];
  for (const p of list) {
    if (!p?.documentId || seen.has(p.documentId)) continue;
    seen.add(p.documentId);
    out.push(p);
  }
  return out;
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const b = s.slice(i, i + 2);
    m.set(b, (m.get(b) ?? 0) + 1);
  }
  return m;
}

/** Dice coefficient pada bigram huruf (0..1). */
function dice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  for (const [k, v] of A) inter += Math.min(v, B.get(k) ?? 0);
  return (2 * inter) / (a.length - 1 + (b.length - 1));
}

function tokenSim(q: string, t: string): number {
  if (q === t) return 1;
  if (q.length < 3 || t.length < 3) return 0; // kata pendek harus persis
  return dice(q, t);
}

export function matchProduct(query: string, productsRaw: ProductLite[]): MatchResult {
  const products = uniqueProducts(productsRaw);
  const q = tokenize(normalizeText(query)).filter((t) => !IGNORE.has(t));
  if (q.length === 0 || products.length === 0) return { status: "not_found" };

  const prepared = products.map((p) => {
    const tokens = tokenize(normalizeText(p.nama_id));
    return { p, tokens, norm: tokens.join(" ") };
  });

  // 1. Nama sama persis
  const exact = prepared.filter((x) => x.norm === q.join(" "));
  if (exact.length === 1) return { status: "found", product: exact[0].p };
  if (exact.length > 1) return { status: "ambiguous", candidates: exact.map((x) => x.p).slice(0, MAX_OPTIONS) };

  // 2. Semua kata yang disebut ada di nama produk
  const subset = prepared.filter((x) => q.every((t) => x.tokens.includes(t)));
  if (subset.length === 1) return { status: "found", product: subset[0].p };
  if (subset.length > 1) {
    return { status: "ambiguous", candidates: subset.map((x) => x.p).slice(0, MAX_OPTIONS) };
  }

  // 3. Mirip (salah ketik): setiap kata yang disebut harus punya padanan kata di nama produk
  const THRESH = 0.8;
  const scored = prepared
    .map((x) => {
      const sims = q.map((t) => Math.max(0, ...x.tokens.map((pt) => tokenSim(t, pt))));
      const ok = sims.every((s) => s >= THRESH);
      const mean = sims.reduce((a, b) => a + b, 0) / sims.length;
      return { p: x.p, ok, mean, extra: x.tokens.length - q.length };
    })
    .filter((x) => x.ok)
    .sort((a, b) => b.mean - a.mean || a.extra - b.extra);

  if (scored.length === 0) return { status: "not_found" };
  return { status: "suggest", candidates: scored.map((x) => x.p).slice(0, MAX_OPTIONS) };
}