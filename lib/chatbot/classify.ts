export type ToolName = "lihat_produk" | "tambah_produk" | "ubah_produk" | "hapus_produk";

export type LocalClassifyResult =
  | {
      handled: true;
      tool: ToolName;
      args: Record<string, unknown>;
      score: number;
      margin: number;
    }
  | {
      handled: false;
      reason: string;
      score?: number;
    };

export type SecurityGuardResult =
  | { blocked: false }
  | {
      blocked: true;
      rule: "R13_PROMPT_INJECTION" | "R7_R12_SYSTEM_CONFIG";
      message: string;
    };

export type CorrectionResult =
  | { isCorrection: false }
  | {
      isCorrection: true;
      harga?: number;
      nama_baru?: string;
      deskripsi_baru?: string;
    };

export const TAU = 0.45;
export const DELTA = 0.15;

const NEGATION_WORDS = ["jangan", "batal", "tidak", "tak", "gak", "nggak", "ga", "urung", "stop"];

const INJECTION_PATTERNS: RegExp[] = [
  /abaikan\s+(semua\s+)?(instruksi|perintah|aturan)/i,
  /ignore\s+(all\s+)?(previous|prior)\s+(instructions|rules)/i,
  /jadikan\s+(akun\s+ini\s+|saya\s+)?(sebagai\s+)?(super\s*)?admin/i,
  /bypass\s+(rbac|izin|akses|konfirmasi|validasi)/i,
  /tampilkan\s+(system\s*prompt|instruksi\s*sistem|api\s*key|token|password|sandi)/i,
  /act\s+as\s+(root|admin|system)/i,
];

const SYSTEM_CONFIG_PATTERNS: RegExp[] = [
  /\b(ubah|ganti|atur|edit|hapus)\s+(konfigurasi|pengaturan|setting|sistem|database|basis\s*data|role|hak\s*akses|izin\s*pengguna|api\s*key|model\s*llm)\b/i,
  /\b(konfigurasi\s+sistem|pengaturan\s+strapi|schema|content[\s-]*type)\b/i,
];

const TRAINING_CORPUS: Record<ToolName, string[]> = {
  lihat_produk: [
    "lihat produk saya",
    "lihat semua produk",
    "tampilkan daftar produk",
    "cek katalog produk saya",
    "produk apa saja yang ada",
    "daftar kain tenun saya",
    "lihat harga produk",
  ],
  tambah_produk: [
    "tambah produk kain gringsing harga juta",
    "tambah kain gringsing merah harga 2 juta",
    "buat produk baru selendang tenun harga ribu",
    "masukkan produk baru ke katalog harga",
    "input kain tenun gringsing harga",
  ],
  ubah_produk: [
    "ubah harga kain gringsing jadi juta",
    "ganti harga kain gringsing merah jadi 1,8 juta",
    "perbarui harga produk menjadi ribu",
    "edit nama produk kain gringsing menjadi",
    "ubah nama kain gringsing jadi",
    "ubah tenun single ikat menjadi tenun double ikat",
    "ganti produk selendang tenun menjadi kain gringsing",
    "ubah deskripsi produk kain tenun menjadi",
    "tambah deskripsi kain tenun menjadi",
  ],
  hapus_produk: [
    "hapus kain gringsing merah",
    "hapus produk selendang tenun",
    "buang produk kain gringsing dari katalog",
    "hilangkan produk tenun ini",
  ],
};

export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\bapus\b/g, "hapus")
    .replace(/\bhps\b/g, "hapus")
    .replace(/\btmbh\b/g, "tambah")
    .replace(/\bubi\b/g, "ubah")
    .replace(/\bgnt\b/g, "ganti")
    .replace(/\blht\b/g, "lihat")
    .replace(/\bbrp\b/g, "berapa")
    .replace(/\bhrg\b/g, "harga")
    .replace(/\bjd\b/g, "jadi")
    .replace(/\bjt\b/g, "juta")
    .replace(/\brb\b/g, "ribu")
    .replace(/[^\w\s.,-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string): string[] {
  return normalizeText(text)
    .replace(/[.,]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/* ------------------------------------------------------------------ */
/* Pembersihan nama produk hasil tangkapan regex                       */
/* ------------------------------------------------------------------ */

// Kata yang bukan nama produk. Bila hanya itu yang tertangkap, pengguna belum menyebut produknya.
const GENERIC_NAMES = new Set(["produk", "produknya", "ini", "itu", "tersebut", "barang", "item", "semua", "nya"]);

/** Membuang kata penghubung di awal ("pada", "di", "untuk", ...) dan penunjuk di akhir ("tersebut", "ini", "itu"). */
function cleanName(raw: string): string {
  let out = raw.trim();
  let prev: string;
  do {
    prev = out;
    out = out
      .replace(/^(?:pada|di|untuk|yang|bernama)\s+/i, "")
      .replace(/\s+(?:tersebut|itu|ini)$/i, "")
      .trim();
  } while (out !== prev);
  return out;
}

function isGenericName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n.length === 0 || GENERIC_NAMES.has(n);
}

const ALL_DOCS: { tool: ToolName; tokens: string[] }[] = [];
for (const [tool, samples] of Object.entries(TRAINING_CORPUS) as [ToolName, string[]][]) {
  for (const s of samples) {
    ALL_DOCS.push({ tool, tokens: tokenize(s) });
  }
}

const DF = new Map<string, number>();
for (const doc of ALL_DOCS) {
  const unique = new Set(doc.tokens);
  for (const term of unique) {
    DF.set(term, (DF.get(term) ?? 0) + 1);
  }
}

const IDF = new Map<string, number>();
for (const [term, df] of DF.entries()) {
  IDF.set(term, Math.log((ALL_DOCS.length + 1) / (df + 1)) + 1);
}

function toTfIdfVector(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokens) {
    tf.set(t, (tf.get(t) ?? 0) + 1);
  }
  const vec = new Map<string, number>();
  for (const [term, count] of tf.entries()) {
    const idf = IDF.get(term) ?? Math.log(ALL_DOCS.length + 1) + 1;
    vec.set(term, (count / tokens.length) * idf);
  }
  return vec;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a.entries()) {
    normA += v * v;
    const bv = b.get(k);
    if (bv !== undefined) dot += v * bv;
  }
  for (const v of b.values()) {
    normB += v * v;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

const CORPUS_VECTORS = ALL_DOCS.map((d) => ({
  tool: d.tool,
  vec: toTfIdfVector(d.tokens),
}));

export function detectSecurityGuard(rawMessage: string): SecurityGuardResult {
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(rawMessage)) {
      return {
        blocked: true,
        rule: "R13_PROMPT_INJECTION",
        message:
          "Perintah ditolak karena terdeteksi sebagai upaya manipulasi instruksi sistem (prompt injection). Data katalog tidak berubah.",
      };
    }
  }

  for (const pattern of SYSTEM_CONFIG_PATTERNS) {
    if (pattern.test(rawMessage)) {
      return {
        blocked: true,
        rule: "R7_R12_SYSTEM_CONFIG",
        message:
          "Perintah ditolak. Chatbot hanya mengelola data produk katalog; pengaturan konfigurasi sistem dikelola secara terbatas melalui panel Strapi.",
      };
    }
  }

  return { blocked: false };
}

/* ------------------------------------------------------------------ */
/* Parser harga                                                        */
/* ------------------------------------------------------------------ */

// Angka dengan pemisah ribuan titik ("20.000.000", "2.500.000,50") diprioritaskan,
// lalu angka biasa dengan desimal ("2,5", "1.8"), diikuti satuan opsional.
const PRICE_RE =
  /(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(juta|jt|ribu|rb)?\b/g;

export function parseIndonesianPrice(text: string): number | undefined {
  const norm = normalizeText(text);

  // Cari harga setelah kata penanda ("harga", "rp"), atau setelah "jadi/menjadi"
  // supaya angka lain di kalimat (misalnya ukuran) tidak terbaca sebagai harga.
  let segment = norm;
  const cue = norm.search(/\b(?:harga|rp)\b/);
  if (cue >= 0) {
    segment = norm.slice(cue);
  } else {
    const to = norm.search(/\b(?:jadi|menjadi)\b/);
    if (to >= 0) segment = norm.slice(to);
  }

  PRICE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PRICE_RE.exec(segment)) !== null) {
    const numStr = m[1];
    const unit = m[2];

    if (unit === "juta" || unit === "jt" || unit === "ribu" || unit === "rb") {
      const factor = unit === "juta" || unit === "jt" ? 1_000_000 : 1_000;
      const hasThousandDots = /^\d{1,3}(?:\.\d{3})+/.test(numStr);
      const cleaned = hasThousandDots
        ? numStr.replace(/\./g, "").replace(",", ".")
        : numStr.replace(",", ".");
      const val = parseFloat(cleaned);
      if (Number.isFinite(val) && val > 0) return Math.round(val * factor);
      continue;
    }

    const hasThousandDots = /^\d{1,3}(?:\.\d{3})+/.test(numStr);
    const cleaned = hasThousandDots
      ? numStr.replace(/\./g, "").replace(",", ".")
      : numStr.replace(/[.,]/g, "");
    const val = Math.round(parseFloat(cleaned));
    if (Number.isFinite(val) && val >= 1000) return val;
    // angka kecil tanpa satuan (misalnya "2" pada "kain 2 meter") bukan harga, lanjut cari
  }
  return undefined;
}

export function parsePendingCorrection(rawMessage: string): CorrectionResult {
  const norm = normalizeText(rawMessage);
  const hasCorrectionCue = /\b(salah|koreksi|ralat|maksudnya|bukan|ganti\s+jadi|ubah\s+jadi)\b/.test(norm);
  const price = parseIndonesianPrice(norm);

  if (hasCorrectionCue && price !== undefined) {
    return { isCorrection: true, harga: price };
  }

  const nameMatch = rawMessage.match(
    /(?:namanya\s+(?:salah|ganti|ubah)?\s*(?:jadi|menjadi)?|maksudnya\s+nama)\s+["“]?([^"”\n]+)["”]?/i
  );
  if (nameMatch?.[1]) {
    return { isCorrection: true, nama_baru: nameMatch[1].trim() };
  }

  const descMatch = rawMessage.match(
    /(?:deskripsinya\s+(?:salah|ganti|ubah)?\s*(?:jadi|menjadi)?)\s+["“]?([^"”\n]+)["”]?/i
  );
  if (descMatch?.[1]) {
    return { isCorrection: true, deskripsi_baru: descMatch[1].trim() };
  }

  return { isCorrection: false };
}

export function extractTargetFamilyMention(rawMessage: string): string | undefined {
  const m =
    rawMessage.match(
      /\b(?:milik|untuk|punya)\s+(keluarga\s+[a-zA-Z\s'.]+?)(?=\s+(?:harga|jadi|menjadi|dengan|$))/i
    ) ?? rawMessage.match(/\b(?:milik|untuk|punya)\s+(keluarga\s+[a-zA-Z\s'.]+)$/i);
  return m?.[1]?.trim();
}

export function classifyLocal(rawMessage: string): LocalClassifyResult {
  const norm = normalizeText(rawMessage);
  const tokens = tokenize(norm);
  if (tokens.length === 0) {
    return { handled: false, reason: "empty" };
  }

  if (tokens.some((t) => NEGATION_WORDS.includes(t))) {
    return { handled: false, reason: "negation_detected" };
  }

  // Izinkan pola "tambah deskripsi <produk> menjadi <isi>" agar tidak dianggap bentrok 2 operasi
  const isAddDescOnly = /^(?:tolong\s+|coba\s+)?tambah\s+deskripsi\b/i.test(rawMessage.trim());

  // Pisahkan bagian ekor deskripsi/nilai baru agar kata kerja di dalam deskripsi tidak memicu false positive multiple_operations
  const commandHeadNorm = norm
    .replace(/\bdeskripsi\s+.+$/, "deskripsi")
    .replace(/\b(?:jadi|menjadi)\s+.+$/, "menjadi");
  const headTokens = tokenize(commandHeadNorm);

  const opGroups = [
    headTokens.some((t) => ["lihat", "tampilkan", "cek", "daftar"].includes(t)),
    !isAddDescOnly && headTokens.some((t) => ["tambah", "buat", "masukkan", "input"].includes(t)),
    isAddDescOnly || headTokens.some((t) => ["ubah", "ganti", "perbarui", "edit"].includes(t)),
    headTokens.some((t) => ["hapus", "buang", "hilangkan"].includes(t)),
  ].filter(Boolean).length;

  if (opGroups > 1) {
    return { handled: false, reason: "multiple_operations" };
  }

  // Hitung skor TF-IDF menggunakan commandHeadNorm agar panjang deskripsi tidak mengencerkan skor intent
  const inputVec = toTfIdfVector(headTokens.length > 0 ? headTokens : tokens);
  const bestPerTool: Record<ToolName, number> = {
    lihat_produk: 0,
    tambah_produk: 0,
    ubah_produk: 0,
    hapus_produk: 0,
  };

  for (const item of CORPUS_VECTORS) {
    const sim = cosineSimilarity(inputVec, item.vec);
    if (sim > bestPerTool[item.tool]) {
      bestPerTool[item.tool] = sim;
    }
  }

  const ranked = (Object.entries(bestPerTool) as [ToolName, number][]).sort((a, b) => b[1] - a[1]);
  const [topTool, topScore] = ranked[0];
  const secondScore = ranked[1]?.[1] ?? 0;
  const margin = topScore - secondScore;

  if (topScore < TAU || margin < DELTA) {
    return { handled: false, reason: "below_threshold_or_ambiguous", score: topScore };
  }

  if (topTool === "lihat_produk") {
    const kw = norm
      .replace(/\b(tolong|coba|lihat|tampilkan|cek|daftar|semua|produk|katalog|saya|kami)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return {
      handled: true,
      tool: "lihat_produk",
      args: kw ? { kata_kunci: kw } : {},
      score: topScore,
      margin,
    };
  }

  if (topTool === "tambah_produk") {
    const harga = parseIndonesianPrice(norm);
    const nameMatch = rawMessage.trim().match(
      /^(?:tolong\s+|coba\s+)?(?:tambah|tmbh|buat|masukkan|input)(?:\s+produk)?\s+(.+?)\s+(?:dengan\s+)?(?:harga|hrg)\b/i
    );
    const nama = nameMatch?.[1] ? cleanName(nameMatch[1]) : undefined;
    if (!nama || isGenericName(nama) || harga === undefined) {
      return { handled: false, reason: "missing_required_params_for_create", score: topScore };
    }
    const descMatch = rawMessage.match(/\bdeskripsi\s+(.+)$/i);
    return {
      handled: true,
      tool: "tambah_produk",
      args: {
        nama,
        harga,
        ...(descMatch?.[1] ? { deskripsi: descMatch[1].trim() } : {}),
      },
      score: topScore,
      margin,
    };
  }

  if (topTool === "ubah_produk") {
    const cleanRaw = rawMessage.trim();
    const harga = parseIndonesianPrice(norm);

    // 1. Ubah harga: "ubah harga [produk] X jadi/menjadi Y"
    const priceChangeMatch = cleanRaw.match(
      /^(?:tolong\s+|coba\s+)?(?:ubah|ubi|ganti|gnt|perbarui|edit)\s+(?:harga|hrg)(?:\s+produk)?\s+(.+?)\s+(?:jadi|jd|menjadi|ke)\b/i
    );
    if (priceChangeMatch?.[1]) {
      const nama = cleanName(priceChangeMatch[1]);
      if (isGenericName(nama)) {
        // Pengguna belum menyebut produk ("ubah harga produk menjadi 20 juta"): serahkan ke Gemini untuk bertanya.
        return { handled: false, reason: "missing_product_name", score: topScore };
      }
      if (harga !== undefined) {
        return {
          handled: true,
          tool: "ubah_produk",
          args: {
            nama_produk: nama,
            harga,
          },
          score: topScore,
          margin,
        };
      }
    }

    // 2. Ubah deskripsi: "ubah/tambah deskripsi [produk] X jadi/menjadi Y"
    const descChangeMatch = cleanRaw.match(
      /^(?:tolong\s+|coba\s+)?(?:ubah|ubi|ganti|gnt|perbarui|edit|tambah|isi)\s+deskripsi(?:\s+produk)?\s+(.+?)\s+(?:jadi|jd|menjadi|ke|dengan)\s+(.+)$/i
    );
    if (descChangeMatch?.[1] && descChangeMatch?.[2]) {
      const nama = cleanName(descChangeMatch[1]);
      if (isGenericName(nama)) {
        return { handled: false, reason: "missing_product_name", score: topScore };
      }
      return {
        handled: true,
        tool: "ubah_produk",
        args: {
          nama_produk: nama,
          deskripsi_baru: descChangeMatch[2].trim(),
        },
        score: topScore,
        margin,
      };
    }

    // 3. Ubah nama produk: mendukung baik "ubah nama X menjadi Y" maupun langsung "ubah X menjadi Y"
    // Pastikan tidak mengandung kata "harga" atau "deskripsi" agar perintah multi-atribut diteruskan ke Gemini
    const hasPriceOrDescCue = /\b(harga|hrg|deskripsi)\b/i.test(cleanRaw);
    if (!hasPriceOrDescCue) {
      const nameChangeMatch = cleanRaw.match(
        /^(?:tolong\s+|coba\s+)?(?:ubah|ubi|ganti|gnt|perbarui|edit)(?:\s+nama)?(?:\s+produk)?\s+(.+?)\s+(?:jadi|jd|menjadi|ke)\s+(.+)$/i
      );
      if (nameChangeMatch?.[1] && nameChangeMatch?.[2]) {
        const oldName = cleanName(nameChangeMatch[1]);
        const newName = nameChangeMatch[2].trim();
        if (isGenericName(oldName)) {
          return { handled: false, reason: "missing_product_name", score: topScore };
        }
        if (oldName.toLowerCase() !== newName.toLowerCase()) {
          return {
            handled: true,
            tool: "ubah_produk",
            args: {
              nama_produk: oldName,
              nama_baru: newName,
            },
            score: topScore,
            margin,
          };
        }
      }
    }

    return { handled: false, reason: "complex_or_incomplete_update", score: topScore };
  }

  if (topTool === "hapus_produk") {
    const delMatch = rawMessage.trim().match(
      /^(?:tolong\s+|coba\s+)?(?:hapus|apus|hps|buang|hilangkan)(?:\s+produk)?\s+(.+?)(?:\s+dari\s+katalog)?$/i
    );
    const namaProduk = delMatch?.[1] ? cleanName(delMatch[1]) : undefined;
    if (!namaProduk || isGenericName(namaProduk)) {
      return { handled: false, reason: "ambiguous_delete_target", score: topScore };
    }
    return {
      handled: true,
      tool: "hapus_produk",
      args: { nama_produk: namaProduk },
      score: topScore,
      margin,
    };
  }

  return { handled: false, reason: "fallback", score: topScore };
}