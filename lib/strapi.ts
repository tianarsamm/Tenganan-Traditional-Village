const STRAPI_URL =
  process.env.NEXT_PUBLIC_STRAPI_URL || "http://localhost:1337";

export function strapiImageUrl(url: string): string {
  if (!url) return "";
  if (url.startsWith("http")) return url;
  return `${STRAPI_URL}${url}`;
}

export async function strapiFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${STRAPI_URL}/api${path}`, {
    headers: {
      Authorization: `Bearer ${process.env.STRAPI_API_TOKEN}`,
    },
    next: { revalidate: 60 },
  });

  if (!res.ok) {
    throw new Error(
      `Strapi fetch failed: ${res.status} ${res.statusText} for ${path}`
    );
  }

  return res.json();
}

export type ChatbotSumberProses =
  | "SECURITY_GUARD"
  | "LOCAL_CLASSIFIER"
  | "GEMINI_API"
  | "USER_CONFIRMATION";

export type ChatbotStatusEksekusi =
  | "MENUNGGU_KONFIRMASI"
  | "BERHASIL"
  | "DIBATALKAN"
  | "DITOLAK"
  | "PERLU_KLARIFIKASI";

export interface ChatbotLogPayload {
  username: string;
  input_user: string;
  intent_terdeteksi: string;
  sumber_proses: ChatbotSumberProses;
  respons_chatbot: string;
  status_eksekusi: ChatbotStatusEksekusi;
}

export async function logChatbotInteraction(
  payload: ChatbotLogPayload
): Promise<void> {
  const token = process.env.STRAPI_API_TOKEN;
  if (!token) return;

  // Promise dikembalikan agar after() di route menunggu sampai log tersimpan
  try {
    const res = await fetch(`${STRAPI_URL}/api/chatbot-logs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ data: payload }),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error(`[ChatbotLog] Strapi menolak log: HTTP ${res.status}`);
    }
  } catch (err) {
    console.error("[ChatbotLog] Gagal merekam interaksi:", err);
  }
}