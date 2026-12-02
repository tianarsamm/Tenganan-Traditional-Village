import { NextRequest, NextResponse } from "next/server";
import { loginAndStoreSession } from "@/lib/chatbot/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const rawIdentifier = body?.identifier ?? body?.username;
  const password = typeof body?.password === "string" ? body.password : "";

  if (typeof rawIdentifier !== "string" || !rawIdentifier.trim()) {
    return NextResponse.json({ message: "Username atau email wajib diisi." }, { status: 400 });
  }
  if (!password) {
    return NextResponse.json({ message: "Password wajib diisi." }, { status: 400 });
  }

  const r = await loginAndStoreSession(rawIdentifier.trim(), password);
  if (!r.ok) {
    const status = r.status === 400 || r.status === 401 ? 401 : 502;
    return NextResponse.json(
      { message: status === 401 ? (r.message || "Username atau password salah.") : "Layanan login tidak tersedia." },
      { status }
    );
  }

  return NextResponse.json({ ok: true, user: r.user });
}