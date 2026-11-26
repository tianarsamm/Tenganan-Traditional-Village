import { NextRequest, NextResponse } from "next/server";
import { loginAndStoreSession } from "@/lib/chatbot/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const { identifier, password } = body ?? {};
  if (typeof identifier !== "string" || typeof password !== "string" || !identifier || !password) {
    return NextResponse.json({ message: "Data login tidak lengkap." }, { status: 400 });
  }

  const r = await loginAndStoreSession(identifier.trim(), password);
  if (!r.ok) {
    const status = r.status === 400 || r.status === 401 ? 401 : 502;
    return NextResponse.json(
      { message: status === 401 ? "Username atau password salah." : "Layanan login tidak tersedia." },
      { status }
    );
  }
  return NextResponse.json({ ok: true, user: r.user });
}