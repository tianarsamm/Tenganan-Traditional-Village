// Aksi tertunda (menunggu tombol "Ya" atau pilihan pengguna).
// Disimpan sebagai token terenkripsi (AES-256-GCM) yang ditaruh di cookie httpOnly milik pengguna.
// Tanpa database, dan aman di Vercel karena tidak bergantung pada memori satu instance server.
// Token terikat ke keluarga pemilik dan kedaluwarsa dalam beberapa menit.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { ToolName } from "./examples";

export const PENDING_COOKIE = "tg_pa";
export const PENDING_TTL_SECONDS = 300; // 5 menit

export type PendingPayload =
  | {
      kind: "confirm";
      tool: ToolName;
      target?: { documentId: string; nama_id: string; harga: number };
      params: Record<string, unknown>;
      summary: string;
      terjemahan?: { nama_en: string; deskripsi_en: string };
    }
  | {
      kind: "choose";
      tool: ToolName;
      args: Record<string, unknown>;
      options: { documentId: string; nama_id: string }[];
    };

type Envelope = {
  v: 1;
  id: string; // pengenal unik aksi
  k: string; // documentId keluarga pemilik
  exp: number; // kedaluwarsa (ms epoch)
  p: PendingPayload;
};

export type OpenResult =
  | { ok: true; id: string; payload: PendingPayload }
  | { ok: false; reason: "invalid" | "expired" | "wrong_owner" };

const AAD = Buffer.from("tg-pending-v1");

function getKey(): Buffer {
  const secret = process.env.CHATBOT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("CHATBOT_SECRET belum diisi atau kurang dari 32 karakter");
  }
  return createHash("sha256").update(secret).digest();
}

/** Membuat token untuk disimpan di cookie. */
export function sealPending(
  payload: PendingPayload,
  keluargaId: string,
  now: number = Date.now(),
  ttlSeconds: number = PENDING_TTL_SECONDS
): { token: string; id: string } {
  const id = randomBytes(9).toString("base64url");
  const env: Envelope = { v: 1, id, k: keluargaId, exp: now + ttlSeconds * 1000, p: payload };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  cipher.setAAD(AAD);
  const enc = Buffer.concat([cipher.update(JSON.stringify(env), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { token: Buffer.concat([iv, tag, enc]).toString("base64url"), id };
}

/** Membuka token. Gagal bila rusak/diubah, kedaluwarsa, atau milik keluarga lain. */
export function openPending(token: string, keluargaId: string, now: number = Date.now()): OpenResult {
  try {
    const buf = Buffer.from(token, "base64url");
    if (buf.length < 12 + 16 + 2) return { ok: false, reason: "invalid" };
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    const env = JSON.parse(plain) as Envelope;
    if (env?.v !== 1 || typeof env.k !== "string" || typeof env.exp !== "number" || !env.p) {
      return { ok: false, reason: "invalid" };
    }
    if (env.k !== keluargaId) return { ok: false, reason: "wrong_owner" };
    if (now > env.exp) return { ok: false, reason: "expired" };
    return { ok: true, id: env.id, payload: env.p };
  } catch (e) {
    // Kunci tidak diatur adalah kesalahan konfigurasi, bukan token rusak
    if (e instanceof Error && e.message.startsWith("CHATBOT_SECRET")) throw e;
    return { ok: false, reason: "invalid" };
  }
}