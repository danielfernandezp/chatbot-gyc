import Groq from "groq-sdk";
import { NextResponse } from "next/server";

// --- Tarifas base (soles) ---
const TARIFFS: Record<string, { price: number | null; unit: string; label: string }> = {
  // Pintura (m²)
  pintura_latex: { price: 18, unit: "m²", label: "Pintura látex" },
  pintura_empastado: { price: 10, unit: "m²", label: "Empastado" },
  pintura_esmalte: { price: 25, unit: "m²", label: "Esmalte" },
  // Obras civiles (m²)
  obras_tarrajeo: { price: 25, unit: "m²", label: "Tarrajeo" },
  obras_piso_losa: { price: 60, unit: "m²", label: "Piso losa" },
  obras_enchape: { price: 35, unit: "m²", label: "Enchape" },
  obras_porcelanato: { price: 60, unit: "m²", label: "Piso porcelanato" },
  obras_demolicion: { price: 125, unit: "m²", label: "Demolición" },
  // Gasfitería
  gasfiteria_punto_agua: { price: 50, unit: "punto", label: "Punto de agua" },
  gasfiteria_punto_desague: { price: 50, unit: "punto", label: "Punto de desagüe" },
  gasfiteria_pvc_ml: { price: 25, unit: "ml", label: "Tubería PVC (metro lineal)" },
  gasfiteria_ppr_ml: { price: 35, unit: "ml", label: "Tubería PPR (metro lineal)" },
  gasfiteria_cobre_ml: { price: null, unit: "ml", label: "Tubería cobre" },
  // Electricidad
  electricidad_punto_simple: { price: 10, unit: "punto", label: "Punto simple" },
  electricidad_punto_doble: { price: 12, unit: "punto", label: "Punto doble" },
  electricidad_punto_trifasico: { price: 20, unit: "punto", label: "Punto trifásico" },
  electricidad_canalizacion_ml: { price: 15, unit: "ml", label: "Canalización (metro lineal)" },
  electricidad_tablero: { price: 350, unit: "unidad", label: "Tablero eléctrico" },
  // Estructura metálica
  estructura_kg_instalado: { price: 15.5, unit: "kg", label: "Estructura metálica (kg instalado)" },
  estructura_techo_m2: { price: 180, unit: "m²", label: "Techo metálico" },
  estructura_baranda_ml: { price: 40, unit: "ml", label: "Baranda fierro (metro lineal)" },
  estructura_kg_fabricado: { price: null, unit: "kg", label: "Estructura (kg fabricado)" },
};

type ConvContext = { category?: string; subservice?: string; serviceKey?: string };

type LeadInfo = {
  name?: string;
  district?: string;
  phone?: string;
  email?: string;
};

type LastQuote = {
  service?: string;
  quantity?: number;
  unit?: string;
  total?: number;
  quoteText?: string;
} | null;

type ChatRequestBody = {
  messages: Array<{ role: string; content: string }>;
  lastQuote?: LastQuote;
};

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

    if (!result.district && /distrito|la molina|miraflores|san isidro|san borja|surco|pueblo libre|lince|magdalena|jesús maría|jesus maria|san miguel/.test(lower)) {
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

function isLikelyLead(text: string, info: LeadInfo): boolean {
  const normalized = text.toLowerCase();

  const hasEmail = !!info.email;
  const hasPhone = !!info.phone;
  const hasNameLike = !!info.name;
  const hasDistrictLike = !!info.district;

  const hasContactKeywords = /\b(nombre|distrito|ubicación|ubicacion|celular|tel[eé]fono|telefono|correo|email|whatsapp)\b/.test(
    normalized
  );

  const hasLeadCombo =
    (hasEmail && (hasPhone || hasNameLike || hasDistrictLike)) ||
    (hasPhone && (hasEmail || hasNameLike || hasDistrictLike)) ||
    (hasNameLike && hasDistrictLike && (hasPhone || hasEmail));

  if (hasLeadCombo) return true;

  if ((hasEmail || hasPhone) && hasContactKeywords) {
    return true;
  }

  const looksLikeCsvContact =
    (hasEmail || hasPhone) && /,/.test(text) && text.split(/[,;\n]+/).length >= 3;

  if (looksLikeCsvContact) return true;

  return false;
}

function extractQuantity(text: string): number | null {
  const normalized = text.replace(/,/g, ".").replace(/\s/g, " ");
  const match = normalized.match(/(\d+(?:\.\d+)?)\s*(?:m²|m2|metros?\s*cuadrados?|ml|metros?\s*lineales?|puntos?|kg|kilos?|unidades?)?/i)
    ?? normalized.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const n = parseFloat(match[1]);
  return isNaN(n) || n <= 0 ? null : n;
}

function extractUnit(text: string): "m2" | "ml" | "punto" | "kg" | "unidad" | null {
  const t = text.toLowerCase().trim();
  if (/\bm²|\bm2\b|metros?\s*cuadrados?|m\s*cuadrados?/.test(t)) return "m2";
  if (/\bml\b|metros?\s*lineales?|metro\s*lineal/.test(t)) return "ml";
  if (/\bpuntos?|punto\s+de\s+agua|punto\s+de\s+desagüe/.test(t)) return "punto";
  if (/\bkg\b|kilos?|kilogramos?/.test(t)) return "kg";
  if (/\bunidades?|tablero/.test(t)) return "unidad";
  return null;
}

function detectServiceKey(text: string, context?: ConvContext): string | null {
  const t = text.toLowerCase().trim();

  // Contexto: solo cantidad (ej. "5 m2") con categoría/subservicio ya definidos
  if (context?.category === "pintura" && context?.subservice) {
    const s = context.subservice.toLowerCase();
    if (s.includes("látex") || s.includes("latex")) return "pintura_latex";
    if (s.includes("empastado")) return "pintura_empastado";
    if (s.includes("esmalte")) return "pintura_esmalte";
  }
  if (context?.category === "obras_civiles" && context?.subservice) {
    const s = context.subservice.toLowerCase();
    if (s.includes("tarrajeo")) return "obras_tarrajeo";
    if (s.includes("losa")) return "obras_piso_losa";
    if (s.includes("enchape")) return "obras_enchape";
    if (s.includes("porcelanato")) return "obras_porcelanato";
    if (s.includes("demolición") || s.includes("demolicion")) return "obras_demolicion";
  }

  // Pintura
  if (/pintura|pintar|pintado/.test(t) || context?.category === "pintura") {
    if (/látex|latex/.test(t)) return "pintura_latex";
    if (/empastado|empastar/.test(t)) return "pintura_empastado";
    if (/esmalte/.test(t)) return "pintura_esmalte";
    if (context?.category === "pintura" && (t === "látex" || t === "latex" || t === "empastado" || t === "esmalte")) {
      if (t.includes("empastado")) return "pintura_empastado";
      if (t.includes("esmalte")) return "pintura_esmalte";
      return "pintura_latex";
    }
  }

  // Obras civiles
  if (/obra\s*civil|obras\s*civiles|tarrajeo|tarrajear|piso\s*losa|enchape|porcelanato|demolición|demolicion/.test(t) || context?.category === "obras_civiles") {
    if (/tarrajeo|tarrajear/.test(t)) return "obras_tarrajeo";
    if (/piso\s*losa|losa/.test(t)) return "obras_piso_losa";
    if (/enchape/.test(t)) return "obras_enchape";
    if (/porcelanato/.test(t)) return "obras_porcelanato";
    if (/demolición|demolicion/.test(t)) return "obras_demolicion";
    if (context?.subservice) {
      const s = context.subservice.toLowerCase();
      if (s.includes("tarrajeo")) return "obras_tarrajeo";
      if (s.includes("losa")) return "obras_piso_losa";
      if (s.includes("enchape")) return "obras_enchape";
      if (s.includes("porcelanato")) return "obras_porcelanato";
      if (s.includes("demolición") || s.includes("demolicion")) return "obras_demolicion";
    }
  }

  // Gasfitería
  if (/gasfitería|gasfiteria|gasfitero|punto\s*de\s*agua|punto\s*de\s*desagüe|pvc|ppr|cobre|tubería|tuberia/.test(t) || context?.category === "gasfiteria") {
    if (/punto\s*de\s*agua|puntos?\s*de\s*agua|punto\s*agua/.test(t)) return "gasfiteria_punto_agua";
    if (/punto\s*de\s*desagüe|puntos?\s*de\s*desagüe|desagüe/.test(t)) return "gasfiteria_punto_desague";
    if (/pvc|tubería\s*pvc|tuberia\s*pvc/.test(t)) return "gasfiteria_pvc_ml";
    if (/ppr/.test(t)) return "gasfiteria_ppr_ml";
    if (/cobre/.test(t)) return "gasfiteria_cobre_ml";
  }

  // Electricidad
  if (/electricidad|eléctric|punto\s*simple|punto\s*doble|trifásico|trifasico|canalización|canalizacion|tablero/.test(t) || context?.category === "electricidad") {
    if (/punto\s*simple|puntos?\s*simples?/.test(t)) return "electricidad_punto_simple";
    if (/punto\s*doble|puntos?\s*dobles?/.test(t)) return "electricidad_punto_doble";
    if (/trifásico|trifasico/.test(t)) return "electricidad_punto_trifasico";
    if (/canalización|canalizacion|canalización/.test(t)) return "electricidad_canalizacion_ml";
    if (/tablero/.test(t)) return "electricidad_tablero";
  }

  // Estructura metálica
  if (/estructura\s*metálica|estructura\s*metalica|techo\s*metálico|techo\s*metalico|baranda|kg\s*instalado|kg\s*fabricado/.test(t) || context?.category === "estructura") {
    if (/techo\s*metálico|techo\s*metalico|techo\s*m2/.test(t)) return "estructura_techo_m2";
    if (/baranda|barandas/.test(t)) return "estructura_baranda_ml";
    if (/kg\s*fabricado|fabricado/.test(t)) return "estructura_kg_fabricado";
    if (/kg\s*instalado|instalado/.test(t) || /\d+\s*kg/.test(t)) return "estructura_kg_instalado";
  }

  return null;
}

function getContextFromHistory(messages: Array<{ role: string; content: string }>): ConvContext {
  const ctx: ConvContext = {};
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    const content = (msg.content || "").toLowerCase();
    if (msg.role === "assistant") {
      if (/pintura|pintar|trabajamos.*látex|latex|empastado|esmalte/.test(content)) ctx.category = "pintura";
      if (/obras\s*civiles|obra\s*civil|tarrajeo|enchape|porcelanato|demolición/.test(content)) ctx.category = "obras_civiles";
      if (/electricidad|eléctric/.test(content)) ctx.category = "electricidad";
      if (/gasfitería|gasfiteria/.test(content)) ctx.category = "gasfiteria";
      if (/estructura\s*metálica|estructura\s*metalica/.test(content)) ctx.category = "estructura";
      if (/látex|latex/.test(content)) ctx.subservice = "látex";
      if (/empastado/.test(content)) ctx.subservice = "empastado";
      if (/esmalte/.test(content)) ctx.subservice = "esmalte";
      if (/tarrajeo/.test(content)) ctx.subservice = "tarrajeo";
      if (/piso\s*losa|losa/.test(content)) ctx.subservice = "piso losa";
      if (/enchape/.test(content)) ctx.subservice = "enchape";
      if (/porcelanato/.test(content)) ctx.subservice = "porcelanato";
      if (/demolición|demolicion/.test(content)) ctx.subservice = "demolición";
      break;
    }
    if (msg.role === "user") {
      const u = (msg.content || "").toLowerCase();
      if (/pintura|pintar/.test(u)) ctx.category = "pintura";
      if (/obras\s*civiles|obra\s*civil/.test(u)) ctx.category = "obras_civiles";
      if (/electricidad/.test(u)) ctx.category = "electricidad";
      if (/gasfitería|gasfiteria/.test(u)) ctx.category = "gasfiteria";
      if (/estructura/.test(u)) ctx.category = "estructura";
      if (/látex|latex/.test(u)) ctx.subservice = "látex";
      if (/empastado/.test(u)) ctx.subservice = "empastado";
      if (/esmalte/.test(u)) ctx.subservice = "esmalte";
    }
  }
  return ctx;
}

function buildQuoteResponse(
  serviceLabel: string,
  quantity: number,
  unit: string,
  pricePerUnit: number,
  total: number
): string {
  const unitLabel = unit === "m²" ? "m²" : unit === "ml" ? "metro(s) lineal(es)" : unit === "punto" ? "punto(s)" : unit === "kg" ? "kg" : "unidad(es)";
  const cantidadStr =
    unit === "punto" ? (quantity === 1 ? "1 punto" : `${quantity} puntos`) :
    unit === "ml" ? (quantity === 1 ? "1 metro lineal" : `${quantity} metros lineales`) :
    unit === "unidad" ? (quantity === 1 ? "1 unidad" : `${quantity} unidades`) :
    `${quantity} ${unit}`;
  return `Cotización estimada:
- Servicio: ${serviceLabel}
- Cantidad: ${cantidadStr}
- Importe estimado: S/ ${total}

Detalle referencial:
- Tarifa base usada: S/ ${pricePerUnit} por ${unitLabel}

Este monto es referencial y puede ajustarse según las condiciones reales del área, materiales requeridos y alcance final del servicio. Si deseas, puedo ayudarte a continuar con tu solicitud. Compárteme tu nombre, distrito y celular o correo.`;
}

function buildRequiresEvaluationResponse(serviceLabel: string): string {
  return `Este servicio (${serviceLabel}) requiere una evaluación más precisa para brindarte una cotización adecuada. Si deseas, puedo ayudarte a registrar tu solicitud para que el equipo comercial te contacte. Puedes escribirnos a gycconstruccionesyservicios@gmail.com o al WhatsApp +51 981 465 492.`;
}

function tryDeterministicReply(
  lastUserMessage: string,
  messages: Array<{ role: string; content: string }>
): string | null {
  const context = getContextFromHistory(messages.slice(0, -1));
  const quantity = extractQuantity(lastUserMessage);
  const unit = extractUnit(lastUserMessage);
  const serviceKey = detectServiceKey(lastUserMessage, context);

  // Solo categoría (pintura, obras civiles, etc.) sin tipo ni cantidad: no cotizar aquí, dejar al LLM
  const onlyCategory = /^(pintura|obras\s*civiles?|electricidad|gasfitería|gasfiteria|estructura\s*metálica?|redes?)$/i.test(lastUserMessage.trim());
  if (onlyCategory && !quantity) return null;

  // Consulta de precio unitario explícita
  const askingUnitPrice = /cuánto\s*(cuesta|está|sale|vale)\s*(el\s*)?(m2|m²|metro|m\s*cuadrado)|precio\s*(del\s*)?(m2|m²)|tarifa\s*(por\s*)?(m2|m²)|cuánto\s*(es\s*)?(el\s*)?(m2|m²)/i.test(lastUserMessage);
  if (askingUnitPrice && serviceKey && TARIFFS[serviceKey]) {
    const tar = TARIFFS[serviceKey];
    if (tar.price != null) {
      return `La tarifa base referencial para ${tar.label.toLowerCase()} es de S/ ${tar.price} por ${tar.unit}. Si me indicas el área o cantidad aproximada, te calculo el importe estimado total.`;
    }
  }

  // Resolver servicio con contexto cuando el mensaje es corto
  const resolvedKey = serviceKey ?? (context.serviceKey ? context.serviceKey : null);
  if (!resolvedKey) return null;

  const tar = TARIFFS[resolvedKey];
  if (!tar) return null;

  if (tar.price == null) {
    return buildRequiresEvaluationResponse(tar.label);
  }

  // Determinar cantidad y unidad
  let q = quantity;
  let u = unit ?? (tar.unit as "m2" | "m²" | "ml" | "punto" | "kg" | "unidad");

  if (u === "m²") u = "m2";
  const expectedUnit = tar.unit === "m²" ? "m2" : tar.unit;

  if (q == null || q <= 0) return null; // Falta cantidad, lo maneja el LLM

  if (u && u !== expectedUnit) {
    if (expectedUnit === "m2" && u === "ml") return null;
    if (expectedUnit === "ml" && u === "m2") return null;
  }

  const total = Math.round(tar.price * q * 100) / 100;
  const displayUnit = tar.unit === "m²" ? "m²" : tar.unit;
  return buildQuoteResponse(tar.label, q, displayUnit, tar.price, total);
}

const SYSTEM_PROMPT = `Eres el asistente virtual de GYC, empresa de servicios de construcción en Perú. Responde SIEMPRE en español. Tono: profesional, claro, comercial, breve y útil. No inventes información no definida.

CONTACTO GYC:
- WhatsApp: +51 981 465 492
- Correo: gycconstruccionesyservicios@gmail.com
- Dirección: Cal. Maldonado, Alfredo Nro. 654, Pueblo Libre, Lima

SERVICIOS: Gasfitería, Electricidad, Estructura metálica, Sistema de redes y fluidos, Pintura, Obras civiles.

REGLAS DE CONVERSACIÓN:
1. Si el usuario solo dice una categoría (pintura, obras civiles, electricidad, gasfitería, estructura metálica): NO des aún la cotización ni el precio por m². Haz UNA pregunta breve para precisar el tipo exacto de servicio.
   Ejemplo: "Claro. En pintura trabajamos opciones como látex, empastado y esmalte. ¿Cuál necesitas y cuántos m² aproximados deseas trabajar?"

2. Si el usuario ya indicó categoría y ahora solo dice el tipo (ej. "látex", "empastado"): pide SOLO el dato faltante.
   Ejemplo: "Perfecto. ¿Cuántos m² aproximadamente deseas pintar con látex?" No menciones aún el precio por m² como mensaje principal.

3. Cuando el usuario ya dio servicio y cantidad, la cotización la genera el sistema. Tú solo respondes cuando falten datos o para preguntas abiertas.

4. Evita frases negativas o que resten valor. En su lugar usa: "monto referencial sujeto a validación final", "valor estimado según la información brindada", "el monto final puede ajustarse según el alcance exacto del trabajo".

5. Si el usuario pide explícitamente el precio unitario (ej. "cuánto está el m2 de pintura látex"), puedes indicar la tarifa base: S/ 18 por m² para látex, S/ 10 para empastado, S/ 25 para esmalte. Luego invita a indicar área para calcular el total.

6. Servicios que requieren evaluación (sin tarifa publicada): tubería cobre, kg fabricado, punto de red, UTP, rack, canalización redes. En esos casos di que el servicio requiere una evaluación más precisa y ofrece registrar la solicitud para que el equipo comercial contacte. No inventes precios.

7. CAPTURA DE LEADS: Pide nombre, distrito, teléfono o correo y servicio requerido solo DESPUÉS de haber dado una cotización o cuando el usuario manifieste que quiere continuar o contratar. No pidas todos los datos demasiado pronto.

8. Para consultas generales: responde sobre qué servicios ofrece GYC, dónde atiende, cómo contactar, cotización gratuita, trabajos residenciales o empresariales, explicación breve de cada servicio. Sé comercial y cercano.`;

export async function POST(request: Request) {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GROQ_API_KEY no configurada" },
        { status: 500 }
      );
    }

    const body = (await request.json()) as ChatRequestBody;
    const messages = body.messages as Array<{ role: string; content: string }>;

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { error: "Se requiere un array de mensajes" },
        { status: 400 }
      );
    }

    const lastMessage = messages[messages.length - 1];
    const lastContent = lastMessage?.role === "user" ? (lastMessage.content || "").trim() : "";

    if (lastContent) {
      const leadInfo = detectLeadInfo(lastContent);
      const isLead = isLikelyLead(lastContent, leadInfo);

      if (isLead) {
        return NextResponse.json({
          reply:
            "Gracias por compartir tus datos. Nuestro equipo de GYC se pondrá en contacto contigo para confirmar la cotización y coordinar el servicio.",
          lead: { sent: false },
        });
      }

      const deterministicReply = tryDeterministicReply(lastContent, messages);
      if (deterministicReply) {
        return NextResponse.json({
          reply: deterministicReply,
          quote: body.lastQuote ?? null,
        });
      }
    }

    const groq = new Groq({ apiKey });
    const chatCompletion = await groq.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        ...messages.map((m) => ({
          role: m.role as "user" | "assistant" | "system",
          content: m.content,
        })),
      ],
      temperature: 0.35,
      max_tokens: 1024,
    });

    const reply =
      chatCompletion.choices[0]?.message?.content?.trim() ?? "No pude generar una respuesta.";

    return NextResponse.json({ reply, quote: body.lastQuote ?? null });
  } catch (err) {
    console.error("Error en /api/chat:", err);
    return NextResponse.json(
      { error: "Error al procesar la solicitud. Intenta de nuevo." },
      { status: 500 }
    );
  }
}
