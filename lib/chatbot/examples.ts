// Contoh perintah per fungsi. Dipakai klasifikasi lokal (TF-IDF + cosine similarity).
// Tambahkan contoh baru dari hasil validasi bersama desa (tahap 8 rencana pelaksanaan).

export type ToolName = "lihat_produk" | "tambah_produk" | "ubah_produk" | "hapus_produk";

export const EXAMPLES: Record<ToolName, string[]> = {
  lihat_produk: [
    "lihat produk saya",
    "tampilkan produk saya",
    "lihat semua produk",
    "tunjukkan daftar produk",
    "daftar produk saya",
    "lihat dagangan saya",
    "coba lihat produk yang ada",
    "tampilkan produk kain biru",
    "lihat kain gringsing",
    "produk apa saja yang saya punya",
  ],
  tambah_produk: [
    "tambah produk kain gringsing harga 2 juta",
    "tambahkan kain tenun biru harga 750 ribu",
    "tambah kain baru harga 1 juta",
    "tambah selendang tenun harga 500 ribu",
    "tambahkan produk baru kain merah harga 1500000",
    "masukkan produk kain hitam harga 2 juta",
    "tambah produk selendang harga rp 350000",
    "tolong tambah kain tenun harga 900 ribu",
    "tambahkan kain gringsing hitam dengan harga 3 juta",
    "tambah produk baru",
  ],
  ubah_produk: [
    "ubah harga kain gringsing merah jadi 1 juta",
    "ganti harga kain biru menjadi 800 ribu",
    "ubah harga selendang tenun jadi 400 ribu",
    "ganti harga produk kain hitam ke 2 juta",
    "tolong ubah harga kain merah jadi 1,5 juta",
    "ubah nama kain biru menjadi kain tenun biru",
    "ganti deskripsi kain gringsing",
    "edit produk kain merah",
    "ubah produk kain gringsing",
    "ralat harga kain biru jadi 600 ribu",
    "update harga selendang jadi 450 ribu",
    "koreksi harga kain hitam menjadi 2 juta",
  ],
  hapus_produk: [
    "hapus produk kain biru",
    "hapus kain gringsing merah",
    "tolong hapus selendang tenun",
    "buang produk kain hitam",
    "hapus produk selendang",
    "singkirkan kain merah dari daftar produk",
    "hapus kain tenun biru dari katalog",
    "hapus produk yang kain hitam",
    "delete produk kain gringsing",
    "hapus kain merah",
  ],
};