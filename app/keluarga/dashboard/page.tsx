'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { fetchMyKeluarga, getToken, logoutLengkap } from '@/lib/auth';
import KatalogChatbot from '@/components/keluarga/KatalogChatbot';

interface GambarStrapi {
  id: number;
  url: string;
  alternativeText?: string | null;
}

interface Produk {
  id: number;
  documentId?: string;
  nama_id: string;
  nama_en?: string;
  harga: number;
  deskripsi_id?: string;
  deskripsi_en?: string;
  gambar?: GambarStrapi[] | GambarStrapi | null;
}

interface KeluargaDashboard {
  nama_keluarga_id: string;
  kategori?: Produk[];
}

const STRAPI_URL =
  process.env.NEXT_PUBLIC_STRAPI_URL || 'https://cms.tengananpegringsingan.com';

function mediaUrl(url: string) {
  return url.startsWith('http') ? url : `${STRAPI_URL}${url}`;
}

function getImages(gambar: Produk['gambar']): GambarStrapi[] {
  if (!gambar) return [];
  const list = Array.isArray(gambar) ? gambar : [gambar];
  return list.filter((g) => g && g.url);
}

export default function DashboardKeluargaPage() {
  const router = useRouter();
  const [keluarga, setKeluarga] = useState<KeluargaDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState<'chat' | 'catalog'>('chat');
  const [catalogUpdatedNotice, setCatalogUpdatedNotice] = useState(false);
  const [prefill, setPrefill] = useState<{ text: string; seq: number } | null>(null);

  const loadData = useCallback(() => {
    fetchMyKeluarga()
      .then(setKeluarga)
      .catch(() => router.push('/keluarga/login'))
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    if (!getToken()) {
      router.push('/keluarga/login');
      return;
    }
    loadData();
  }, [loadData, router]);

  const handleCatalogUpdated = useCallback(() => {
    loadData();
    setCatalogUpdatedNotice(true);
  }, [loadData]);

  function handleSelectProductForChat(namaId: string) {
    setPrefill({ text: `Ubah produk ${namaId} `, seq: Date.now() });
    setMobileTab('chat');
  }

  function handleEditDescriptionForChat(namaId: string) {
    setPrefill({ text: `Ubah deskripsi ${namaId} menjadi `, seq: Date.now() });
    setMobileTab('chat');
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--color-cream) p-6">
        <p className="text-sm text-(--color-text-muted)">Memuat ruang keluarga...</p>
      </main>
    );
  }

  const produkList: Produk[] = keluarga?.kategori || [];

  return (
    <main className="min-h-screen bg-(--color-cream)">
      {/* Header */}
      <header className="bg-(--color-dark) px-6 py-5 text-white md:px-10">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div>
            <h1 className="mt-1 text-xl font-bold sm:text-2xl">Halo, {keluarga?.nama_keluarga_id}</h1>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/keluarga/ganti-password"
              className="border border-white/20 px-3 py-2 text-sm text-white/75 transition-colors hover:border-(--color-terracotta) hover:text-white"
            >
              Ganti password
            </Link>
            <button
              onClick={async () => {
                await logoutLengkap();
                router.push('/keluarga/login');
              }}
              className="border border-white/20 px-3 py-2 text-sm text-white/75 transition-colors hover:border-(--color-terracotta) hover:text-white"
            >
              Keluar
            </button>
          </div>
        </div>
      </header>

      {/* Navigasi Tab Khusus Mobile */}
      <div className="border-b border-(--color-dark)/15 bg-(--color-card) px-6 lg:hidden">
        <div className="mx-auto flex max-w-7xl">
          <button
            type="button"
            onClick={() => setMobileTab('chat')}
            className={`flex-1 border-b-2 py-3.5 text-center text-sm font-medium transition-colors ${
              mobileTab === 'chat'
                ? 'border-(--color-terracotta) text-(--color-terracotta)'
                : 'border-transparent text-(--color-text-muted)'
            }`}
          >
            Asisten Chat
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileTab('catalog');
              setCatalogUpdatedNotice(false);
            }}
            className={`flex flex-1 items-center justify-center gap-2 border-b-2 py-3.5 text-sm font-medium transition-colors ${
              mobileTab === 'catalog'
                ? 'border-(--color-terracotta) text-(--color-terracotta)'
                : 'border-transparent text-(--color-text-muted)'
            }`}
          >
            <span>Katalog ({produkList.length})</span>
            {catalogUpdatedNotice && (
              <span className="h-2 w-2 rounded-full bg-(--color-terracotta)" title="Katalog diperbarui" />
            )}
          </button>
        </div>
      </div>

      {/* Konten Utama Split-Screen */}
      <div className="mx-auto max-w-7xl px-6 py-6 md:px-10 md:py-8">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
          {/* Kolom Kiri: Sticky langsung pada grid item agar diam saat produk di kanan di-scroll */}
          <div
            className={`${
              mobileTab === 'chat' ? 'block' : 'hidden lg:block'
            } lg:sticky lg:top-6 lg:self-start`}
          >
            <KatalogChatbot onCatalogUpdated={handleCatalogUpdated} prefill={prefill} />
          </div>

          {/* Kolom Kanan: Pratinjau Katalog Langsung (Read-Only) */}
          <section
            aria-label="Pratinjau Katalog Aktif"
            className={mobileTab === 'catalog' ? 'block' : 'hidden lg:block'}
          >
            <div className="mb-6 flex flex-col justify-between gap-2 border-b border-(--color-dark)/10 pb-4 sm:flex-row sm:items-end">
              <div>
                <p className="text-xs font-medium uppercase tracking-[0.22em] text-(--color-terracotta)">
                  Pratinjau Langsung
                </p>
                <h2 className="mt-1 text-2xl font-bold text-(--color-text)">
                  Katalog aktif Anda ({produkList.length})
                </h2>
              </div>
              <p className="text-xs text-(--color-text-muted)">
                Otomatis diperbarui setelah konfirmasi di asisten chat.
              </p>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              {produkList.length === 0 && (
                <div className="border border-dashed border-(--color-dark)/20 bg-(--color-card) px-6 py-12 text-center sm:col-span-2">
                  <p className="text-sm font-medium text-(--color-text)">Belum ada produk di katalog Anda.</p>
                  <p className="mt-1.5 text-xs text-(--color-text-muted)">
                    Mulai dengan mengetik perintah di Asisten Tenun, misalnya: &ldquo;Tambah produk Kain Gringsing
                    Lubeng harga 2 juta&rdquo;.
                  </p>
                </div>
              )}

              {produkList.map((produk) => {
                const images = getImages(produk.gambar);
                const cover = images[0];

                return (
                  <article
                    key={produk.id}
                    className="flex flex-col overflow-hidden border border-(--color-dark)/10 bg-(--color-card) shadow-sm"
                  >
                    <div className="relative aspect-4/3 w-full overflow-hidden bg-(--color-cream)">
                      {cover ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={mediaUrl(cover.url)}
                          alt={cover.alternativeText || produk.nama_id}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-4 text-center text-(--color-text-muted)">
                          <svg
                            width="28"
                            height="28"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            aria-hidden="true"
                          >
                            <rect x="3" y="4" width="18" height="16" rx="1" />
                            <circle cx="9" cy="10" r="1.5" />
                            <path d="M21 16l-5-5-8 8" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          <span className="text-xs font-medium">Belum ada foto</span>
                          <span className="text-[11px] opacity-75">Lengkapi foto melalui chat</span>
                        </div>
                      )}
                      {images.length > 1 && (
                        <span className="absolute right-2 top-2 bg-black/60 px-2 py-0.5 text-xs font-medium text-white">
                          {images.length} foto
                        </span>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-(--color-terracotta)">
                          Koleksi tenun
                        </p>
                        <h3 className="mt-1.5 text-base font-bold text-(--color-text)">{produk.nama_id}</h3>
                        {produk.nama_en && (
                          <p className="mt-0.5 text-xs italic text-(--color-text-muted)">EN: {produk.nama_en}</p>
                        )}
                        <p className="mt-2 text-sm font-semibold text-(--color-text)">
                          Rp {produk.harga.toLocaleString('id-ID')}
                        </p>

                        {/* Deskripsi Lengkap Bahasa Indonesia & Inggris */}
                        {produk.deskripsi_id || produk.deskripsi_en ? (
                          <div className="mt-3 space-y-1.5 border-t border-(--color-dark)/10 pt-2.5 text-xs leading-relaxed">
                            {produk.deskripsi_id && (
                              <p className="whitespace-pre-line text-(--color-text)">
                                {produk.deskripsi_id}
                              </p>
                            )}
                            {produk.deskripsi_en && (
                              <p className="whitespace-pre-line italic text-(--color-text-muted)">
                                <span className="font-medium not-italic">EN:</span> {produk.deskripsi_en}
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="mt-2.5 text-xs italic text-(--color-text-muted)/75">
                            Belum ada deskripsi produk.
                          </p>
                        )}
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-(--color-dark)/10 pt-3">
                        <button
                          type="button"
                          onClick={() => handleSelectProductForChat(produk.nama_id)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-(--color-text-muted) transition-colors hover:text-(--color-terracotta)"
                        >
                          <span>Pilih di chat</span>
                          <span aria-hidden="true">&rarr;</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditDescriptionForChat(produk.nama_id)}
                          className="text-xs font-medium text-(--color-terracotta) hover:underline"
                        >
                          {produk.deskripsi_id ? 'Ubah deskripsi' : '+ Tambah deskripsi'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}