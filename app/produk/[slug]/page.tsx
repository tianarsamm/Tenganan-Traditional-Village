import { notFound } from "next/navigation";
import { getAllKeluarga, getKeluargaBySlug, localize } from "@/data/keluarga";
import KeluargaDetailGallery from "@/components/produk/KeluargaDetailGallery";

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || "https://tengananpegringsingan.com";

interface DetailPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateStaticParams() {
  const keluargaList = await getAllKeluarga();
  return keluargaList.map((k) => ({ slug: k.slug }));
}

export async function generateMetadata({ params }: DetailPageProps) {
  const { slug } = await params;
  const keluarga = await getKeluargaBySlug(slug);

  if (!keluarga) return { title: "Tidak Ditemukan" };

  const nama = localize(keluarga.namaKeluarga, "id");
  const gambarPertama = keluarga.kategori?.[0]?.gambar?.[0];
  const ogImageUrl = gambarPertama
    ? gambarPertama.startsWith("http")
      ? gambarPertama
      : `${SITE_URL}${gambarPertama}`
    : `${SITE_URL}/og-image.png`;

  const description = `Koleksi asli Kain Tenun Ikat Ganda Gringsing karya ${nama}, pengrajin tradisional Desa Adat Tenganan Pegringsingan, Karangasem, Bali.`;

  return {
    title: `Kain Tenun Gringsing - ${nama}`,
    description,
    alternates: {
      canonical: `${SITE_URL}/produk/${slug}`,
    },
    openGraph: {
      title: `Kain Tenun Gringsing - ${nama} | Desa Adat Tenganan`,
      description,
      url: `${SITE_URL}/produk/${slug}`,
      images: [{ url: ogImageUrl, alt: `Kain Tenun Gringsing ${nama}` }],
    },
  };
}

export default async function KeluargaDetailPage({ params }: DetailPageProps) {
  const { slug } = await params;
  const keluarga = await getKeluargaBySlug(slug);

  if (!keluarga) notFound();

  const nama = localize(keluarga.namaKeluarga, "id");
  const gambarPertama = keluarga.kategori?.[0]?.gambar?.[0];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Store",
    name: `Galeri Tenun Gringsing - ${nama}`,
    description: `Pengrajin dan galeri kain tenun ikat ganda Gringsing asli di Desa Adat Tenganan Pegringsingan (${nama}).`,
    url: `${SITE_URL}/produk/${slug}`,
    image: gambarPertama || `${SITE_URL}/og-image.png`,
    address: {
      "@type": "PostalAddress",
      streetAddress: "Desa Adat Tenganan Pegringsingan",
      addressLocality: "Manggis",
      addressRegion: "Bali",
      addressCountry: "ID",
    },
  };

  return (
    <main className="relative z-0 min-h-screen bg-(--color-cream) px-6 py-16 md:px-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <div className="mx-auto max-w-6xl">
        <KeluargaDetailGallery keluarga={keluarga} />
      </div>
    </main>
  );
}