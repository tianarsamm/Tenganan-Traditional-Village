import { getTentangDesa } from "@/data/tentang";
import TentangPageClient from "./TentangPageClient";

export const metadata = {
  title: "Sejarah & Budaya Desa Adat Tenganan Pegringsingan",
  description:
    "Mengenal sejarah, tradisi Bali Aga, sistem sosial, dan warisan budaya tenun ikat ganda Gringsing di Desa Adat Tenganan Pegringsingan, Karangasem.",
  alternates: { canonical: "/tentang" },
};

export default async function TentangPage() {
  const tentang = await getTentangDesa();
  return <TentangPageClient tentang={tentang} />;
}