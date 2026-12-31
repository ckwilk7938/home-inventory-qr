import { env } from "cloudflare:workers";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";

type SmallAreaLabelRow = {
  id: string;
  name: string;
  area: string;
  kind: string;
  item_count: number;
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
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

export async function GET(request: Request) {
  try {
    const db = requireDb();
    const url = new URL(request.url);
    const origin = url.origin;
    const ids = [
      ...new Set(
        (url.searchParams.get("ids") ?? "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ].slice(0, 100);

    let statement = `SELECT l.id, l.name, l.area, l.kind, l.location_number,
      COUNT(i.id) AS item_count
      FROM locations l
      LEFT JOIN items i ON i.location_id = l.id`;
    if (ids.length > 0) statement += ` WHERE l.id IN (${ids.map(() => "?").join(",")})`;
    statement += " GROUP BY l.id ORDER BY l.location_number, l.name COLLATE NOCASE";

    const locationsResult = await db.prepare(statement).bind(...ids).all<SmallAreaLabelRow>();
    const locations = locationsResult.results ?? [];

    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const pageWidth = 144;
    const pageHeight = 144;
    const qrSize = 86;

    if (locations.length === 0) {
      const page = pdf.addPage([pageWidth, pageHeight]);
      page.drawText("Choose an area before printing.", {
        x: 8,
        y: 76,
        size: 8,
        font,
        color: rgb(0.12, 0.15, 0.13),
      });
    }

    for (const location of locations) {
      const page = pdf.addPage([pageWidth, pageHeight]);
      const scanUrl = `${origin}/?location=${encodeURIComponent(location.id)}`;
      const qrDataUrl = await QRCode.toDataURL(scanUrl, {
        errorCorrectionLevel: "M",
        margin: 2,
        scale: 8,
        type: "image/png",
      });
      const qr = await pdf.embedPng(decodeDataUrl(qrDataUrl));
      const locationNumber = String(location.location_number ?? "?");
      const numberSize = locationNumber.length >= 3 ? 7 : 8.5;

      page.drawRectangle({
        x: 0.75,
        y: 0.75,
        width: pageWidth - 1.5,
        height: pageHeight - 1.5,
        borderColor: rgb(0.12, 0.15, 0.13),
        borderWidth: 0.75,
        color: rgb(1, 1, 1),
      });
      page.drawImage(qr, {
        x: (pageWidth - qrSize) / 2,
        y: 48,
        width: qrSize,
        height: qrSize,
      });
      page.drawCircle({
        x: 13,
        y: 128,
        size: 10,
        color: rgb(0, 0, 0),
      });
      page.drawText(locationNumber, {
        x: 13 - bold.widthOfTextAtSize(locationNumber, numberSize) / 2,
        y: 128 - numberSize * 0.34,
        size: numberSize,
        font: bold,
        color: rgb(1, 1, 1),
      });

      const locationName = trimText(location.name, 25);
      const locationNameSize = locationName.length > 19 ? 8.5 : 10;
      page.drawText(locationName, {
        x: (pageWidth - bold.widthOfTextAtSize(locationName, locationNameSize)) / 2,
        y: 34,
        size: locationNameSize,
        font: bold,
        color: rgb(0.08, 0.09, 0.08),
      });

      const locationText = trimText(`#${locationNumber} · ${location.area}`, 31);
      page.drawText(locationText, {
        x: (pageWidth - font.widthOfTextAtSize(locationText, 7.25)) / 2,
        y: 20,
        size: 7.25,
        font,
        color: rgb(0.26, 0.28, 0.23),
      });

      const itemCount = Number(location.item_count ?? 0);
      const detailText = trimText(
        `${location.kind} · ${itemCount} item${itemCount === 1 ? "" : "s"}`,
        36,
      );
      page.drawText(detailText, {
        x: (pageWidth - font.widthOfTextAtSize(detailText, 6.5)) / 2,
        y: 9,
        size: 6.5,
        font,
        color: rgb(0.42, 0.45, 0.35),
      });
    }

    const bytes = await pdf.save();
    const today = new Date().toISOString().slice(0, 10);

    return new Response(bytes, {
      headers: {
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="home-inventory-small-area-qr-2x2-labels-${today}.pdf"`,
        "content-type": "application/pdf",
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not create small area QR labels." },
      { status: 500 },
    );
  }
}
