import { NextResponse } from "next/server";
import { Resend } from "resend";

type LeadPayload = {
  name?: string;
  district?: string;
  phone?: string;
  email?: string;
  service?: string;
  quantity?: number;
  quoteText?: string;
  conversationSummary?: string;
};

export async function sendLeadEmail(payload: LeadPayload) {
  const apiKey = process.env.RESEND_API_KEY;
  const receiver = process.env.LEAD_RECEIVER_EMAIL;

  console.log("API LEAD ACTIVADA");
  console.log(
    "RESEND_API_KEY configurada:",
    apiKey ? `${apiKey.slice(0, 4)}****${apiKey.slice(-4)}` : "NO DEFINIDA"
  );
  console.log("LEAD_RECEIVER_EMAIL:", receiver);
  console.log("PAYLOAD RECIBIDO:", JSON.stringify(payload, null, 2));

  if (!apiKey || !receiver) {
    console.error(
      "Faltan variables de entorno para Resend. RESEND_API_KEY o LEAD_RECEIVER_EMAIL no configuradas."
    );
    throw new Error("Error de configuración de correo");
  }

  const resend = new Resend(apiKey);

  const {
    name,
    district,
    phone,
    email,
    service,
    quantity,
    quoteText,
    conversationSummary,
  } = payload;

  const now = new Date();
  const dateFormatter = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const dateParts = dateFormatter.formatToParts(now);
  const getPart = (type: string) =>
    dateParts.find((p) => p.type === type)?.value ?? "";
  const orderCode = `${getPart("day")}${getPart("month")}${getPart("year")}${getPart(
    "hour"
  )}${getPart("minute")}${getPart("second")}`;
  const formattedDate = `${getPart("day")}/${getPart("month")}/${getPart(
    "year"
  )} ${getPart("hour")}:${getPart("minute")}`;

  const safe = (value?: string | number | null) =>
    value === undefined || value === null || value === "" ? "No especificado" : String(value);

  const html = `
    <div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a; font-size: 14px; line-height: 1.5;">
      <h1 style="font-size: 18px; margin-bottom: 12px;">Pedido ${orderCode} desde chatbot GYC</h1>
      <p style="margin-bottom: 12px;">Se ha recibido un nuevo registro de interés desde el chatbot cotizador de GYC.</p>

      <h2 style="font-size: 16px; margin: 16px 0 8px;">Datos de contacto</h2>
      <table style="border-collapse: collapse; width: 100%; max-width: 640px;">
        <tbody>
          <tr>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 600;">Nombre</td>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0;">${safe(name)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 600;">Distrito / Ubicación</td>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0;">${safe(district)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 600;">Teléfono</td>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0;">${safe(phone)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 600;">Correo electrónico</td>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0;">${safe(email)}</td>
          </tr>
        </tbody>
      </table>

      <h2 style="font-size: 16px; margin: 16px 0 8px;">Detalle de servicio y cotización</h2>
      <table style="border-collapse: collapse; width: 100%; max-width: 640px;">
        <tbody>
          <tr>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 600;">Servicio</td>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0;">${safe(service)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 600;">Cantidad</td>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0;">${safe(quantity)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 600;">Cotización estimada</td>
            <td style="padding: 6px 8px; border: 1px solid #e2e8f0; white-space: pre-line;">${safe(
              quoteText
            )}</td>
          </tr>
        </tbody>
      </table>

      <h2 style="font-size: 16px; margin: 16px 0 8px;">Resumen de la conversación</h2>
      <p style="margin-bottom: 8px; white-space: pre-line;">${safe(conversationSummary)}</p>

      <p style="margin-top: 16px; font-size: 13px; color: #64748b;">
        Fecha y hora de registro: ${formattedDate}
      </p>
    </div>
  `;

  const { data, error } = await resend.emails.send({
    from: "GYC Chatbot <onboarding@resend.dev>",
    to: [receiver],
    subject: `Pedido ${orderCode} desde chatbot GYC`,
    html,
  });

  console.log(
    "RESEND RESULT:",
    JSON.stringify(
      {
        data,
        error,
      },
      null,
      2
    )
  );

  if (error) {
    console.error("RESEND ERROR:", error);
    throw error;
  }

  console.log("RESEND DATA:", data);
  return data;
}

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as LeadPayload;
    const data = await sendLeadEmail(payload);
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    console.error("Error al enviar correo de lead:", error);
    return NextResponse.json(
      { ok: false, error },
      { status: 500 }
    );
  }
}

