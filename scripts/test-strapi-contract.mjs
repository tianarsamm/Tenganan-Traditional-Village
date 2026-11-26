// Jalankan: npm run chatbot:contract
// Menguji kontrak API produk (content type kategori-tenun). Data uji berawalan "UJI".
const BASE = process.env.STRAPI_URL;
const PATH_PRODUK = process.env.PRODUK_PATH ?? "/api/kategori-tenuns";

if (!BASE) {
  console.error("STRAPI_URL belum diisi di .env.local");
  process.exit(1);
}

const host = new URL(BASE).hostname;
const isLocal = ["localhost", "127.0.0.1"].includes(host);
if (!isLocal && process.env.ALLOW_REMOTE !== "1") {
  console.error(`STRAPI_URL (${host}) bukan lokal. Uji ini menulis dan menghapus data. Dibatalkan.`);
  console.error("Jika memang sengaja (akun uji khusus), jalankan dengan ALLOW_REMOTE=1.");
  process.exit(1);
}

const SAMPLE_CREATE = {
  nama_id: "UJI Kain Gringsing",
  nama_en: "TEST Gringsing Cloth",
  harga: 1000,
  deskripsi_id: "Produk uji, boleh dihapus.",
  deskripsi_en: "Test product, safe to delete.",
};

async function login(identifier, password) {
  const res = await fetch(`${BASE}/api/auth/local`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.jwt) {
    throw new Error(`Login gagal untuk ${identifier}: HTTP ${res.status} ${json?.error?.message ?? ""}`);
  }
  return json.jwt;
}

async function req(method, path, jwt, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "LULUS " : "GAGAL "} ${name} ${detail ? "-> " + detail : ""}`);
}
function checkStatus(name, status, allowed) {
  record(name, allowed.includes(status), `HTTP ${status} (harapan ${allowed.join("/")})`);
}

// Daftar documentId produk milik keluarga pengguna (via /keluarga-tenuns/me)
async function myProductIds(jwt) {
  const r = await req("GET", "/api/keluarga-tenuns/me", jwt);
  const list = r.json?.kategori ?? [];
  return { status: r.status, ids: list.map((k) => k.documentId), family: r.json };
}

const jwtA = await login(process.env.TEST_USER_A, process.env.TEST_PASS_A);
const jwtB = await login(process.env.TEST_USER_B, process.env.TEST_PASS_B);
console.log("Login 2 akun berhasil.\n");

// 0. Tulis tanpa token ditolak (GET katalog memang publik, jadi tidak diuji di sini)
checkStatus("0. POST tanpa JWT ditolak", (await req("POST", PATH_PRODUK, null, { data: SAMPLE_CREATE })).status, [401, 403]);

// 1. Keluarga A menambah produk
const created = await req("POST", PATH_PRODUK, jwtA, { data: SAMPLE_CREATE });
checkStatus("1. Keluarga A tambah produk", created.status, [200, 201]);
const id = created.json?.data?.documentId;
if (!id) {
  console.error("Tidak mendapat documentId. Respons:");
  console.error(JSON.stringify(created.json, null, 2));
  process.exit(1);
}
console.log(`   documentId produk uji = ${id}\n`);

// 2. Produk muncul di daftar keluarga A, dan cek duplikasi draft/published
const meA = await myProductIds(jwtA);
const countInA = meA.ids.filter((x) => x === id).length;
record("2. Produk muncul di /keluarga-tenuns/me milik A", countInA >= 1, `muncul ${countInA}x`);
if (countInA > 1) {
  console.log("   CATATAN: produk muncul lebih dari sekali (kemungkinan baris draft + published). Chatbot harus menghapus duplikat berdasarkan documentId.");
}

// 3. Keluarga A mengubah harga produknya sendiri
const upd = await req("PUT", `${PATH_PRODUK}/${id}`, jwtA, { data: { harga: 1500 } });
checkStatus("3. Keluarga A ubah produk sendiri", upd.status, [200]);
record("3b. Harga berubah menjadi 1500", upd.json?.data?.harga === 1500, `harga=${upd.json?.data?.harga}`);

// 4. Keluarga B mengubah produk A -> ditolak
checkStatus("4. Keluarga B ubah produk A ditolak", (await req("PUT", `${PATH_PRODUK}/${id}`, jwtB, { data: { harga: 1 } })).status, [403, 404]);

// 5. Keluarga B menghapus produk A -> ditolak
checkStatus("5. Keluarga B hapus produk A ditolak", (await req("DELETE", `${PATH_PRODUK}/${id}`, jwtB)).status, [403, 404]);

// 6. Daftar keluarga B tidak memuat produk A
const meB = await myProductIds(jwtB);
record("6. /keluarga-tenuns/me milik B tidak memuat produk A", !meB.ids.includes(id), `B punya ${meB.ids.length} produk`);

// 7. A mencoba memindahkan kepemilikan ke keluarga B lewat PUT -> harus diabaikan
const bDoc = meB.family?.documentId;
if (bDoc) {
  await req("PUT", `${PATH_PRODUK}/${id}`, jwtA, { data: { keluarga_tenun: bDoc, harga: 1500 } });
  const afterA = await myProductIds(jwtA);
  const afterB = await myProductIds(jwtB);
  record(
    "7. Pemindahan pemilik lewat PUT diabaikan",
    afterA.ids.includes(id) && !afterB.ids.includes(id),
    `ada di A=${afterA.ids.includes(id)}, ada di B=${afterB.ids.includes(id)}`
  );
} else {
  console.log("SKIP   7. documentId keluarga B tidak terbaca dari /keluarga-tenuns/me");
}

// 8. Bersih-bersih
checkStatus("8. Keluarga A hapus produknya (cleanup)", (await req("DELETE", `${PATH_PRODUK}/${id}`, jwtA)).status, [200, 204]);
const meA2 = await myProductIds(jwtA);
record("8b. Produk sudah tidak ada di daftar A", !meA2.ids.includes(id));

const failed = results.filter((r) => !r.ok);
console.log(`\nRingkasan: ${results.length - failed.length}/${results.length} lulus`);
if (failed.length) {
  console.log("Yang gagal:");
  failed.forEach((f) => console.log(` - ${f.name}`));
  process.exit(1);
}