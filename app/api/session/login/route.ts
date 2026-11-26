import { NextRequest, NextResponse } from "next/server";
import { loginAndStoreSession } from "@/lib/chatbot/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const rawIdentifier = body?.identifier ?? body?.username;
  const password = typeof body?.password === "string" ? body.password : undefined;

  if (typeof rawIdentifier !== "string" || !rawIdentifier.trim()) {
    return NextResponse.json({ message: "Username wajib diisi." }, { status: 400 });
  }

  const r = await loginAndStoreSession(rawIdentifier.trim(), password);
  if (!r.ok) {
    const status = r.status === 400 || r.status === 401 ? 401 : 502;
    const defaultMsg = password
      ? "Username atau password salah."
      : "Username tidak ditemukan atau akun memerlukan password.";

    return NextResponse.json(
      { message: status === 401 ? (r.message || defaultMsg) : "Layanan login tidak tersedia." },
      { status }
    );
  }

  return NextResponse.json({ ok: true, user: r.user });
}