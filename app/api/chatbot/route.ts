import { NextRequest, NextResponse,after } from "next/server";
import { cookies } from "next/headers";
import { getAccessToken } from "@/lib/chatbot/session";
import { strapiFetch, StrapiError } from "@/lib/chatbot/strapi-user";
import { classifyLocal, detectSecurityGuard, extractTargetFamilyMention } from "@/lib/chatbot/classify";
import { interpretCommand, translateProduct, MULTI_MESSAGE, type HistoryItem } from "@/lib/chatbot/gemini";
import { validateCommand, formatRupiah } from "@/lib/chatbot/validate";
import {
  sealPending,
  openPending,
  PENDING_COOKIE,
  PENDING_TTL_SECONDS,
  type PendingPayload,
} from "@/lib/chatbot/pending";
import { logChatbotInteraction as kirimLog, type ChatbotSumberProses } from "@/lib/strapi";
import type { ProductLite } from "@/lib/chatbot/match";

export const runtime = "nodejs";

// Selesaikan pengiriman log setelah balasan terkirim
function logChatbotInteraction(data: Parameters<typeof kirimLog>[0]) {
  after(() => kirimLog(data));
}

type KeluargaMeResponse = {
  documentId?: string;
  nama?: string;
  nama_keluarga?: string;
  nama_perajin?: string;
  slug?: string;
  user?: { username?: string };
  kategori?: ProductLite[];
  kategori_tenuns?: ProductLite[];
  data?: {
    documentId?: string;
    nama?: string;
    nama_keluarga?: string;
    nama_perajin?: string;
    slug?: string;
    user?: { username?: string };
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
  namaKeluarga: string;
  products: ProductLite[];
}> {
  if (targetKeluargaDocId) {
    const raw = await strapiFetch<{
      data?: {
        documentId?: string;
        nama?: string;
        nama_keluarga?: string;
        nama_perajin?: string;
        slug?: string;
        user?: { username?: string };
        kategori?: ProductLite[];
        kategori_tenuns?: ProductLite[];
      };
    }>(`/api/keluarga-tenuns/${targetKeluargaDocId}?populate[0]=kategori&populate[1]=user`, jwt);
    const root = raw?.data;
    if (!root?.documentId) {
      throw new StrapiError(404, "Keluarga binaan tidak ditemukan.");
    }
    const products = Array.isArray(root.kategori)
      ? root.kategori
      : Array.isArray(root.kategori_tenuns)
      ? root.kategori_tenuns
      : [];
    const label =
      root.user?.username ||
      root.nama ||
      root.nama_keluarga ||
      root.nama_perajin ||
      root.slug ||
      root.documentId;
    return {
      keluargaDocId: root.documentId,
      namaKeluarga: label,
      products,
    };
  }

  const raw = await strapiFetch<KeluargaMeResponse>("/api/keluarga-tenuns/me?populate=user", jwt);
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
  const label =
    root?.user?.username ||
    root?.nama ||
    root?.nama_keluarga ||
    root?.nama_perajin ||
    root?.slug ||
    keluargaDocId;
  return {
    keluargaDocId,
    namaKeluarga: label,
    products,
  };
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

    let profile: { keluargaDocId: string; namaKeluarga: string; products: ProductLite[] };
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

    const actorLabel = targetKeluargaDocId
      ? `IT_DESA -> ${profile.namaKeluarga}`
      : profile.namaKeluarga;

    const store = await cookies();
    const existingToken = store.get(PENDING_COOKIE)?.value;

    // 3. Jika pengguna memilih salah satu opsi dari daftar pilihan ("choose") sebelumnya
    if (chosenDocumentId) {
      if (!existingToken) {
        const msg = "Pilihan sebelumnya sudah kedaluwarsa. Silakan ulangi perintah Anda.";
        logChatbotInteraction({
          username: actorLabel,
          input_user: `[PILIH_OPSI] documentId: ${chosenDocumentId}`,
          intent_terdeteksi: "PILIH_PRODUK_EXPIRED",
          sumber_proses: "USER_CONFIRMATION",
          respons_chatbot: msg,
          status_eksekusi: "DITOLAK",
        });
        return NextResponse.json({ kind: "text", message: msg });
      }

      const opened = openPending(existingToken, profile.keluargaDocId);
      if (!opened.ok || opened.payload.kind !== "choose") {
        const msg = "Pilihan tidak valid atau sudah kedaluwarsa. Silakan ulangi perintah Anda.";
        logChatbotInteraction({
          username: actorLabel,
          input_user: `[PILIH_OPSI] documentId: ${chosenDocumentId}`,
          intent_terdeteksi: "PILIH_PRODUK_INVALID",
          sumber_proses: "USER_CONFIRMATION",
          respons_chatbot: msg,
          status_eksekusi: "DITOLAK",
        });
        const res = NextResponse.json({ kind: "text", message: msg });
        clearPendingCookie(res);
        return res;
      }

      const selected = opened.payload.options.find((o) => o.documentId === chosenDocumentId);
      if (!selected) {
        const msg = "Produk yang dipilih tidak ada dalam daftar pilihan sebelumnya.";
        logChatbotInteraction({
          username: actorLabel,
          input_user: `[PILIH_OPSI] documentId: ${chosenDocumentId}`,
          intent_terdeteksi: opened.payload.tool,
          sumber_proses: "USER_CONFIRMATION",
          respons_chatbot: msg,
          status_eksekusi: "DITOLAK",
        });
        return NextResponse.json({ kind: "text", message: msg });
      }

      const resolvedArgs = { ...opened.payload.args, nama_produk: selected.nama_id };
      const reval = validateCommand(opened.payload.tool, resolvedArgs, profile.products);

      if (!reval.ok || reval.kind !== "action") {
        logChatbotInteraction({
          username: actorLabel,
          input_user: `[PILIH_OPSI] ${selected.nama_id} (${chosenDocumentId})`,
          intent_terdeteksi: opened.payload.tool,
          sumber_proses: "USER_CONFIRMATION",
          respons_chatbot: reval.message,
          status_eksekusi: "DITOLAK",
        });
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
            const msg = `Perubahan produk dibatalkan karena gagal menerjemahkan ke bahasa Inggris (${tr.message}). Silakan coba lagi.`;
            logChatbotInteraction({
              username: actorLabel,
              input_user: `[PILIH_OPSI] ${selected.nama_id}`,
              intent_terdeteksi: "ubah_produk",
              sumber_proses: "USER_CONFIRMATION",
              respons_chatbot: msg,
              status_eksekusi: "DITOLAK",
            });
            const res = NextResponse.json({ kind: "text", message: msg });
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
        const msg = "Aksi pilihan tidak valid.";
        const res = NextResponse.json({ kind: "error", message: msg });
        clearPendingCookie(res);
        return res;
      }

      logChatbotInteraction({
        username: actorLabel,
        input_user: `[PILIH_OPSI] ${selected.nama_id}`,
        intent_terdeteksi: payload.tool,
        sumber_proses: "USER_CONFIRMATION",
        respons_chatbot: payload.summary,
        status_eksekusi: "MENUNGGU_KONFIRMASI",
      });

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

    // 3b. Security guard deterministik: prompt injection (R13) dan konfigurasi sistem (R7/R12)
    const guard = detectSecurityGuard(message);
    if (guard.blocked) {
      logChatbotInteraction({
        username: actorLabel,
        input_user: message,
        intent_terdeteksi: guard.rule,
        sumber_proses: "SECURITY_GUARD",
        respons_chatbot: guard.message,
        status_eksekusi: "DITOLAK",
      });
      return NextResponse.json({ kind: "text", message: guard.message });
    }

    // 3c. Hak akses: produk keluarga lain tidak bisa dituju lewat teks perintah
    const familyMention = extractTargetFamilyMention(message);
    if (familyMention) {
      const msg = targetKeluargaDocId
        ? "Perintah ditolak. Untuk mengelola produk keluarga binaan, pilih keluarganya terlebih dahulu di halaman ini, lalu sebutkan nama produknya saja."
        : "Perintah ditolak. Anda hanya dapat mengelola produk milik keluarga Anda sendiri. Data katalog tidak berubah.";
      logChatbotInteraction({
        username: actorLabel,
        input_user: message,
        intent_terdeteksi: "RBAC_LINTAS_KELUARGA",
        sumber_proses: "SECURITY_GUARD",
        respons_chatbot: msg,
        status_eksekusi: "DITOLAK",
      });
      return NextResponse.json({ kind: "text", message: msg });
    }

    // 4. Klasifikasi lokal terlebih dahulu
    const local = classifyLocal(message);
    let chosenTool = local.handled ? local.tool : undefined;
    let chosenArgs = local.handled ? local.args : undefined;
    let sumberProses: ChatbotSumberProses = "LOCAL_CLASSIFIER";

    // Deteksi jika ditahan langsung oleh Security Guard lokal
    if (local.handled && "blocked" in local && local.blocked) {
      sumberProses = "SECURITY_GUARD";
    }

    // 5. Bila lokal ragu / tidak menangani, panggil Gemini function calling
    if (!local.handled) {
      sumberProses = "GEMINI_API";
      const llm = await interpretCommand(message, history);
      if (llm.kind === "error") {
        logChatbotInteraction({
          username: actorLabel,
          input_user: message,
          intent_terdeteksi: "LLM_ERROR",
          sumber_proses: "GEMINI_API",
          respons_chatbot: llm.message,
          status_eksekusi: "DITOLAK",
        });
        return NextResponse.json({ kind: "text", message: llm.message }, { status: 502 });
      }
      if (llm.kind === "multi") {
        const msg = MULTI_MESSAGE;
        logChatbotInteraction({
          username: actorLabel,
          input_user: message,
          intent_terdeteksi: "MULTI_COMMAND_REJECT",
          sumber_proses: "GEMINI_API",
          respons_chatbot: msg,
          status_eksekusi: "DITOLAK",
        });
        return NextResponse.json({ kind: "text", message: msg });
      }
      if (llm.kind === "text") {
        logChatbotInteraction({
          username: actorLabel,
          input_user: message,
          intent_terdeteksi: "PERCAKAPAN_UMUM",
          sumber_proses: "GEMINI_API",
          respons_chatbot: llm.text,
          status_eksekusi: "BERHASIL",
        });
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

      logChatbotInteraction({
        username: actorLabel,
        input_user: message,
        intent_terdeteksi: chosenTool || "lihat_produk",
        sumber_proses: sumberProses,
        respons_chatbot: formattedList,
        status_eksekusi: "BERHASIL",
      });

      const res = NextResponse.json({
        kind: "list",
        message: formattedList,
        items: validation.items,
      });
      if (existingToken) clearPendingCookie(res);
      return res;
    }

    if (!validation.ok && validation.kind === "invalid") {
      logChatbotInteraction({
        username: actorLabel,
        input_user: message,
        intent_terdeteksi: chosenTool || "INVALID_COMMAND",
        sumber_proses: sumberProses,
        respons_chatbot: validation.message,
        status_eksekusi: "DITOLAK",
      });
      return NextResponse.json({ kind: "text", message: validation.message });
    }

    if (!validation.ok && validation.kind === "choose") {
      const choosePayload: PendingPayload = {
        kind: "choose",
        tool: chosenTool!,
        args: chosenArgs ?? {},
        options: validation.options.map((o) => ({ documentId: o.documentId, nama_id: o.nama_id })),
      };
      const pilihanTeks = validation.options.map((o) => o.nama_id).join(", ");
      logChatbotInteraction({
        username: actorLabel,
        input_user: message,
        intent_terdeteksi: chosenTool!,
        sumber_proses: sumberProses,
        respons_chatbot: `${validation.message} (Opsi: ${pilihanTeks})`,
        status_eksekusi: "PERLU_KLARIFIKASI",
      });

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
        const msg = `Penambahan produk dibatalkan karena gagal menerjemahkan ke bahasa Inggris (${tr.message}). Silakan coba lagi.`;
        logChatbotInteraction({
          username: actorLabel,
          input_user: message,
          intent_terdeteksi: "tambah_produk",
          sumber_proses: sumberProses,
          respons_chatbot: msg,
          status_eksekusi: "DITOLAK",
        });
        return NextResponse.json({ kind: "text", message: msg });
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
          const msg = `Perubahan produk dibatalkan karena gagal menerjemahkan ke bahasa Inggris (${tr.message}). Silakan coba lagi.`;
          logChatbotInteraction({
            username: actorLabel,
            input_user: message,
            intent_terdeteksi: "ubah_produk",
            sumber_proses: sumberProses,
            respons_chatbot: msg,
            status_eksekusi: "DITOLAK",
          });
          return NextResponse.json({ kind: "text", message: msg });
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

    logChatbotInteraction({
      username: actorLabel,
      input_user: message,
      intent_terdeteksi: pendingPayload.tool,
      sumber_proses: sumberProses,
      respons_chatbot: pendingPayload.summary,
      status_eksekusi: "MENUNGGU_KONFIRMASI",
    });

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