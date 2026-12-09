import { NextRequest, NextResponse } from "next/server";
import { getAccessToken } from "@/lib/chatbot/session";
import { strapiFetch, strapiUploadFiles, StrapiError } from "@/lib/chatbot/strapi-user";
import { matchProduct, type ProductLite } from "@/lib/chatbot/match";
// Sesuaikan nama file import jika modul Gemini Anda berbeda nama
import { interpretCommand, translateProduct } from "@/lib/chatbot/gemini";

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
    const jwt = await getAccessToken();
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
    let keluargaDocId = targetKeluargaDocId;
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
      keluargaDocId = root?.documentId ?? "";
      products = Array.isArray(root?.kategori)
        ? root.kategori
        : Array.isArray(root?.kategori_tenuns)
        ? root.kategori_tenuns
        : [];
    }

    // 1. Jika ada pesan teks menyertai upload gambar, tafsirkan maksudnya lewat Gemini
    if (message) {
      const intent = await interpretCommand(message, [], true);

      if (intent.kind === "error") {
        return NextResponse.json({ kind: "error", message: intent.message }, { status: 400 });
      }

      if (intent.kind === "multi") {
        return NextResponse.json({
          kind: "text",
          message:
            "Maaf, supaya tidak keliru saya hanya bisa memproses satu produk dalam satu waktu. Mau yang mana dulu yang kita kerjakan?",
        });
      }

      // Gemini butuh klarifikasi (misal: user tulis "tambah produk Tenun Single Ikat" tapi belum sebut harga)
      if (intent.kind === "text") {
        return NextResponse.json({ kind: "text", message: intent.text });
      }

      // SKENARIO A: Membuat produk BARU lengkap dengan foto yang diunggah
      if (intent.kind === "call" && intent.name === "tambah_produk") {
        const nama = String(intent.args.nama ?? "").trim();
        const harga = Number(intent.args.harga ?? 0);
        const deskripsi = intent.args.deskripsi ? String(intent.args.deskripsi).trim() : "";

        if (!nama || !harga || harga <= 0) {
          return NextResponse.json({
            kind: "text",
            message: "Boleh sebutkan nama produk dan harganya agar saya bisa langsung menyimpannya bersama foto ini?",
          });
        }

        const dup = matchProduct(nama, products);
        if (dup.status === "found") {
          return NextResponse.json({
            kind: "text",
            message: `Produk "${dup.product.nama_id}" sudah ada di katalog. Jika ingin menambahkan foto ke produk tersebut, cukup ketik: "tambahkan gambar ini ke ${dup.product.nama_id}".`,
          });
        }

        // Upload file gambar ke Strapi Media Library
        const uploadedIds = await strapiUploadFiles(rawFiles, jwt);

        // Terjemahkan nama & deskripsi ID -> EN
        const trans = await translateProduct({ nama, deskripsi });
        const namaEn = trans.ok ? trans.data.nama_en : nama;
        const deskripsiEn = trans.ok ? trans.data.deskripsi_en : deskripsi;

        // Simpan produk baru ke Strapi beserta media gambarnya
        await strapiFetch("/api/kategori-tenuns", jwt, {
          method: "POST",
          body: JSON.stringify({
            data: {
              nama_id: nama,
              nama_en: namaEn,
              harga,
              deskripsi_id: deskripsi,
              deskripsi_en: deskripsiEn,
              gambar: uploadedIds,
              ...(keluargaDocId ? { keluarga_tenun: keluargaDocId } : {}),
            },
          }),
        });

        return NextResponse.json({
          kind: "executed",
          message: `Produk "${nama}" (Rp ${harga.toLocaleString("id-ID")}) beserta ${uploadedIds.length} foto berhasil ditambahkan ke katalog.`,
        });
      }
    }

    // 2. SKENARIO B: Menautkan foto ke produk yang SUDAH ADA di katalog
    if (products.length === 0) {
      return NextResponse.json({
        kind: "text",
        message:
          'Katalog belum memiliki produk. Untuk menambah produk baru sekaligus foto, tulis misalnya: "Tambah Selendang Single Ikat harga 2 juta deskripsi tenun asli Tenganan".',
      });
    }

    let targetProduct: ProductWithMedia | undefined;
    const queryName = extractProductQuery(message);

    if (!queryName && products.length === 1) {
      targetProduct = products[0];
    } else if (!queryName) {
      const daftar = products.map((p, i) => `${i + 1}. ${p.nama_id}`).join("\n");
      return NextResponse.json({
        kind: "text",
        message: `Foto ini ingin ditambahkan ke produk yang mana? Atau sertakan nama & harga jika ingin membuat produk baru.\n\nDaftar produk saat ini:\n${daftar}`,
      });
    } else {
      const m = matchProduct(queryName, products);
      if (m.status === "not_found") {
        return NextResponse.json({
          kind: "text",
          message: `Produk "${queryName}" belum ada di katalog. Pastikan namanya sesuai daftar, atau sertakan harga jika ingin membuatnya sebagai produk baru.`,
        });
      }
      if (m.status !== "found") {
        const list = m.candidates.map((c, i) => `${i + 1}. ${c.nama_id}`).join("\n");
        return NextResponse.json({
          kind: "text",
          message: `Ada beberapa produk yang mirip nih. Boleh tulis nama lengkap produk yang dimaksud?\n${list}`,
        });
      }
      targetProduct = products.find((p) => p.documentId === m.product.documentId);
    }

    if (!targetProduct?.documentId) {
      return NextResponse.json({ kind: "error", message: "ID produk tidak valid." }, { status: 400 });
    }

    // Unggah file ke Strapi Media Library (/api/upload)
    const uploadedIds = await strapiUploadFiles(rawFiles, jwt);

    // Gabungkan dengan gambar lama kecuali diminta ganti ("replace=true")
    const existingIds = replaceExisting
      ? []
      : Array.isArray(targetProduct.gambar)
      ? targetProduct.gambar.map((g) => g.id)
      : targetProduct.gambar?.id
      ? [targetProduct.gambar.id]
      : [];

    const finalMediaIds = [...existingIds, ...uploadedIds];

    // Tautkan media ke produk di Strapi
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