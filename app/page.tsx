"use client";

import { useState, useRef, useEffect } from "react";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

type LeadInfo = {
  name?: string;
  district?: string;
  phone?: string;
  email?: string;
};

type QuoteSummary = {
  service?: string;
  quantity?: number;
  unit?: string;
  total?: number;
  quoteText?: string;
} | null;

const LEAD_CONFIRMATION_MESSAGE =
  "Gracias por compartir tus datos. Nuestro equipo de GYC se pondrá en contacto contigo para confirmar la cotización y coordinar el servicio.";

function detectLeadInfo(text: string): LeadInfo {
  const result: LeadInfo = {};
  const normalized = text.trim();

  if (!normalized) return result;

  const emailMatch = normalized.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (emailMatch) {
    result.email = emailMatch[0];
  }

  const phoneMatch = normalized.match(/\b9\d{8}\b/);
  if (phoneMatch) {
    result.phone = phoneMatch[0];
  }

  const parts = normalized.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (result.email && part.includes(result.email)) continue;
    if (result.phone && part.includes(result.phone)) continue;

    if (
      !result.district &&
      /distrito|la molina|miraflores|san isidro|san borja|surco|pueblo libre|lince|magdalena|jesús maría|jesus maria|san miguel/.test(
        lower
      )
    ) {
      result.district = part;
      continue;
    }

    if (!result.name && /^[a-záéíóúñ\s]+$/i.test(part) && part.split(/\s+/).length <= 4) {
      result.name = part;
      continue;
    }

    if (!result.district && !/\d/.test(part) && part.length <= 40) {
      result.district = part;
    }
  }

  return result;
}

function buildConversationSummary(messages: Message[], lastUser?: Message, lastAssistant?: Message) {
  const all: Message[] = [...messages];
  if (lastUser) all.push(lastUser);
  if (lastAssistant) all.push(lastAssistant);

  return all
    .map((m) => `${m.role === "user" ? "Usuario" : "Asistente"}: ${m.content}`)
    .join("\n")
    .slice(0, 2000);
}

const MENSAJE_INICIAL =
  "Hola, soy el asistente virtual de GYC. Puedo ayudarte con información de nuestros servicios y brindarte una cotización estimada rápida. Indícame qué servicio necesitas y la cantidad aproximada, si ya la tienes.";

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([
    { id: "0", role: "assistant", content: MENSAJE_INICIAL },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [lastQuote, setLastQuote] = useState<QuoteSummary>(null);
  const [leadSent, setLeadSent] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || loading) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
    };
    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setLoading(true);

    try {
      const history = [...messages, userMessage].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history,
          lastQuote,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error en la petición");

      const replyText: string = data.reply;

      const assistantMessage: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: replyText,
      };

      setMessages((prev) => [...prev, assistantMessage]);

      if (typeof replyText === "string" && replyText.includes("Cotización estimada:")) {
        const serviceMatch = replyText.match(/^- Servicio:\s*(.+)$/m);
        const quantityMatch = replyText.match(/^- Cantidad:\s*(.+)$/m);

        const service =
          serviceMatch && serviceMatch[1] ? serviceMatch[1].trim() : undefined;

        let quantity: number | undefined;
        if (quantityMatch && quantityMatch[1]) {
          const numMatch = quantityMatch[1].match(/(\d+(?:[.,]\d+)?)/);
          if (numMatch && numMatch[1]) {
            const parsed = parseFloat(numMatch[1].replace(",", "."));
            if (!Number.isNaN(parsed)) {
              quantity = parsed;
            }
          }
        }

        const quote: QuoteSummary = {
          service,
          quantity,
          quoteText: replyText,
        };
        setLastQuote(quote);
      }

      const isConfirmation =
        typeof data.reply === "string" &&
        data.reply.includes("Gracias por compartir tus datos.") &&
        data.reply.includes(
          "Nuestro equipo de GYC se pondrá en contacto contigo para confirmar la cotización y coordinar el servicio."
        );

      if (isConfirmation && !leadSent) {
        const leadInfo = detectLeadInfo(text);
        const hasLeadCore = !!(leadInfo.email || leadInfo.phone);

        if (hasLeadCore) {
          const conversationSummary = buildConversationSummary(
            messages,
            userMessage,
            assistantMessage
          );

          const payload = {
            name: leadInfo.name,
            district: leadInfo.district,
            phone: leadInfo.phone,
            email: leadInfo.email,
            service: lastQuote?.service,
            quantity: lastQuote?.quantity,
            quoteText: lastQuote?.quoteText,
            conversationSummary,
          };

          console.log("[chat] Enviando lead a /api/lead", payload);

          try {
            const leadRes = await fetch("/api/lead", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            const leadData = await leadRes.json().catch(() => ({}));
            console.log("[chat] Respuesta /api/lead:", leadRes.status, leadData);
            setLeadSent(true);
          } catch (leadErr) {
            console.error("[chat] Error llamando a /api/lead:", leadErr);
          }
        } else {
          console.log("[chat] No se detectaron datos suficientes de lead en el mensaje del usuario");
        }
      }
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "No se pudo conectar. Intenta de nuevo.";
      setMessages((prev) => [
        ...prev,
        { id: crypto.randomUUID(), role: "assistant", content: errorMsg },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 font-sans">
      <header className="border-b border-slate-200 bg-white px-4 py-5 shadow-sm">
        <h1 className="text-center text-2xl font-bold text-slate-800">Chatbot GYC</h1>
        <p className="text-center text-sm text-slate-500">
          Asistente virtual para consultas y cotizaciones
        </p>
      </header>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-6"
        style={{ minHeight: "60vh" }}
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 shadow-sm ${
                  m.role === "user"
                    ? "bg-slate-800 text-white"
                    : "bg-white text-slate-800 ring-1 ring-slate-200/80"
                }`}
              >
                <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                  {m.content}
                </p>
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex justify-start">
              <div className="rounded-2xl bg-white px-4 py-3 text-sm text-slate-500 ring-1 ring-slate-200/80">
                Escribiendo...
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="border-t border-slate-200 bg-white px-4 py-4">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Escribe tu mensaje..."
              className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-slate-800 placeholder-slate-400 outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200"
              disabled={loading}
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="rounded-xl bg-slate-800 px-5 py-3 font-medium text-white transition-colors hover:bg-slate-700 disabled:opacity-50 disabled:hover:bg-slate-800"
            >
              {loading ? "Enviando..." : "Enviar"}
            </button>
          </form>

          <p className="text-center text-xs text-slate-500">
            También puedes solicitar atención directa vía WhatsApp:{" "}
            <span className="font-medium text-slate-700">+51 981 465 492</span>
          </p>
        </div>
      </footer>
    </div>
  );
}
