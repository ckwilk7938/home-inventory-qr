import { env } from "cloudflare:workers";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";

type LocationRow = {
  id: string;
  name: string;
  area: string;
  kind: string;
  code: string;
  location_number: number | null;
};

function requireDb() {
  if (!env.DB) throw new Error("Database is not configured yet.");
  return env.DB;
}

function decodeDataUrl(dataUrl: string) {
  const base64 = dataUrl.split(",", 2)[1] ?? "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function trimText(text: string, maxLength: number) {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}...`;
}

export async function GET(request: Request) {
  try {
    const db = requireDb();
    const origin = new URL(request.url).origin;
    const locationsResult = await db
      .prepare(
        `SELECT id, name, area, kind, code, location_number
         FROM locations
         ORDER BY location_number, area COLLATE NOCASE, name COLLATE NOCASE`,
      )
      .all<LocationRow>();
    const locations = locationsResult.results ?? [];

    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const pageWidth = 288;
    const pageHeight = 432;
    const margin = 18;
    const labelWidth = pageWidth - margin * 2;
    const labelHeight = pageHeight - margin * 2;
    const qrSize = 154;

    if (locations.length === 0) {
      const page = pdf.addPage([pageWidth, pageHeight]);
      page.drawText("Add a tote or location before printing labels.", {
        x: margin,
        y: pageHeight - margin - 24,
        size: 16,
        font,
        color: rgb(0.12, 0.15, 0.13),
      });
    }

    for (let index = 0; index < locations.length; index += 1) {
      const location = locations[index];
      const page = pdf.addPage([pageWidth, pageHeight]);

      const x = margin;
      const y = margin;
      const scanUrl = `${origin}/?location=${encodeURIComponent(location.id)}`;
      const qrDataUrl = await QRCode.toDataURL(scanUrl, {
        errorCorrectionLevel: "M",
        margin: 2,
        scale: 8,
        type: "image/png",
      });
      const qr = await pdf.embedPng(decodeDataUrl(qrDataUrl));

      page.drawRectangle({
        x,
        y,
        width: labelWidth,
        height: labelHeight,
        borderColor: rgb(0.12, 0.15, 0.13),
        borderWidth: 1.5,
        color: rgb(1, 1, 1),
      });
      page.drawImage(qr, {
        x: x + (labelWidth - qrSize) / 2,
        y: y + 145,
        width: qrSize,
        height: qrSize,
      });
      const circleSize = 68;
      const circleX = x + labelWidth / 2;
      const circleY = y + 344;
      const numberText = String(location.location_number ?? index + 1);
      const numberSize = numberText.length >= 3 ? 25 : 31;
      page.drawCircle({
        x: circleX,
        y: circleY,
        size: circleSize / 2,
        color: rgb(0, 0, 0),
      });
      page.drawText(numberText, {
        x: circleX - bold.widthOfTextAtSize(numberText, numberSize) / 2,
        y: circleY - numberSize * 0.35,
        size: numberSize,
        font: bold,
        color: rgb(1, 1, 1),
      });
      page.drawText(trimText(location.name, 24), {
        x: x + 18,
        y: y + 109,
        size: 20,
        font: bold,
        color: rgb(0.08, 0.09, 0.08),
      });
      page.drawText(trimText(`${location.area} / ${location.kind}`, 34), {
        x: x + 18,
        y: y + 82,
        size: 12,
        font,
        color: rgb(0.26, 0.28, 0.23),
      });
      page.drawText(trimText(location.code, 36), {
        x: x + 18,
        y: y + 58,
        size: 9,
        font,
        color: rgb(0.42, 0.45, 0.35),
      });
    }

    const bytes = await pdf.save();
    const today = new Date().toISOString().slice(0, 10);

    return new Response(bytes, {
      headers: {
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="home-inventory-qr-4x6-labels-${today}.pdf"`,
        "content-type": "application/pdf",
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not create QR labels." },
      { status: 500 },
    );
  }
}
