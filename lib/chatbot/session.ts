import { cookies } from "next/headers";

// Hanya dipanggil dari Route Handler / Server Action (perlu menulis cookie).

export const COOKIE = {
  access: "tg_at",
  refresh: "tg_rt",
  refreshSig: "tg_rt_sig",
} as const;

// Nama cookie refresh yang dikirim Strapi
const STRAPI_REFRESH = "strapi_up_refresh";
const STRAPI_REFRESH_SIG = "strapi_up_refresh.sig";

// Umur cookie refresh milik kita. Masa berlaku sebenarnya ditentukan Strapi;
// bila Strapi menolak refresh, pengguna diminta login ulang.
const REFRESH_MAX_AGE = 60 * 60 * 24 * 7;

const baseCookie = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

type CookieStore = Awaited<ReturnType<typeof cookies>>;

function strapiUrl() {
  return process.env.STRAPI_URL!;
}

/** Ambil nama=nilai pertama dari tiap header Set-Cookie. */
function readSetCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  const list = res.headers.getSetCookie?.() ?? [];
  for (const raw of list) {
    const pair = raw.split(";")[0].trim();
    const i = pair.indexOf("=");
    if (i > 0) out[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return out;
}

/** Baca waktu kedaluwarsa (detik epoch) dari payload JWT tanpa memverifikasi. */
function jwtExp(jwt: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
    return typeof payload.exp === "number" ? payload.exp : null;
  } catch {
    return null;
  }
}

function setAccess(store: CookieStore, jwt: string) {
  const exp = jwtExp(jwt);
  const now = Math.floor(Date.now() / 1000);
  // Berakhir 30 detik lebih awal supaya tidak memakai token yang hampir habis
  const maxAge = exp ? Math.max(exp - now - 30, 1) : 60 * 5;
  store.set(COOKIE.access, jwt, { ...baseCookie, maxAge });
}

function setRefresh(store: CookieStore, refresh: string, sig: string) {
  store.set(COOKIE.refresh, refresh, { ...baseCookie, maxAge: REFRESH_MAX_AGE });
  store.set(COOKIE.refreshSig, sig, { ...baseCookie, maxAge: REFRESH_MAX_AGE });
}

export function clearSession(store: CookieStore) {
  for (const name of Object.values(COOKIE)) {
    store.set(name, "", { ...baseCookie, maxAge: 0 });
  }
}

/** Login ke Strapi (dengan atau tanpa password) lalu simpan sesi di cookie httpOnly milik Next.js. */
/** Login ke Strapi (email via /auth/local, username via /auth/username-login) lalu simpan sesi di cookie httpOnly milik Next.js. */
export async function loginAndStoreSession(identifier: string, password: string) {
  const cleanIdentifier = identifier.trim();
  const isEmail = cleanIdentifier.includes('@');

  const endpoint = isEmail
    ? `${strapiUrl()}/api/auth/local`
    : `${strapiUrl()}/api/auth/username-login`;

  const payload = isEmail
    ? { identifier: cleanIdentifier, password }
    : { username: cleanIdentifier, password };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.jwt) {
    return {
      ok: false as const,
      status: res.status,
      message: json?.error?.message as string | undefined,
    };
  }

  const sc = readSetCookies(res);
  const store = await cookies();
  setAccess(store, json.jwt);
  if (sc[STRAPI_REFRESH] && sc[STRAPI_REFRESH_SIG]) {
    setRefresh(store, sc[STRAPI_REFRESH], sc[STRAPI_REFRESH_SIG]);
  }
  return {
    ok: true as const,
    user: {
      id: json.user?.id as number,
      username: json.user?.username as string,
      role: json.user?.role as string | undefined,
      keluarga: json.user?.keluarga ?? null,
    },
  };
}

/**
 * Kembalikan access token yang berlaku, atau null bila pengguna harus login ulang.
 * force = true memaksa pembaruan walau cookie access masih ada.
 */
export async function getAccessToken(force = false): Promise<string | null> {
  const store = await cookies();

  const current = store.get(COOKIE.access)?.value;
  if (current && !force) return current;

  const refresh = store.get(COOKIE.refresh)?.value;
  const sig = store.get(COOKIE.refreshSig)?.value;
  if (!refresh || !sig) return null;

  const res = await fetch(`${strapiUrl()}/api/auth/refresh`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `${STRAPI_REFRESH}=${refresh}; ${STRAPI_REFRESH_SIG}=${sig}`,
    },
    body: "{}",
    cache: "no-store",
  });

  if (!res.ok) {
    clearSession(store);
    return null;
  }

  const json = await res.json().catch(() => ({}));
  if (!json.jwt) {
    clearSession(store);
    return null;
  }

  setAccess(store, json.jwt);

  // Jika Strapi memutar refresh token, simpan yang baru
  const sc = readSetCookies(res);
  if (sc[STRAPI_REFRESH] && sc[STRAPI_REFRESH_SIG]) {
    setRefresh(store, sc[STRAPI_REFRESH], sc[STRAPI_REFRESH_SIG]);
  }
  return json.jwt as string;
}

/** Logout: akhiri sesi di Strapi (upaya terbaik) dan hapus cookie lokal. */
export async function endSession() {
  const store = await cookies();
  const refresh = store.get(COOKIE.refresh)?.value;
  const sig = store.get(COOKIE.refreshSig)?.value;
  if (refresh && sig) {
    await fetch(`${strapiUrl()}/api/auth/logout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `${STRAPI_REFRESH}=${refresh}; ${STRAPI_REFRESH_SIG}=${sig}`,
      },
      body: "{}",
      cache: "no-store",
    }).catch(() => {});
  }
  clearSession(store);
}