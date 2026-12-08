'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';

type ChooseOption = {
  documentId: string;
  nama_id: string;
};

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  kind?: 'text' | 'list' | 'confirm' | 'choose' | 'executed' | 'cancelled' | 'auth_required' | 'error';
  source?: 'local' | 'llm';
  options?: ChooseOption[];
  terjemahan?: { nama_en: string; deskripsi_en: string };
  resolved?: boolean;
};

interface KatalogChatbotProps {
  onCatalogUpdated: () => void;
  prefill?: { text: string; seq: number } | null;
  targetKeluargaDocId?: string;
  targetKeluargaName?: string;
}

const QUICK_PROMPTS = [
  'lihat produk saya',
  'tambah kain gringsing merah harga 2 juta deskripsi motif klasik pewarna alam',
  'ubah deskripsi kain gringsing merah menjadi tenun ikat ganda khas Tenganan',
  'ganti harga kain gringsing merah jadi 1,8 juta',
  'hapus kain gringsing merah',
];

export default function KatalogChatbot({
  onCatalogUpdated,
  prefill,
  targetKeluargaDocId,
  targetKeluargaName,
}: KatalogChatbotProps) {
  const [input, setInput] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Halo! Seluruh pengelolaan katalog dilakukan lewat percakapan ini — termasuk melihat, menambah, mengubah harga/nama/deskripsi, menghapus produk, serta mengunggah foto kain tenun (klik ikon foto di kiri kolom ketik).',
      kind: 'text',
    },
  ]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filePreviews = useMemo(
    () => selectedFiles.map((f) => URL.createObjectURL(f)),
    [selectedFiles]
  );

  useEffect(() => {
    return () => filePreviews.forEach((u) => URL.revokeObjectURL(u));
  }, [filePreviews]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  useEffect(() => {
    if (!prefill) return;
    setInput(prefill.text);
    inputRef.current?.focus();
  }, [prefill]);

  async function handleCopyMessage(msgId: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(msgId);
      setTimeout(() => setCopiedId((prev) => (prev === msgId ? null : prev)), 2000);
    } catch {
      setInput(text);
      inputRef.current?.focus();
    }
  }

  function clearSelectedFiles() {
    setSelectedFiles([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function buildHistory(list: ChatMessage[]) {
    return list
      .filter((m) => m.id !== 'welcome')
      .slice(-4)
      .map((m) => ({
        role: m.role === 'user' ? ('user' as const) : ('model' as const),
        text: m.text,
      }));
  }

  function markPreviousInteractiveResolved(list: ChatMessage[]): ChatMessage[] {
    return list.map((m) =>
      (m.kind === 'confirm' || m.kind === 'choose') && !m.resolved ? { ...m, resolved: true } : m
    );
  }

  async function handleSend(textToSend: string) {
    const trimmed = textToSend.trim();
    if ((!trimmed && selectedFiles.length === 0) || sending) return;

    // Jalur unggah foto produk (/api/chatbot/upload)
    if (selectedFiles.length > 0) {
      const filesToUpload = [...selectedFiles];
      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: trimmed || `Unggah ${filesToUpload.length} foto produk`,
      };

      setMessages((prev) => [...markPreviousInteractiveResolved(prev), userMsg]);
      setInput('');
      clearSelectedFiles();
      setSending(true);

      try {
        const fd = new FormData();
        fd.append('message', trimmed);
        if (targetKeluargaDocId) fd.append('targetKeluargaDocId', targetKeluargaDocId);
        for (const f of filesToUpload) fd.append('files', f);

        const res = await fetch('/api/chatbot/upload', {
          method: 'POST',
          body: fd,
        });
        const data = await res.json().catch(() => ({}));

        if (data.kind === 'executed') {
          onCatalogUpdated();
        }

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.message || 'Proses unggah selesai.',
            kind: data.kind || 'text',
          },
        ]);
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: 'Gagal mengunggah foto ke server. Periksa koneksi Anda.',
            kind: 'error',
          },
        ]);
      } finally {
        setSending(false);
      }
      return;
    }

    // Jalur perintah teks (/api/chatbot)
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };

    const nextMessages = [...markPreviousInteractiveResolved(messages), userMsg];
    setMessages(nextMessages);
    setInput('');
    setSending(true);

    try {
      const res = await fetch('/api/chatbot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: buildHistory(nextMessages),
          ...(targetKeluargaDocId ? { targetKeluargaDocId } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 401 || data.kind === 'auth_required') {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.message || 'Sesi chatbot berakhir. Silakan login ulang.',
            kind: 'auth_required',
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.summary || data.message || 'Tidak ada respons.',
          kind: data.kind || 'text',
          source: data.source,
          options: data.options,
          terjemahan: data.terjemahan,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: 'Gagal terhubung ke server. Periksa koneksi internet Anda.',
          kind: 'error',
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function handleChooseOption(msgId: string, option: ChooseOption) {
    if (sending) return;

    setMessages((prev) => [
      ...prev.map((m) => (m.id === msgId ? { ...m, resolved: true } : m)),
      { id: `u-${Date.now()}`, role: 'user', text: `Pilih: ${option.nama_id}` },
    ]);
    setSending(true);

    try {
      const res = await fetch('/api/chatbot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chosenDocumentId: option.documentId,
          ...(targetKeluargaDocId ? { targetKeluargaDocId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.summary || data.message || 'Pilihan diproses.',
          kind: data.kind || 'text',
          terjemahan: data.terjemahan,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: 'Gagal memproses pilihan produk.',
          kind: 'error',
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function handleConfirm(msgId: string, confirm: boolean) {
    if (sending) return;

    setMessages((prev) => [
      ...prev.map((m) => (m.id === msgId ? { ...m, resolved: true } : m)),
      { id: `u-${Date.now()}`, role: 'user', text: confirm ? 'Ya, simpan' : 'Batal' },
    ]);
    setSending(true);

    try {
      const res = await fetch('/api/chatbot/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm,
          ...(targetKeluargaDocId ? { targetKeluargaDocId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401 || data.kind === 'auth_required') {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.message || 'Sesi chatbot berakhir. Silakan login ulang.',
            kind: 'auth_required',
          },
        ]);
        return;
      }

      if (data.kind === 'executed') {
        onCatalogUpdated();
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.message || (confirm ? 'Perubahan berhasil disimpan.' : 'Perubahan dibatalkan.'),
          kind: data.kind || 'text',
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: 'Gagal menyimpan konfirmasi ke katalog.',
          kind: 'error',
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-label="Asisten Chatbot Katalog"
      className="flex h-[calc(100vh-11.5rem)] min-h-[30rem] flex-col border border-(--color-dark)/15 bg-(--color-card) shadow-lg shadow-(--color-dark)/5 lg:sticky lg:top-6 lg:h-[calc(100vh-8.5rem)]"
    >
      {/* Header Panel Chat */}
      <div className="flex items-center justify-between bg-(--color-dark) px-5 py-4 text-white">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.24em] text-(--color-terracotta)">
            {targetKeluargaName ? `Jalur Petugas IT • ${targetKeluargaName}` : 'Pusat Kendali Katalog'}
          </p>
          <h2 className="mt-0.5 text-base font-bold">Asisten Tenun</h2>
        </div>
        <span className="inline-flex items-center gap-1.5 border border-white/15 px-2.5 py-1 text-[11px] text-white/75">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Aktif
        </span>
      </div>

      {/* Area Percakapan */}
      <div ref={scrollRef} className="flex-1 space-y-3.5 overflow-y-auto bg-(--color-cream)/65 p-4 sm:p-5">
        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[90%] whitespace-pre-line px-4 py-3 text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'bg-(--color-dark) text-white'
                  : 'border border-(--color-dark)/10 bg-white text-(--color-text) shadow-xs'
              }`}
            >
              {m.text}

              {m.kind === 'confirm' && m.terjemahan && (
                <div className="mt-2.5 border-t border-(--color-dark)/10 pt-2 text-xs text-(--color-text-muted)">
                  <p className="font-medium text-(--color-text)">Terjemahan Inggris (otomatis):</p>
                  <p className="mt-0.5">Nama: {m.terjemahan.nama_en}</p>
                  {m.terjemahan.deskripsi_en && <p className="mt-0.5">Deskripsi: {m.terjemahan.deskripsi_en}</p>}
                </div>
              )}

              {/* Tombol konfirmasi */}
              {m.kind === 'confirm' && !m.resolved && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => handleConfirm(m.id, true)}
                    className="bg-(--color-terracotta) px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-(--color-terracotta-hover) disabled:opacity-50"
                  >
                    Ya, simpan
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => handleConfirm(m.id, false)}
                    className="border border-(--color-dark)/20 px-3.5 py-2 text-xs font-medium text-(--color-text-muted) transition-colors hover:text-(--color-text) disabled:opacity-50"
                  >
                    Batal
                  </button>
                </div>
              )}

              {m.kind === 'choose' && !m.resolved && m.options && (
                <div className="mt-2.5 flex flex-col gap-1.5">
                  {m.options.map((opt) => (
                    <button
                      key={opt.documentId}
                      type="button"
                      disabled={sending}
                      onClick={() => handleChooseOption(m.id, opt)}
                      className="border border-(--color-dark)/15 bg-(--color-cream) px-3 py-2 text-left text-xs font-medium text-(--color-text) transition-colors hover:border-(--color-terracotta) hover:text-(--color-terracotta) disabled:opacity-50"
                    >
                      {opt.nama_id}
                    </button>
                  ))}
                </div>
              )}

              {m.kind === 'auth_required' && (
                <div className="mt-2.5">
                  <Link
                    href="/keluarga/login"
                    className="inline-block bg-(--color-terracotta) px-3.5 py-1.5 text-xs font-medium text-white hover:bg-(--color-terracotta-hover)"
                  >
                    Login ulang
                  </Link>
                </div>
              )}
            </div>

            {m.role === 'user' && (
              <button
                type="button"
                onClick={() => handleCopyMessage(m.id, m.text)}
                title="Salin perintah"
                className="mt-1 inline-flex items-center gap-1 text-[11px] text-(--color-text-muted) transition-colors hover:text-(--color-terracotta)"
              >
                {copiedId === m.id ? (
                  <>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <rect x="9" y="9" width="13" height="13" rx="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                    <span>Salin</span>
                  </>
                )}
              </button>
            )}
          </div>
        ))}

        {sending && (
          <div className="flex items-start">
            <div className="border border-(--color-dark)/10 bg-white px-4 py-2.5 text-xs italic text-(--color-text-muted)">
              Memproses...
            </div>
          </div>
        )}
      </div>

      {/* Pratinjau Foto yang Akan Diunggah */}
      {filePreviews.length > 0 && (
        <div className="border-t border-(--color-dark)/10 bg-white px-4 py-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-(--color-text)">
              {selectedFiles.length} foto siap diunggah (tulis nama produk tujuan):
            </span>
            <button
              type="button"
              onClick={clearSelectedFiles}
              className="text-xs font-medium text-red-700 hover:underline"
            >
              Hapus
            </button>
          </div>
          <div className="flex gap-2 overflow-x-auto">
            {filePreviews.map((src, idx) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={src}
                src={src}
                alt={`Preview ${idx + 1}`}
                className="h-14 w-14 shrink-0 border border-(--color-terracotta) object-cover"
              />
            ))}
          </div>
        </div>
      )}

      {/* Contoh perintah sederhana */}
      {filePreviews.length === 0 && (
        <div className="border-t border-(--color-dark)/10 bg-(--color-card) px-4 py-2.5">
          <p className="mb-1.5 text-[11px] font-medium text-(--color-text-muted)">Contoh perintah:</p>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={sending}
                onClick={() => handleSend(q)}
                className="shrink-0 border border-(--color-dark)/15 bg-white px-2.5 py-1 text-[11px] text-(--color-text-muted) transition-colors hover:border-(--color-terracotta) hover:text-(--color-terracotta) disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Input Perintah + Tombol Lampirkan Foto */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend(input);
        }}
        className="flex items-center gap-2 border-t border-(--color-dark)/10 bg-white p-3.5"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          onChange={(e) => {
            if (e.target.files) setSelectedFiles(Array.from(e.target.files));
          }}
          className="sr-only"
          id="chat-upload-foto"
        />
        <label
          htmlFor="chat-upload-foto"
          title="Unggah foto kain tenun"
          className="inline-flex shrink-0 cursor-pointer items-center justify-center border border-(--color-dark)/15 bg-(--color-cream) p-2.5 text-(--color-text) transition-colors hover:border-(--color-terracotta) hover:text-(--color-terracotta)"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="1.5" />
            <circle cx="8.5" cy="9.5" r="1.5" />
            <path d="M21 15l-5-5-8 8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </label>

        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder={
            selectedFiles.length > 0
              ? 'Nama produk tujuan foto ini...'
              : 'Tulis perintah katalog atau unggah foto...'
          }
          className="min-w-0 flex-1 border border-(--color-dark)/15 bg-(--color-cream)/40 px-3.5 py-2.5 text-sm text-(--color-text) outline-none transition-colors placeholder:text-(--color-text-muted)/60 focus:border-(--color-terracotta)"
        />
        <button
          type="submit"
          disabled={sending || (!input.trim() && selectedFiles.length === 0)}
          className="bg-(--color-terracotta) px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-(--color-terracotta-hover) disabled:cursor-not-allowed disabled:opacity-50"
        >
          Kirim
        </button>
      </form>
    </section>
  );
}