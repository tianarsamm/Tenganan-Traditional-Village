// Jalankan: npm run chatbot:models
const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error("GEMINI_API_KEY belum diisi di .env.local");
  process.exit(1);
}

let pageToken = "";
const found = [];

do {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100" +
    (pageToken ? `&pageToken=${pageToken}` : "");
  const res = await fetch(url, { headers: { "x-goog-api-key": key } });
  const json = await res.json();
  if (!res.ok) {
    console.error("Gagal:", res.status, json?.error?.message);
    process.exit(1);
  }
  for (const m of json.models ?? []) {
    if ((m.supportedGenerationMethods ?? []).includes("generateContent")) {
      found.push(m.name.replace("models/", ""));
    }
  }
  pageToken = json.nextPageToken ?? "";
} while (pageToken);

console.log("Model yang mendukung generateContent:\n");
found.sort().forEach((n) => console.log(" -", n));
console.log("\nKandidat (filter 'flash'):");
found.filter((n) => n.includes("flash")).forEach((n) => console.log(" *", n));