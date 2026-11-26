import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getAccessToken } from "@/lib/chatbot/session";
import { strapiFetch, StrapiError } from "@/lib/chatbot/strapi-user";
import { openPending, PENDING_COOKIE } from "@/lib/chatbot/pending";
import { validateCommand } from "@/lib/chatbot/validate";
import type { ProductLite } from "@/lib/chatbot/match";

export const runtime = "nodejs";

type KeluargaMeResponse = {
  documentId?: string;
  kategori?: ProductLite[];
  kategori_tenuns?: ProductLite[];
  data?: {
    documentId?: string;
    kategori?: ProductLite[];
    kategori_tenuns?: ProductLite[];
  };
};

const cookieOpts = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

function clearPendingCookie(res: NextResponse) {
  res.cookies.set(PENDING_COOKIE, "", { ...cookieOpts, maxAge: 0 });
}

async function fetchKeluargaProfile(
  jwt: string,
  targetKeluargaDocId?: string
): Promise<{
  keluargaDocId: string;
  products: ProductLite[];
}> {
  if (targetKeluargaDocId) {
    const raw = await strapiFetch<{
      data?: { documentId?: string; kategori?: ProductLite[]; kategori_tenuns?: ProductLite[] };
    }>(`/api/keluarga-tenuns/${targetKeluargaDocId}?populate=kategori`, jwt);
    const root = raw?.data;
    if (!root?.documentId) {
      throw new StrapiError(404, "Keluarga binaan tidak ditemukan.");
    }
    const products = Array.isArray(root.kategori)
      ? root.kategori
      : Array.isArray(root.kategori_tenuns)
      ? root.kategori_tenuns
      : [];
    return { keluargaDocId: root.documentId, products };
  }

  const raw = await strapiFetch<KeluargaMeResponse>("/api/keluarga-tenuns/me", jwt);
  const root = raw?.data ?? raw;
  const keluargaDocId = root?.documentId;
  if (!keluargaDocId) {
    throw new StrapiError(404, "Profil keluarga tidak ditemukan.");
  }
  const products = Array.isArray(root?.kategori)
    ? root.kategori
    : Array.isArray(root?.kategori_tenuns)
    ? root.kategori_tenuns
    : [];
  return { keluargaDocId, products };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const approved = body?.confirm === true;
    const targetKeluargaDocId =
      typeof body?.targetKeluargaDocId === "string" ? body.targetKeluargaDocId.trim() : "";

    const store = await cookies();
    const token = store.get(PENDING_COOKIE)?.value;

    // Jika pengguna menekan "Batal" / "Tidak"
    if (!approved) {
      const res = NextResponse.json({
        kind: "cancelled",
        message: "Perintah dibatalkan. Tidak ada perubahan pada katalog Anda.",
      });
      clearPendingCookie(res);
      return res;
    }

    if (!token) {
      return NextResponse.json(
        {
          kind: "expired",
          message: "Tidak ada perintah yang menunggu konfirmasi atau waktu konfirmasi (5 menit) sudah habis.",
        },
        { status: 400 }
      );
    }

    // 1. Pastikan sesi pengguna masih aktif
    let jwt = await getAccessToken();
    if (!jwt) {
      return NextResponse.json(
        { kind: "auth_required", message: "Sesi Anda telah berakhir. Silakan login kembali." },
        { status: 401 }
      );
    }

    // 2. Ambil data keluarga (atau keluarga binaan) terkini dari Strapi untuk verifikasi & re-validasi
    let profile: { keluargaDocId: string; products: ProductLite[] };
    try {
      profile = await fetchKeluargaProfile(jwt, targetKeluargaDocId || undefined);
    } catch (err) {
      if (err instanceof StrapiError && err.status === 401) {
        const refreshed = await getAccessToken(true);
        if (!refreshed) {
          return NextResponse.json(
            { kind: "auth_required", message: "Sesi Anda telah berakhir. Silakan login kembali." },
            { status: 401 }
          );
        }
        jwt = refreshed;
        profile = await fetchKeluargaProfile(jwt, targetKeluargaDocId || undefined);
      } else {
        throw err;
      }
    }

    const { keluargaDocId, products: currentProducts } = profile;

    // 3. Buka dan verifikasi token AES-256-GCM (integritas, masa berlaku, kepemilikan)
    const opened = openPending(token, keluargaDocId);
    if (!opened.ok) {
      const msg =
        opened.reason === "expired"
          ? "Waktu konfirmasi (5 menit) sudah habis. Silakan ulangi perintah Anda."
          : opened.reason === "wrong_owner"
          ? "Token konfirmasi bukan milik keluarga yang sedang dipilih."
          : "Token konfirmasi tidak valid atau rusak.";
      const res = NextResponse.json({ kind: "invalid_token", message: msg }, { status: 400 });
      clearPendingCookie(res);
      return res;
    }

    if (opened.payload.kind !== "confirm") {
      const res = NextResponse.json({ kind: "error", message: "Jenis aksi tertunda tidak sesuai." }, { status: 400 });
      clearPendingCookie(res);
      return res;
    }

    const pending = opened.payload;

    // 4. Re-validasi sebelum eksekusi (mencegah replay attack / race condition)
    if (pending.tool === "tambah_produk") {
      const recheck = validateCommand("tambah_produk", pending.params, currentProducts);
      if (!recheck.ok) {
        const res = NextResponse.json({ kind: "text", message: recheck.message }, { status: 409 });
        clearPendingCookie(res);
        return res;
      }
      if (!pending.terjemahan?.nama_en) {
        const res = NextResponse.json(
          { kind: "error", message: "Data terjemahan produk tidak lengkap. Silakan ulangi perintah." },
          { status: 400 }
        );
        clearPendingCookie(res);
        return res;
      }

      await strapiFetch("/api/kategori-tenuns", jwt, {
        method: "POST",
        body: JSON.stringify({
          data: {
            nama_id: pending.params.nama,
            nama_en: pending.terjemahan.nama_en,
            harga: pending.params.harga,
            ...(pending.params.deskripsi ? { deskripsi_id: pending.params.deskripsi } : {}),
            ...(pending.terjemahan.deskripsi_en ? { deskripsi_en: pending.terjemahan.deskripsi_en } : {}),
            ...(targetKeluargaDocId ? { keluarga_tenun: keluargaDocId } : {}),
          },
        }),
      });

      const res = NextResponse.json({
        kind: "executed",
        tool: "tambah_produk",
        message: `Produk "${pending.params.nama}" berhasil ditambahkan ke katalog.`,
      });
      clearPendingCookie(res);
      return res;
    }

    if (pending.tool === "ubah_produk") {
      const targetDocId = pending.target?.documentId;
      const stillExists = currentProducts.find((p) => p.documentId === targetDocId);
      if (!targetDocId || !stillExists) {
        const res = NextResponse.json(
          { kind: "text", message: "Produk yang ingin diubah sudah tidak ditemukan di katalog." },
          { status: 404 }
        );
        clearPendingCookie(res);
        return res;
      }

      const updateData: Record<string, unknown> = {};
      if (pending.params.harga !== undefined) updateData.harga = pending.params.harga;
      if (pending.params.nama_baru) {
        updateData.nama_id = pending.params.nama_baru;
        if (pending.terjemahan?.nama_en) updateData.nama_en = pending.terjemahan.nama_en;
      }
      if (pending.params.deskripsi_baru) {
        updateData.deskripsi_id = pending.params.deskripsi_baru;
        if (pending.terjemahan?.deskripsi_en !== undefined) {
          updateData.deskripsi_en = pending.terjemahan.deskripsi_en;
        }
      }

      await strapiFetch(`/api/kategori-tenuns/${targetDocId}`, jwt, {
        method: "PUT",
        body: JSON.stringify({ data: updateData }),
      });

      const res = NextResponse.json({
        kind: "executed",
        tool: "ubah_produk",
        message: `Perubahan pada produk "${stillExists.nama_id}" berhasil disimpan.`,
      });
      clearPendingCookie(res);
      return res;
    }

    if (pending.tool === "hapus_produk") {
      const targetDocId = pending.target?.documentId;
      const stillExists = currentProducts.find((p) => p.documentId === targetDocId);
      if (!targetDocId || !stillExists) {
        const res = NextResponse.json(
          { kind: "text", message: "Produk tersebut sudah dihapus atau tidak ditemukan." },
          { status: 404 }
        );
        clearPendingCookie(res);
        return res;
      }

      await strapiFetch(`/api/kategori-tenuns/${targetDocId}`, jwt, {
        method: "DELETE",
      });

      const res = NextResponse.json({
        kind: "executed",
        tool: "hapus_produk",
        message: `Produk "${stillExists.nama_id}" berhasil dihapus dari katalog.`,
      });
      clearPendingCookie(res);
      return res;
    }

    const res = NextResponse.json({ kind: "error", message: "Perintah tidak dikenali." }, { status: 400 });
    clearPendingCookie(res);
    return res;
  } catch (err) {
    console.error("[/api/chatbot/confirm] Error:", err);
    if (err instanceof StrapiError) {
      return NextResponse.json(
        { kind: "error", message: `Gagal menyimpan ke katalog (${err.message}).` },
        { status: err.status >= 400 && err.status < 500 ? err.status : 502 }
      );
    }
    return NextResponse.json(
      { kind: "error", message: "Terjadi gangguan saat mengeksekusi perintah." },
      { status: 500 }
    );
  }
}