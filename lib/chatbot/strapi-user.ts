// Helper memanggil Strapi dengan token PENGGUNA (bukan token admin),
// sehingga pemeriksaan izin dan kepemilikan di Strapi tetap berlaku.

export class StrapiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function strapiFetch<T = unknown>(
  path: string,
  jwt: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${process.env.STRAPI_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${jwt}`,
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });

  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = await res.json();
      msg = body?.error?.message ?? msg;
    } catch {}
    throw new StrapiError(res.status, msg);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function strapiUploadFiles(files: File[], jwt: string): Promise<number[]> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file, file.name);
  }

  const res = await fetch(`${process.env.STRAPI_URL}/api/upload`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
    body: formData,
    cache: "no-store",
  });

  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = await res.json();
      msg = body?.error?.message ?? msg;
    } catch {}
    throw new StrapiError(res.status, msg);
  }

  const uploaded = (await res.json()) as { id: number }[];
  return uploaded.map((f) => f.id);
}