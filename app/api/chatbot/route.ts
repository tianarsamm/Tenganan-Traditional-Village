import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getAccessToken } from "@/lib/chatbot/session";
import { strapiFetch, StrapiError } from "@/lib/chatbot/strapi-user";
import { classifyLocal } from "@/lib/chatbot/classify";
import { interpretCommand, translateProduct, type HistoryItem } from "@/lib/chatbot/gemini";
import { validateCommand, formatRupiah } from "@/lib/chatbot/validate";
import {
  sealPending,
  openPending,
  PENDING_COOKIE,
  PENDING_TTL_SECONDS,
  type PendingPayload,
} from "@/lib/chatbot/pending";
import type { ProductLite } from "@/lib/chatbot/match";

export const runtime = "nodejs";

type KeluargaMeResponse = {
  documentId?: string;
  nama_keluarga?: string;
  kategori?: ProductLite[];
  kategori_tenuns?: ProductLite[];
  data?: {
    documentId?: string;
    nama_keluarga?: string;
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

function attachPendingCookie(res: NextResponse, token: string) {
  res.cookies.set(PENDING_COOKIE, token, { ...cookieOpts, maxAge: PENDING_TTL_SECONDS });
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
    let jwt = await getAccessToken();
    if (!jwt) {
      return NextResponse.json(
        { kind: "auth_required", message: "Sesi Anda telah berakhir. Silakan login kembali." },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    const chosenDocumentId =
      typeof body?.chosenDocumentId === "string" ? body.chosenDocumentId.trim() : undefined;
    const targetKeluargaDocId =
      typeof body?.targetKeluargaDocId === "string" ? body.targetKeluargaDocId.trim() : "";
    const history: HistoryItem[] = Array.isArray(body?.history) ? body.history : [];

    if (!message && !chosenDocumentId) {
      return NextResponse.json({ kind: "error", message: "Pesan tidak boleh kosong." }, { status: 400 });
    }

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

    const store = await cookies();
    const existingToken = store.get(PENDING_COOKIE)?.value;

    // 3. Jika pengguna memilih salah satu opsi dari daftar pilihan ("choose") sebelumnya
    if (chosenDocumentId) {
      if (!existingToken) {
        return NextResponse.json({
          kind: "text",
          message: "Pilihan sebelumnya sudah kedaluwarsa. Silakan ulangi perintah Anda.",
        });
      }

      const opened = openPending(existingToken, profile.keluargaDocId);
      if (!opened.ok || opened.payload.kind !== "choose") {
        const res = NextResponse.json({
          kind: "text",
          message: "Pilihan tidak valid atau sudah kedaluwarsa. Silakan ulangi perintah Anda.",
        });
        clearPendingCookie(res);
        return res;
      }

      const selected = opened.payload.options.find((o) => o.documentId === chosenDocumentId);
      if (!selected) {
        return NextResponse.json({
          kind: "text",
          message: "Produk yang dipilih tidak ada dalam daftar pilihan sebelumnya.",
        });
      }

      const resolvedArgs = { ...opened.payload.args, nama_produk: selected.nama_id };
      const reval = validateCommand(opened.payload.tool, resolvedArgs, profile.products);

      if (!reval.ok || reval.kind !== "action") {
        const res = NextResponse.json({ kind: "text", message: reval.message });
        clearPendingCookie(res);
        return res;
      }

      let payload: PendingPayload;
      if (reval.action.tool === "hapus_produk") {
        payload = {
          kind: "confirm",
          tool: "hapus_produk",
          target: reval.action.target,
          params: {},
          summary: reval.action.summary,
        };
      } else if (reval.action.tool === "ubah_produk") {
        let terjemahan: { nama_en: string; deskripsi_en: string } | undefined;
        if (reval.action.params.nama_baru || reval.action.params.deskripsi_baru) {
          const tr = await translateProduct({
            nama: reval.action.params.nama_baru ?? reval.action.target.nama_id,
            deskripsi: reval.action.params.deskripsi_baru,
          });
          if (!tr.ok) {
            const res = NextResponse.json({
              kind: "text",
              message: `Perubahan produk dibatalkan karena gagal menerjemahkan ke bahasa Inggris (${tr.message}). Silakan coba lagi.`,
            });
            clearPendingCookie(res);
            return res;
          }
          terjemahan = tr.data;
        }

        payload = {
          kind: "confirm",
          tool: "ubah_produk",
          target: reval.action.target,
          params: reval.action.params,
          summary: reval.action.summary,
          ...(terjemahan ? { terjemahan } : {}),
        };
      } else {
        const res = NextResponse.json({ kind: "error", message: "Aksi pilihan tidak valid." });
        clearPendingCookie(res);
        return res;
      }

      const { token } = sealPending(payload, profile.keluargaDocId);
      const res = NextResponse.json({
        kind: "confirm",
        summary: payload.summary,
        tool: payload.tool,
        ...(payload.kind === "confirm" && payload.terjemahan ? { terjemahan: payload.terjemahan } : {}),
      });
      attachPendingCookie(res, token);
      return res;
    }

    // 4. Klasifikasi lokal terlebih dahulu
    const local = classifyLocal(message);
    let chosenTool = local.handled ? local.tool : undefined;
    let chosenArgs = local.handled ? local.args : undefined;

    // 5. Bila lokal ragu / tidak menangani, panggil Gemini function calling
    if (!local.handled) {
      const llm = await interpretCommand(message, history);
      if (llm.kind === "error") {
        return NextResponse.json({ kind: "text", message: llm.message }, { status: 502 });
      }
      if (llm.kind === "multi") {
        return NextResponse.json({
          kind: "text",
          message: "Mohon berikan satu perintah saja dalam satu waktu agar tidak terjadi kesalahan.",
        });
      }
      if (llm.kind === "text") {
        return NextResponse.json({ kind: "text", message: llm.text });
      }
      chosenTool = llm.name;
      chosenArgs = llm.args;
    }

    // 6. Validasi usulan perintah terhadap daftar produk keluarga terkini
    const validation = validateCommand(chosenTool!, chosenArgs ?? {}, profile.products);

    if (validation.ok && validation.kind === "list") {
      const formattedList =
        validation.items.length > 0
          ? `${validation.message}\n` +
            validation.items.map((p, i) => `${i + 1}. ${p.nama_id} — ${formatRupiah(p.harga)}`).join("\n")
          : validation.message;

      const res = NextResponse.json({
        kind: "list",
        message: formattedList,
        items: validation.items,
      });
      if (existingToken) clearPendingCookie(res);
      return res;
    }

    if (!validation.ok && validation.kind === "invalid") {
      return NextResponse.json({ kind: "text", message: validation.message });
    }

    if (!validation.ok && validation.kind === "choose") {
      const choosePayload: PendingPayload = {
        kind: "choose",
        tool: chosenTool!,
        args: chosenArgs ?? {},
        options: validation.options.map((o) => ({ documentId: o.documentId, nama_id: o.nama_id })),
      };
      const { token } = sealPending(choosePayload, profile.keluargaDocId);
      const res = NextResponse.json({
        kind: "choose",
        message: validation.message,
        options: choosePayload.options,
      });
      attachPendingCookie(res, token);
      return res;
    }

    // 7. Aksi valid (tambah_produk / ubah_produk / hapus_produk)
    const action = validation.action;
    let pendingPayload: PendingPayload;

    if (action.tool === "tambah_produk") {
      const tr = await translateProduct({
        nama: action.params.nama,
        deskripsi: action.params.deskripsi,
      });

      if (!tr.ok) {
        return NextResponse.json({
          kind: "text",
          message: `Penambahan produk dibatalkan karena gagal menerjemahkan ke bahasa Inggris (${tr.message}). Silakan coba lagi.`,
        });
      }

      pendingPayload = {
        kind: "confirm",
        tool: "tambah_produk",
        params: action.params,
        summary: action.summary,
        terjemahan: tr.data,
      };
    } else if (action.tool === "ubah_produk") {
      let terjemahan: { nama_en: string; deskripsi_en: string } | undefined;
      if (action.params.nama_baru || action.params.deskripsi_baru) {
        const tr = await translateProduct({
          nama: action.params.nama_baru ?? action.target.nama_id,
          deskripsi: action.params.deskripsi_baru,
        });
        if (!tr.ok) {
          return NextResponse.json({
            kind: "text",
            message: `Perubahan produk dibatalkan karena gagal menerjemahkan ke bahasa Inggris (${tr.message}). Silakan coba lagi.`,
          });
        }
        terjemahan = tr.data;
      }

      pendingPayload = {
        kind: "confirm",
        tool: "ubah_produk",
        target: action.target,
        params: action.params,
        summary: action.summary,
        ...(terjemahan ? { terjemahan } : {}),
      };
    } else {
      pendingPayload = {
        kind: "confirm",
        tool: "hapus_produk",
        target: action.target,
        params: {},
        summary: action.summary,
      };
    }

    const { token } = sealPending(pendingPayload, profile.keluargaDocId);
    const res = NextResponse.json({
      kind: "confirm",
      summary: pendingPayload.summary,
      tool: pendingPayload.tool,
      ...(pendingPayload.terjemahan ? { terjemahan: pendingPayload.terjemahan } : {}),
    });
    attachPendingCookie(res, token);
    return res;
  } catch (err) {
    console.error("[/api/chatbot] Error:", err);
    if (err instanceof StrapiError) {
      return NextResponse.json(
        { kind: "error", message: `Gagal memuat data katalog (${err.message}).` },
        { status: err.status >= 400 && err.status < 500 ? err.status : 502 }
      );
    }
    return NextResponse.json(
      { kind: "error", message: "Terjadi gangguan saat memproses perintah. Silakan coba lagi." },
      { status: 500 }
    );
  }
}