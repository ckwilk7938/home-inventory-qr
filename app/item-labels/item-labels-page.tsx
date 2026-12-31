"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckSquare, FileDown, Printer, Share2, Square } from "lucide-react";
import Link from "next/link";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";

type Location = {
  id: string;
  name: string;
  area: string;
  kind: string;
  locationNumber: number;
  itemCount: number;
};

type InventoryResponse = {
  error?: string;
  locations?: Location[];
};

export function ItemLabelsPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [qrCodes, setQrCodes] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("Loading areas...");
  const [sharingPdf, setSharingPdf] = useState(false);

  useEffect(() => {
    fetch("/api/inventory")
      .then(async (response) => {
        const data = (await response.json()) as InventoryResponse;
        if (!response.ok) throw new Error(data.error || "Could not load areas.");
        const nextLocations = data.locations ?? [];
        setLocations(nextLocations);
        setSelectedIds(new Set(nextLocations.map((location) => location.id)));
        setStatus("");
      })
      .catch((error) =>
        setStatus(error instanceof Error ? error.message : "Could not load areas."),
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

  const selectedLocations = useMemo(
    () => locations.filter((location) => selectedIds.has(location.id)),
    [locations, selectedIds],
  );

  const pdfUrl = useMemo(() => {
    const ids = selectedLocations.map((location) => location.id).join(",");
    return `/api/item-labels?ids=${encodeURIComponent(ids)}`;
  }, [selectedLocations]);

  function toggleLocation(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds((current) =>
      current.size === locations.length
        ? new Set()
        : new Set(locations.map((location) => location.id)),
    );
  }

  async function sharePdf() {
    if (selectedLocations.length === 0) {
      setStatus("Choose at least one area to print.");
      return;
    }

    setSharingPdf(true);
    setStatus("Preparing the 2×2 PDF...");
    try {
      const response = await fetch(pdfUrl, { cache: "no-store" });
      if (!response.ok) throw new Error("The small-label PDF could not be prepared.");

      const blob = await response.blob();
      const file = new File([blob], "home-inventory-small-area-qr-2x2-labels.pdf", {
        type: "application/pdf",
      });

      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({
          title: "Home inventory 2×2 small area QR labels",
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
    <main className="item-labels-page min-h-screen bg-[#f7f2ea] px-4 py-5 text-[#1f2520] sm:px-6 print:bg-white print:p-0">
      <div className="mx-auto max-w-5xl">
        <header className="mb-5 border-b border-[#dacdbb] pb-5 print:hidden">
          <Link className="inline-flex items-center gap-2 text-sm font-semibold text-[#6c7d46]" href="/">
            <ArrowLeft className="h-4 w-4" />
            Back to inventory
          </Link>
          <h1 className="mt-2 text-3xl font-semibold">Small area QR labels</h1>
          <p className="mt-1 text-sm text-[#7a705f]">
            One area per 2×2-inch label for drawers, cabinets, closet sections, and small bins.
          </p>
        </header>

        {locations.length > 0 ? (
          <section className="mb-5 rounded-lg border border-[#dacdbb] bg-white p-4 print:hidden">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-semibold">Choose labels</h2>
                <p className="text-sm text-[#7a705f]">
                  {selectedLocations.length} of {locations.length} selected
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={toggleAll} type="button" variant="outline">
                  {selectedIds.size === locations.length ? (
                    <CheckSquare className="h-4 w-4" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                  {selectedIds.size === locations.length ? "Clear all" : "Select all"}
                </Button>
                <Button
                  className="bg-[#1f2520] text-white hover:bg-[#364132]"
                  disabled={sharingPdf || selectedLocations.length === 0}
                  onClick={sharePdf}
                  type="button"
                >
                  <Share2 className="h-4 w-4" />
                  {sharingPdf ? "Preparing PDF..." : "Share PDF to printer"}
                </Button>
                <Button asChild={selectedLocations.length > 0} disabled={selectedLocations.length === 0} variant="outline">
                  {selectedLocations.length > 0 ? (
                    <a href={pdfUrl}>
                      <FileDown className="h-4 w-4" />
                      Download PDF
                    </a>
                  ) : (
                    <span>
                      <FileDown className="h-4 w-4" />
                      Download PDF
                    </span>
                  )}
                </Button>
                <Button
                  disabled={selectedLocations.length === 0}
                  onClick={() => window.print()}
                  type="button"
                  variant="outline"
                >
                  <Printer className="h-4 w-4" />
                  Print page
                </Button>
              </div>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {locations.map((location) => (
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-md border p-3 ${
                    selectedIds.has(location.id)
                      ? "border-[#6c7d46] bg-[#f4f8eb]"
                      : "border-[#ded4c4] bg-white"
                  }`}
                  key={location.id}
                >
                  <input
                    checked={selectedIds.has(location.id)}
                    className="h-5 w-5 accent-[#1f2520]"
                    onChange={() => toggleLocation(location.id)}
                    type="checkbox"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{location.name}</span>
                    <span className="block truncate text-xs text-[#7a705f]">
                      #{location.locationNumber} · {location.area} / {location.kind}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </section>
        ) : null}

        {status ? <p className="mb-4 text-sm text-[#8a5a32] print:hidden">{status}</p> : null}

        {locations.length === 0 && !status ? (
          <p className="rounded-lg border border-dashed border-[#c9b99c] bg-white p-8 text-center text-sm text-[#7a705f]">
            Add a drawer, cabinet, closet, shelf, or bin before printing small area labels.
          </p>
        ) : selectedLocations.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[#c9b99c] bg-white p-8 text-center text-sm text-[#7a705f] print:hidden">
            Choose at least one area to preview its label.
          </p>
        ) : (
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:block">
            {selectedLocations.map((location) => (
              <article
                className="item-qr-label mx-auto flex h-[2in] w-[2in] break-after-page flex-col items-center overflow-hidden border border-[#1f2520] bg-white p-[0.08in] text-center print:m-0 print:border-0"
                key={location.id}
              >
                <div className="relative h-[1.22in] w-full shrink-0">
                  <div className="absolute left-0 top-0 flex h-7 w-7 items-center justify-center rounded-full bg-black text-xs font-bold text-white">
                    {location.locationNumber}
                  </div>
                  {qrCodes[location.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt={`QR code for ${location.name}`}
                      className="mx-auto h-[1.18in] w-[1.18in]"
                      src={qrCodes[location.id]}
                    />
                  ) : (
                    <div className="mx-auto flex h-[1.18in] w-[1.18in] items-center justify-center border border-dashed border-[#c9b99c] text-[8px] text-[#7a705f]">
                      Preparing QR
                    </div>
                  )}
                </div>
                <h2 className="w-full truncate text-[11px] font-bold leading-tight">{location.name}</h2>
                <p className="mt-0.5 w-full truncate text-[8px] leading-tight">
                  #{location.locationNumber} · {location.area}
                </p>
                <p className="mt-0.5 w-full truncate text-[7px] leading-tight text-[#5f533f]">
                  {location.kind} · {location.itemCount} items
                </p>
              </article>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
