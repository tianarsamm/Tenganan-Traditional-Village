import { NextRequest, NextResponse } from "next/server";
import { getAccessToken } from "@/lib/chatbot/session";
import { strapiFetch, strapiUploadFiles, StrapiError } from "@/lib/chatbot/strapi-user";
import { matchProduct, type ProductLite } from "@/lib/chatbot/match";

export const runtime = "nodejs";

const MAX_FILES = 5;
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB per foto
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type ProductWithMedia = ProductLite & {
  gambar?: { id: number }[] | { id: number } | null;
};

type KeluargaMeResponse = {
  documentId?: string;
  is_it_staff?: boolean;
  role_type?: string;
  kategori?: ProductWithMedia[];
  kategori_tenuns?: ProductWithMedia[];
  data?: {
    documentId?: string;
    is_it_staff?: boolean;
    role_type?: string;
    kategori?: ProductWithMedia[];
    kategori_tenuns?: ProductWithMedia[];
  };
};

function extractProductQuery(message: string): string {
  return message
    .replace(
      /\b(tolong|mohon|coba|upload|unggah|tambahkan|tambah|pasang|ganti|ubah|foto|gambar|ini|ke|untuk|pada|produk)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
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

    const formData = await req.formData();
    const message = String(formData.get("message") ?? "").trim();
    const targetKeluargaDocId = String(formData.get("targetKeluargaDocId") ?? "").trim();
    const replaceExisting = formData.get("replace") === "true";
    const rawFiles = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);

    if (rawFiles.length === 0) {
      return NextResponse.json(
        { kind: "text", message: "Pilih minimal satu file gambar (JPG, PNG, atau WebP) sebelum mengirim." },
        { status: 400 }
      );
    }

    if (rawFiles.length > MAX_FILES) {
      return NextResponse.json(
        { kind: "text", message: `Maksimal ${MAX_FILES} foto dapat diunggah sekaligus.` },
        { status: 400 }
      );
    }

    for (const file of rawFiles) {
      if (!ALLOWED_TYPES.has(file.type)) {
        return NextResponse.json(
          { kind: "text", message: `Format "${file.name}" tidak didukung. Gunakan JPG, PNG, atau WebP.` },
          { status: 400 }
        );
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          { kind: "text", message: `Ukuran "${file.name}" melebihi batas 5 MB.` },
          { status: 400 }
        );
      }
    }

    // Ambil profil keluarga aktif (atau keluarga binaan jika Petugas IT Desa)
    let products: ProductWithMedia[] = [];
    if (targetKeluargaDocId) {
      const targetRes = await strapiFetch<{
        data?: { kategori?: ProductWithMedia[]; kategori_tenuns?: ProductWithMedia[] };
      }>(`/api/keluarga-tenuns/${targetKeluargaDocId}?populate[kategori][populate]=gambar`, jwt);
      const root = targetRes?.data;
      products = Array.isArray(root?.kategori)
        ? root.kategori
        : Array.isArray(root?.kategori_tenuns)
        ? root.kategori_tenuns
        : [];
    } else {
      const meRes = await strapiFetch<KeluargaMeResponse>("/api/keluarga-tenuns/me", jwt);
      const root = meRes?.data ?? meRes;
      products = Array.isArray(root?.kategori)
        ? root.kategori
        : Array.isArray(root?.kategori_tenuns)
        ? root.kategori_tenuns
        : [];
    }

    if (products.length === 0) {
      return NextResponse.json({
        kind: "text",
        message: "Katalog belum memiliki produk. Tambahkan produk terlebih dahulu lewat chat sebelum mengunggah foto.",
      });
    }

    // Tentukan produk target: jika hanya 1 produk & pesan kosong, langsung pilih; selain itu cocokkan nama
    let targetProduct: ProductWithMedia | undefined;
    const queryName = extractProductQuery(message);

    if (!queryName && products.length === 1) {
      targetProduct = products[0];
    } else if (!queryName) {
      const daftar = products.map((p, i) => `${i + 1}. ${p.nama_id}`).join("\n");
      return NextResponse.json({
        kind: "text",
        message: `Sebutkan nama produk tujuan foto ini. Contoh: "Upload foto untuk ${products[0].nama_id}".\n\nDaftar produk:\n${daftar}`,
      });
    } else {
      const m = matchProduct(queryName, products);
      if (m.status === "not_found") {
        return NextResponse.json({
          kind: "text",
          message: `Produk "${queryName}" tidak ditemukan di katalog. Pastikan nama produk sesuai daftar.`,
        });
      }
      if (m.status !== "found") {
        const list = m.candidates.map((c, i) => `${i + 1}. ${c.nama_id}`).join("\n");
        return NextResponse.json({
          kind: "text",
          message: `Ada beberapa produk yang mirip. Tulis ulang perintah dengan nama lengkap produk:\n${list}`,
        });
      }
      targetProduct = products.find((p) => p.documentId === m.product.documentId);
    }

    if (!targetProduct?.documentId) {
      return NextResponse.json({ kind: "error", message: "ID produk tidak valid." }, { status: 400 });
    }

    // 1. Unggah file ke Strapi Media Library (/api/upload)
    const uploadedIds = await strapiUploadFiles(rawFiles, jwt);

    // 2. Gabungkan dengan gambar lama kecuali diminta ganti ("replace=true")
    const existingIds = replaceExisting
      ? []
      : Array.isArray(targetProduct.gambar)
      ? targetProduct.gambar.map((g) => g.id)
      : targetProduct.gambar?.id
      ? [targetProduct.gambar.id]
      : [];

    const finalMediaIds = [...existingIds, ...uploadedIds];

    // 3. Tautkan media ke produk di Strapi
    await strapiFetch(`/api/kategori-tenuns/${targetProduct.documentId}`, jwt, {
      method: "PUT",
      body: JSON.stringify({
        data: {
          gambar: finalMediaIds,
        },
      }),
    });

    return NextResponse.json({
      kind: "executed",
      message: `${uploadedIds.length} foto berhasil diunggah dan ditautkan ke "${targetProduct.nama_id}".`,
    });
  } catch (err) {
    console.error("[/api/chatbot/upload] Error:", err);
    if (err instanceof StrapiError) {
      return NextResponse.json(
        { kind: "error", message: `Gagal mengunggah foto (${err.message}).` },
        { status: err.status >= 400 && err.status < 500 ? err.status : 502 }
      );
    }
    return NextResponse.json(
      { kind: "error", message: "Terjadi gangguan saat mengunggah foto." },
      { status: 500 }
    );
  }
}