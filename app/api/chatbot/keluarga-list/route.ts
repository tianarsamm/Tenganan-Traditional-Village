import { NextResponse } from "next/server";
import { getAccessToken } from "@/lib/chatbot/session";
import { strapiFetch } from "@/lib/chatbot/strapi-user";

export const runtime = "nodejs";

type KeluargaItem = {
  id: number;
  documentId: string;
  nama_keluarga_id: string;
};

export async function GET() {
  const jwt = await getAccessToken();
  if (!jwt) {
    return NextResponse.json({ isItStaff: false, list: [] }, { status: 401 });
  }

  try {
    // Cek profil user login (/api/users/me?populate=role)
    const me = await strapiFetch<{ role?: { name?: string; type?: string } }>(
      "/api/users/me?populate=role",
      jwt
    );
    const roleName = (me?.role?.name ?? me?.role?.type ?? "").toLowerCase();
    const isItStaff = roleName.includes("it") || roleName.includes("petugas") || roleName.includes("admin");

    if (!isItStaff) {
      return NextResponse.json({ isItStaff: false, list: [] });
    }

    const res = await strapiFetch<{ data?: KeluargaItem[] }>(
      "/api/keluarga-tenuns?fields[0]=nama_keluarga_id&pagination[pageSize]=50&sort=nama_keluarga_id:asc",
      jwt
    );
    return NextResponse.json({
      isItStaff: true,
      list: Array.isArray(res?.data) ? res.data : [],
    });
  } catch {
    return NextResponse.json({ isItStaff: false, list: [] });
  }
}