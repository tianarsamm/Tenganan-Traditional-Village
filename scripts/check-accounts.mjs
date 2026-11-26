// Jalankan: node --env-file=.env.local scripts/check-accounts.mjs
import { readFileSync } from "node:fs";

const BASE = process.env.STRAPI_URL;
if (!BASE) {
  console.error("STRAPI_URL kosong.");
  process.exit(1);
}
const host = new URL(BASE).host;
console.log("Strapi host :", host);
console.log(
  host.startsWith("localhost") || host.startsWith("127.0.0.1")
    ? "              -> LOKAL (aman untuk uji)"
    : "              -> BUKAN LOKAL. Hentikan, jangan jalankan uji kontrak di sini."
);

// Baca baris mentah di .env.local untuk mendeteksi penulisan bermasalah
const raw = readFileSync(".env.local", "utf8").split(/\r?\n/);
function rawLine(name) {
  return raw.find((l) => l.startsWith(name + "="));
}

for (const s of ["A", "B"]) {
  const id = process.env[`TEST_USER_${s}`];
  const pw = process.env[`TEST_PASS_${s}`];
  const line = rawLine(`TEST_PASS_${s}`) ?? "";
  const flags = [];
  if (pw === undefined) flags.push("SANDI TIDAK TERBACA");
  if (pw && pw !== pw.trim()) flags.push("ada spasi di ujung");
  if (/=\s*["']/.test(line)) flags.push("memakai kutip");
  if (/#/.test(line.slice(line.indexOf("=") + 1)) && !/=\s*["']/.test(line)) flags.push("ada # tanpa kutip (terpotong)");

  const res = await fetch(`${BASE}/api/auth/local`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: id, password: pw }),
  });
  const json = await res.json().catch(() => ({}));
  console.log(
    `\nAkun ${s}: identifier=${id} | panjang sandi=${pw?.length ?? "-"} | catatan=${flags.join(", ") || "-"}`
  );
  console.log(
    `         -> HTTP ${res.status} ${res.ok ? "BERHASIL" : json?.error?.message ?? ""}`
  );
}