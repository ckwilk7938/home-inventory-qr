"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, FileDown, Printer, Share2 } from "lucide-react";
import Link from "next/link";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";

type Location = {
  id: string;
  name: string;
  area: string;
  kind: string;
  code: string;
  locationNumber: number;
};

type InventoryResponse = {
  error?: string;
  locations?: Location[];
};

export function LabelsPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [qrCodes, setQrCodes] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("Loading labels...");
  const [sharingPdf, setSharingPdf] = useState(false);

  useEffect(() => {
    fetch("/api/inventory")
      .then(async (response) => {
        const data = (await response.json()) as InventoryResponse;
        if (!response.ok) throw new Error(data.error || "Could not load labels.");
        setLocations(data.locations ?? []);
        setStatus("");
      })
      .catch((error) =>
        setStatus(error instanceof Error ? error.message : "Could not load labels."),
      );
  }, []);

  useEffect(() => {
    if (locations.length === 0) return;

    let cancelled = false;

    async function buildQrCodes() {
      const origin = window.location.origin;
      const entries = await Promise.all(
        locations.map(async (location) => {
          const scanUrl = `${origin}/?location=${encodeURIComponent(location.id)}`;
          const dataUrl = await QRCode.toDataURL(scanUrl, {
            errorCorrectionLevel: "M",
            margin: 2,
            scale: 8,
            type: "image/png",
          });
          return [location.id, dataUrl] as const;
        }),
      );

      if (!cancelled) setQrCodes(Object.fromEntries(entries));
    }

    buildQrCodes().catch(() =>
      setStatus("QR labels could not be prepared. Please refresh and try again."),
    );

    return () => {
      cancelled = true;
    };
  }, [locations]);

  async function sharePdf() {
    setSharingPdf(true);
    setStatus("Preparing the PDF...");
    try {
      const response = await fetch("/api/labels", { cache: "no-store" });
      if (!response.ok) throw new Error("The QR PDF could not be prepared.");

      const blob = await response.blob();
      const file = new File([blob], "home-inventory-qr-4x6-labels.pdf", {
        type: "application/pdf",
      });

      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({
          title: "Home inventory QR labels",
          files: [file],
        });
        setStatus("");
        return;
      }

      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(downloadUrl);
      setStatus("PDF downloaded. Open it from Files, tap Share, then choose Print.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setStatus(error instanceof Error ? error.message : "The share menu could not open.");
    } finally {
      setSharingPdf(false);
    }
  }

  return (
    <main className="qr-labels-page min-h-screen bg-[#f7f2ea] px-4 py-5 text-[#1f2520] sm:px-6 print:bg-white print:p-0">
      <div className="mx-auto max-w-5xl">
        <header className="mb-5 flex flex-col gap-4 border-b border-[#dacdbb] pb-5 sm:flex-row sm:items-center sm:justify-between print:hidden">
          <div>
            <Link className="inline-flex items-center gap-2 text-sm font-semibold text-[#6c7d46]" href="/">
              <ArrowLeft className="h-4 w-4" />
              Back to inventory
            </Link>
            <h1 className="mt-2 text-3xl font-semibold">QR labels</h1>
            <p className="mt-1 text-sm text-[#7a705f]">
              Sized for one QR label per 4x6 shipping label. Tap Share PDF, then choose Print.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              className="bg-[#1f2520] text-white hover:bg-[#364132]"
              disabled={sharingPdf}
              onClick={sharePdf}
            >
              <Share2 className="h-4 w-4" />
              {sharingPdf ? "Preparing PDF..." : "Share PDF to printer"}
            </Button>
            <Button asChild variant="outline">
              <a href="/api/labels">
                <FileDown className="h-4 w-4" />
                Download PDF
              </a>
            </Button>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              Print page
            </Button>
          </div>
        </header>

        {status ? <p className="mb-4 text-sm text-[#8a5a32] print:hidden">{status}</p> : null}

        {locations.length === 0 && !status ? (
          <p className="rounded-lg border border-dashed border-[#c9b99c] bg-white p-8 text-center text-sm text-[#7a705f]">
            Add a tote or location before printing labels.
          </p>
        ) : (
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 print:block">
            {locations.map((location) => {
              return (
                <article
                  className="break-inside-avoid rounded-lg border-2 border-[#1f2520] bg-white p-4 text-center print:mb-0 print:flex print:h-[6in] print:w-[4in] print:flex-col print:items-center print:justify-center print:rounded-none print:p-[0.25in]"
                  key={location.id}
                >
                  <div className="mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-full bg-black text-4xl font-bold text-white print:h-[0.82in] print:w-[0.82in] print:text-[28pt]">
                    {location.locationNumber}
                  </div>
                  {qrCodes[location.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt={`QR code for ${location.name}`}
                      className="mx-auto h-40 w-40 print:h-[2.15in] print:w-[2.15in]"
                      src={qrCodes[location.id]}
                    />
                  ) : (
                    <div className="mx-auto flex h-44 w-44 items-center justify-center border border-dashed border-[#c9b99c] text-xs text-[#7a705f]">
                      Preparing QR
                    </div>
                  )}
                  <h2 className="mt-3 text-xl font-bold">{location.name}</h2>
                  <p className="text-sm">{location.area} / {location.kind}</p>
                  <p className="mt-2 font-mono text-xs">{location.code}</p>
                </article>
              );
            })}
          </section>
        )}
      </div>
    </main>
  );
}
