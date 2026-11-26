const BASE = process.env.STRAPI_URL;
if (!BASE) {
  console.error("STRAPI_URL belum diisi di .env.local");
  process.exit(1);
}

const res = await fetch(`${BASE}/api/auth/local`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    identifier: process.env.TEST_USER_A,
    password: process.env.TEST_PASS_A,
  }),
});
const body = await res.json().catch(() => ({}));
console.log("Login -> HTTP", res.status);
if (!res.ok) {
  console.error(body?.error?.message ?? body);
  process.exit(1);
}

console.log("Field di body    :", Object.keys(body));
console.log("Field di user    :", Object.keys(body.user ?? {}));

const jwt = body.jwt;
const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
console.log("Field di payload :", Object.keys(payload));
if (payload.iat && payload.exp) {
  console.log("Umur access token:", Math.round((payload.exp - payload.iat) / 60), "menit");
}

const setCookies = res.headers.getSetCookie?.() ?? [];
console.log("\nCookie dari Strapi:");
if (setCookies.length === 0) console.log(" (tidak ada Set-Cookie)");
for (const c of setCookies) {
  const [pair, ...attrs] = c.split(";").map((s) => s.trim());
  console.log(` - nama=${pair.split("=")[0]} | atribut: ${attrs.join("; ")}`);
}

// Uji refresh: pakai cookie, dan refreshToken di body bila ada
const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
const refreshBody = body.refreshToken ? { refreshToken: body.refreshToken } : {};
const r2 = await fetch(`${BASE}/api/auth/refresh`, {
  method: "POST",
  headers: { "Content-Type": "application/json", ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
  body: JSON.stringify(refreshBody),
});
const b2 = await r2.json().catch(() => ({}));
console.log("\nRefresh -> HTTP", r2.status, "| field:", Object.keys(b2));
if (!r2.ok) console.log("Pesan:", b2?.error?.message ?? "(tidak ada)");