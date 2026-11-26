// Jalankan: npm run chatbot:ping -- gemini-3.5-flash-lite gemini-3.1-flash-lite
const key = process.env.GEMINI_API_KEY;
const models = process.argv.slice(2);
if (!key) {
  console.error("GEMINI_API_KEY belum diisi di .env.local");
  process.exit(1);
}
if (models.length === 0) {
  console.error("Beri minimal satu ID model sebagai argumen.");
  process.exit(1);
}

for (const model of models) {
  const t0 = performance.now();
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Balas satu kata: siap" }] }],
        generationConfig: { temperature: 0 },
      }),
    }
  );
  const ms = Math.round(performance.now() - t0);
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? "";
  console.log(
    `${res.ok ? "OK    " : "GAGAL "} ${model} | HTTP ${res.status} | ${ms} ms | ${
      res.ok ? JSON.stringify(text.trim()) : json?.error?.message
    }`
  );
}