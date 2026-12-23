const url = process.env.STRAPI_URL.replace(/\/$/, "");
const res = await fetch(`${url}/api/chatbot-logs?sort=id:desc&pagination[pageSize]=12`, {
  headers: { Authorization: `Bearer ${process.env.STRAPI_API_TOKEN}` },
});
const json = await res.json();
console.log(`HTTP ${res.status}`);
for (const x of json.data ?? []) {
  console.log(`${x.id} | ${x.createdAt} | ${x.status_eksekusi} | ${x.sumber_proses} | ${x.input_user}`);
}