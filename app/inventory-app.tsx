"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import jsQR from "jsqr";
import {
  Camera,
  Clock3,
  Download,
  Home,
  LayoutGrid,
  List,
  MapPin,
  Package,
  Pencil,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Location = {
  id: string;
  name: string;
  area: string;
  kind: string;
  code: string;
  locationNumber: number;
  notes: string;
  photoUrl: string | null;
  itemCount: number;
};

type Item = {
  id: string;
  locationId: string;
  name: string;
  category: string;
  quantity: number;
  description: string;
  tags: string;
  photoUrls: string[];
  photoUrl: string | null;
  checkedOutAt: string | null;
  checkedOutBy: string;
  createdBy: string;
  updatedAt: string;
  locationName: string;
  area: string;
  code: string;
  locationNumber: number;
};

type InventoryView = "gallery" | "list";

type ApiResult = {
  error?: string;
  id?: string;
  deleted?: number;
  item?: Item | null;
  locations?: Location[];
  items?: Item[];
  serverTiming?: {
    databaseMs?: number;
    photoUploadMs?: number;
    totalMs?: number;
  };
  swapped?: boolean;
};

type PerformanceOperation = "item_save" | "qr_scan";

type PerformanceDetails = {
  cameraReadyMs?: number;
  databaseMs?: number;
  decoder?: string;
  photoBytes?: number;
  photoCount?: number;
  photoPrepMs?: number;
  photoUploadMs?: number;
  requestMs?: number;
  serverMs?: number;
};

type PerformanceMetric = {
  operation: PerformanceOperation;
  durationMs: number;
  details: PerformanceDetails;
};

type ScanResult = {
  ok: boolean;
  message: string;
};

type DetectedBarcode = {
  rawValue?: string;
};

type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>;
};

declare global {
  interface Window {
    BarcodeDetector?: BarcodeDetectorConstructor;
  }
}

const areaOptions = [
  "Garage",
  "Shed",
  "Attic",
  "Closet",
  "Kitchen",
  "Kids rooms",
  "Laundry",
  "Basement",
];

const categoryOptions = [
  "Baby",
  "Camping",
  "Clothes",
  "Decor",
  "Documents",
  "Holiday",
  "Kitchen",
  "Tools",
  "Toys",
  "Other",
];

const maxPhotoBytes = 180_000;
const maxPhotoEdge = 720;
const maxPhotosPerPick = 8;
const skipPhotoCompressionTypes = new Set(["image/gif", "image/svg+xml"]);
const qrDecodeMaxEdge = 960;

function recordPerformance(metric: PerformanceMetric) {
  void fetch("/api/performance", {
    body: JSON.stringify(metric),
    headers: { "content-type": "application/json" },
    keepalive: true,
    method: "POST",
  }).catch(() => undefined);
}

function elapsedLabel(checkedOutAt: string, now: number) {
  const elapsedMinutes = Math.max(
    0,
    Math.floor((now - new Date(`${checkedOutAt.replace(" ", "T")}Z`).getTime()) / 60_000),
  );
  if (elapsedMinutes < 60) return `${elapsedMinutes} min`;
  const hours = Math.floor(elapsedMinutes / 60);
  if (hours < 24) return `${hours} hr ${elapsedMinutes % 60} min`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ${hours % 24} hr`;
}

async function loadImage(file: File) {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not prepare this photo."));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function canvasBlob(canvas: HTMLCanvasElement, quality: number) {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not shrink this photo."))),
      "image/jpeg",
      quality,
    );
  });
}

async function shrinkPhoto(file: File) {
  if (!file.type.startsWith("image/") || skipPhotoCompressionTypes.has(file.type)) return file;

  const image = await loadImage(file);
  const largestEdge = Math.max(image.naturalWidth, image.naturalHeight);
  const alreadySmall = file.size <= maxPhotoBytes && largestEdge <= maxPhotoEdge && file.type === "image/jpeg";
  if (alreadySmall) return file;

  const scale = Math.min(1, maxPhotoEdge / largestEdge);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare this photo.");
  context.drawImage(image, 0, 0, width, height);

  for (const quality of [0.72, 0.6, 0.48]) {
    const blob = await canvasBlob(canvas, quality);
    if (blob.size <= maxPhotoBytes || blob.size < file.size) {
      return new File([blob], "inventory-photo.jpg", { type: "image/jpeg" });
    }
  }

  const smallerCanvas = document.createElement("canvas");
  const smallerScale = Math.min(1, 560 / largestEdge);
  smallerCanvas.width = Math.max(1, Math.round(image.naturalWidth * smallerScale));
  smallerCanvas.height = Math.max(1, Math.round(image.naturalHeight * smallerScale));
  const smallerContext = smallerCanvas.getContext("2d");
  if (!smallerContext) throw new Error("Could not prepare this photo.");
  smallerContext.drawImage(image, 0, 0, smallerCanvas.width, smallerCanvas.height);

  const blob = await canvasBlob(smallerCanvas, 0.44);
  if (blob.size > maxPhotoBytes && blob.size >= file.size) {
    throw new Error("This photo is still too large. Try taking it a little farther away or choose a smaller image.");
  }

  return new File([blob], "inventory-photo.jpg", { type: "image/jpeg" });
}

async function shrinkPhotoFields(form: FormData) {
  const photos = [
    ...form.getAll("photos"),
    form.get("photo"),
  ].filter((photo): photo is File => photo instanceof File && photo.size > 0);

  form.delete("photo");
  form.delete("photos");

  for (const photo of photos.slice(0, maxPhotosPerPick)) {
    form.append("photos", await shrinkPhoto(photo));
  }
}

async function shrinkPhotoField(form: FormData, fieldName: string) {
  const photo = form.get(fieldName);
  if (!(photo instanceof File) || photo.size === 0) return;
  form.set(fieldName, await shrinkPhoto(photo));
}

export function InventoryApp() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [query, setQuery] = useState("");
  const [selectedLocation, setSelectedLocation] = useState("all");
  const [status, setStatus] = useState("Loading inventory...");
  const [formError, setFormError] = useState("");
  const [savingAction, setSavingAction] = useState<
    "location" | "editLocation" | "item" | "quickItem" | "editItem" | null
  >(null);
  const [deletingLocation, setDeletingLocation] = useState<string | null>(null);
  const [deletingItem, setDeletingItem] = useState<string | null>(null);
  const [locationOpen, setLocationOpen] = useState(false);
  const [itemOpen, setItemOpen] = useState(false);
  const [quickItemOpen, setQuickItemOpen] = useState(false);
  const [quickItemCount, setQuickItemCount] = useState(0);
  const [editingLocation, setEditingLocation] = useState<Location | null>(null);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [activeTab, setActiveTab] = useState("inventory");
  const [inventoryView, setInventoryView] = useState<InventoryView>("gallery");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [updatingCheckout, setUpdatingCheckout] = useState<string | null>(null);
  const [recentlyReturnedId, setRecentlyReturnedId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const selectedLocationRecord = locations.find(
    (location) => location.id === selectedLocation,
  );

  const dashboardStats = useMemo(() => {
    const areas = new Set(locations.map((location) => location.area));
    const photographed = items.reduce(
      (total, item) => total + (item.photoUrls?.length || (item.photoUrl ? 1 : 0)),
      0,
    );
    return { areas: areas.size, photographed };
  }, [items, locations]);

  const visibleItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedLocation !== "all" && item.locationId !== selectedLocation) return false;
      if (!normalizedQuery) return true;
      return [
        item.name,
        item.category,
        item.description,
        item.tags,
        item.locationName,
        item.area,
        `#${item.locationNumber}`,
      ].some((value) => value.toLowerCase().includes(normalizedQuery));
    });
  }, [items, query, selectedLocation]);

  const checkedOutItems = useMemo(
    () =>
      items
        .filter((item) => item.checkedOutAt)
        .sort(
          (left, right) =>
            new Date(`${left.checkedOutAt!.replace(" ", "T")}Z`).getTime() -
            new Date(`${right.checkedOutAt!.replace(" ", "T")}Z`).getTime(),
        ),
    [items],
  );

  const checkedOutGroups = useMemo(() => {
    const groups = new Map<
      number,
      { locationNumber: number; area: string; locationName: string; items: Item[] }
    >();

    for (const item of checkedOutItems) {
      const group = groups.get(item.locationNumber);
      if (group) {
        group.items.push(item);
      } else {
        groups.set(item.locationNumber, {
          locationNumber: item.locationNumber,
          area: item.area,
          locationName: item.locationName,
          items: [item],
        });
      }
    }

    return [...groups.values()];
  }, [checkedOutItems]);

  async function readJson(response: Response): Promise<ApiResult> {
    try {
      return await response.json();
    } catch {
      if (response.status === 413) {
        return {
          error:
            "That photo was too large to upload. The app has been updated to shrink photos before saving.",
        };
      }

      return {
        error: response.ok
          ? ""
          : "The app could not read the save response. Please try again.",
      };
    }
  }

  async function loadInventory(locationId = selectedLocation) {
    const response = await fetch("/api/inventory");
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Inventory failed to load.");

    const nextLocations = data.locations ?? [];
    setLocations(nextLocations);
    const nextItems = data.items ?? [];
    setItems(nextItems);

    if (typeof window !== "undefined") {
      const searchParams = new URLSearchParams(window.location.search);
      const scannedItemId = searchParams.get("item");
      const scannedItem = nextItems.find((item) => item.id === scannedItemId);

      if (scannedItem) {
        setActiveTab("inventory");
        setSelectedLocation(scannedItem.locationId);
        setQuery(scannedItem.name);
        setEditingItem(scannedItem);
      }

      const scannedLocation = searchParams.get("location");
      if (
        !scannedItem &&
        locationId === "all" &&
        scannedLocation &&
        nextLocations.some((location) => location.id === scannedLocation)
      ) {
        setSelectedLocation(scannedLocation);
      }
    }

    setStatus("");
  }

  function addSavedItemToState(savedItem: Item) {
    setItems((current) => [
      savedItem,
      ...current.filter((item) => item.id !== savedItem.id),
    ]);
    setLocations((current) =>
      current.map((location) =>
        location.id === savedItem.locationId
          ? { ...location, itemCount: location.itemCount + 1 }
          : location,
      ),
    );
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadInventory().catch((error) => setStatus(error.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  async function submitLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setFormError("");
    setSavingAction("location");
    setStatus("Saving location...");

    const form = new FormData(formElement);
    form.set("type", "location");

    try {
      if (form.get("profilePhoto") instanceof File) {
        setStatus("Preparing location photo...");
        await shrinkPhotoField(form, "profilePhoto");
      }
      setStatus("Saving location...");

      const response = await fetch("/api/inventory", {
        method: "POST",
        body: form,
      });
      const data = await readJson(response);
      if (!response.ok || !data.id) {
        const message = data.error || "Could not save this location.";
        setFormError(message);
        setStatus(message);
        return;
      }

      formElement.reset();
      setLocationOpen(false);
      setSelectedLocation(data.id);
      await loadInventory(data.id);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not save this location.";
      setFormError(message);
      setStatus(message);
    } finally {
      setSavingAction(null);
    }
  }

  async function submitEditLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setFormError("");
    setSavingAction("editLocation");
    setStatus("Saving location...");

    const form = new FormData(formElement);
    form.set("type", "location");
    const id = String(form.get("id") ?? "");

    try {
      if (form.get("profilePhoto") instanceof File) {
        setStatus("Preparing location photo...");
        await shrinkPhotoField(form, "profilePhoto");
      }
      setStatus("Saving location...");

      const response = await fetch("/api/inventory", {
        body: form,
        method: "PATCH",
      });
      const data = await readJson(response);
      if (!response.ok || !data.id) {
        const message = data.error || "Could not update this location.";
        setFormError(message);
        setStatus(message);
        return;
      }

      setEditingLocation(null);
      setSelectedLocation(id);
      await loadInventory(id);
      setStatus(
        data.swapped
          ? "Location updated. The two location numbers were swapped."
          : "Location updated.",
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not update this location.";
      setFormError(message);
      setStatus(message);
    } finally {
      setSavingAction(null);
    }
  }

  async function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const startedAt = performance.now();
    const formElement = event.currentTarget;
    setFormError("");
    setSavingAction("item");
    setStatus("Saving item...");

    const form = new FormData(formElement);
    form.set("type", "item");
    let photoPrepMs = 0;
    let requestMs = 0;

    try {
      if (
        [...form.getAll("photos"), form.get("photo")].some(
          (photo) => photo instanceof File && photo.size > 0,
        )
      ) {
        setStatus("Preparing photo...");
        const photoPrepStartedAt = performance.now();
        await shrinkPhotoFields(form);
        photoPrepMs = performance.now() - photoPrepStartedAt;
      }
      setStatus("Saving item...");

      const requestStartedAt = performance.now();
      const response = await fetch("/api/inventory", {
        method: "POST",
        body: form,
      });
      requestMs = performance.now() - requestStartedAt;
      const data = await readJson(response);
      if (!response.ok) {
        const message = data.error || "Could not save this item.";
        setFormError(message);
        setStatus(message);
        return;
      }

      formElement.reset();
      setItemOpen(false);
      if (data.item) {
        addSavedItemToState(data.item);
      } else {
        await loadInventory();
      }

      const photos = form
        .getAll("photos")
        .filter((photo): photo is File => photo instanceof File && photo.size > 0);
      const durationMs = performance.now() - startedAt;
      recordPerformance({
        operation: "item_save",
        durationMs,
        details: {
          databaseMs: data.serverTiming?.databaseMs,
          photoBytes: photos.reduce((total, photo) => total + photo.size, 0),
          photoCount: photos.length,
          photoPrepMs,
          photoUploadMs: data.serverTiming?.photoUploadMs,
          requestMs,
          serverMs: data.serverTiming?.totalMs,
        },
      });
      setStatus("Item saved.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not save this item.";
      setFormError(message);
      setStatus(message);
    } finally {
      setSavingAction(null);
    }
  }

  async function submitQuickItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const startedAt = performance.now();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const photos = form
      .getAll("photos")
      .filter((photo): photo is File => photo instanceof File && photo.size > 0);

    setFormError("");
    if (photos.length === 0) {
      setFormError("Take or choose a photo first.");
      return;
    }

    form.set("type", "item");
    form.set("name", `Photo item ${new Date().toLocaleString()}`);
    form.set("category", "Other");
    form.set("quantity", "1");
    form.set("tags", "quick add, needs details");
    form.set("description", "Quick-added photo. Add details later.");

    setSavingAction("quickItem");
    setStatus("Saving quick photo...");
    let photoPrepMs = 0;
    let requestMs = 0;

    try {
      const photoPrepStartedAt = performance.now();
      await shrinkPhotoFields(form);
      photoPrepMs = performance.now() - photoPrepStartedAt;

      const requestStartedAt = performance.now();
      const response = await fetch("/api/inventory", {
        body: form,
        method: "POST",
      });
      requestMs = performance.now() - requestStartedAt;
      const data = await readJson(response);
      if (!response.ok || !data.item) {
        const message = data.error || "Could not save this quick photo.";
        setFormError(message);
        setStatus(message);
        return;
      }

      addSavedItemToState(data.item);
      setQuickItemCount((count) => count + 1);
      formElement.reset();
      setStatus("Saved. Ready for the next photo.");

      const compressedPhotos = form
        .getAll("photos")
        .filter((photo): photo is File => photo instanceof File && photo.size > 0);
      recordPerformance({
        operation: "item_save",
        durationMs: performance.now() - startedAt,
        details: {
          databaseMs: data.serverTiming?.databaseMs,
          photoBytes: compressedPhotos.reduce((total, photo) => total + photo.size, 0),
          photoCount: compressedPhotos.length,
          photoPrepMs,
          photoUploadMs: data.serverTiming?.photoUploadMs,
          requestMs,
          serverMs: data.serverTiming?.totalMs,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not save this quick photo.";
      setFormError(message);
      setStatus(message);
    } finally {
      setSavingAction(null);
    }
  }

  async function submitEditItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setFormError("");
    setSavingAction("editItem");
    setStatus("Saving changes...");

    const form = new FormData(formElement);
    form.set("type", "item");

    try {
      if (
        [...form.getAll("photos"), form.get("photo")].some(
          (photo) => photo instanceof File && photo.size > 0,
        )
      ) {
        setStatus("Preparing photo...");
        await shrinkPhotoFields(form);
      }
      setStatus("Saving changes...");

      const response = await fetch("/api/inventory", {
        method: "PATCH",
        body: form,
      });
      const data = await readJson(response);
      if (!response.ok) {
        const message = data.error || "Could not update this item.";
        setFormError(message);
        setStatus(message);
        return;
      }

      setEditingItem(null);
      await loadInventory();
      setStatus("Item updated.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not update this item.";
      setFormError(message);
      setStatus(message);
    } finally {
      setSavingAction(null);
    }
  }

  async function deleteLocation(location: Location) {
    const warning =
      location.itemCount > 0
        ? `Delete ${location.name} and its ${location.itemCount} saved item${location.itemCount === 1 ? "" : "s"}? This also removes their photos.`
        : `Delete ${location.name}?`;

    if (!window.confirm(warning)) return;

    setFormError("");
    setDeletingLocation(location.id);
    setStatus("Deleting location...");

    try {
      const response = await fetch("/api/inventory", {
        body: JSON.stringify({ locationIds: [location.id] }),
        headers: { "content-type": "application/json" },
        method: "DELETE",
      });
      const data = await readJson(response);
      if (!response.ok) {
        const message = data.error || "Could not delete this location.";
        setFormError(message);
        setStatus(message);
        return;
      }

      const nextSelected =
        selectedLocation === location.id ? "all" : selectedLocation;
      setSelectedLocation(nextSelected);
      await loadInventory(nextSelected);
      setStatus("Location deleted.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not delete this location.";
      setFormError(message);
      setStatus(message);
    } finally {
      setDeletingLocation(null);
    }
  }

  async function deleteItem(item: Item) {
    if (
      !window.confirm(
        `Delete ${item.name}? This removes the item${item.photoUrl ? " and its photo" : ""}, but keeps ${item.locationName}.`,
      )
    ) {
      return;
    }

    setFormError("");
    setDeletingItem(item.id);
    setStatus("Deleting item...");

    try {
      const response = await fetch("/api/inventory", {
        body: JSON.stringify({ itemIds: [item.id] }),
        headers: { "content-type": "application/json" },
        method: "DELETE",
      });
      const data = await readJson(response);
      if (!response.ok) {
        const message = data.error || "Could not delete this item.";
        setFormError(message);
        setStatus(message);
        return;
      }

      if (editingItem?.id === item.id) setEditingItem(null);
      await loadInventory();
      setStatus("Item deleted.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not delete this item.";
      setFormError(message);
      setStatus(message);
    } finally {
      setDeletingItem(null);
    }
  }

  async function updateCheckout(item: Item, action: "checkout" | "return") {
    setUpdatingCheckout(item.id);
    setStatus(action === "checkout" ? `Checking out ${item.name}...` : `Returning ${item.name}...`);

    try {
      const response = await fetch("/api/inventory", {
        body: JSON.stringify({ action, id: item.id }),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      });
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || "Could not update checkout status.");
      await loadInventory();

      if (action === "return") {
        setActiveTab("inventory");
        setSelectedLocation(item.locationId);
        setRecentlyReturnedId(item.id);
        window.setTimeout(() => {
          document
            .getElementById(`item-${item.id}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 100);
        window.setTimeout(
          () => setRecentlyReturnedId((current) => (current === item.id ? null : current)),
          4_000,
        );
      }

      setStatus(action === "checkout" ? `${item.name} is checked out.` : `${item.name} was put back.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not update checkout status.";
      setFormError(message);
      setStatus(message);
    } finally {
      setUpdatingCheckout(null);
    }
  }

  function closeLocation(open: boolean) {
    setLocationOpen(open);
    if (!open) setFormError("");
  }

  function closeEditLocation(open: boolean) {
    if (!open) {
      setEditingLocation(null);
      setFormError("");
    }
  }

  function closeItem(open: boolean) {
    setItemOpen(open);
    if (!open) setFormError("");
  }

  function closeQuickItem(open: boolean) {
    setQuickItemOpen(open);
    if (open) setQuickItemCount(0);
    if (!open) setFormError("");
  }

  function closeEditItem(open: boolean) {
    if (!open) {
      setEditingItem(null);
      setFormError("");
    }
  }

  const handleQrScan = useCallback(
    (rawValue: string): ScanResult => {
      let scanUrl: URL;

      try {
        scanUrl = new URL(rawValue, window.location.origin);
      } catch {
        return {
          ok: false,
          message: "That QR code is not an inventory label from this app.",
        };
      }

      const itemId = scanUrl.searchParams.get("item");
      const locationId = scanUrl.searchParams.get("location");

      if (itemId) {
        const scannedItem = items.find((item) => item.id === itemId);
        if (!scannedItem) {
          return {
            ok: false,
            message: "I could not find that item anymore. Try refreshing the inventory.",
          };
        }

        setActiveTab("inventory");
        setSelectedLocation(scannedItem.locationId);
        setQuery(scannedItem.name);
        setEditingItem(scannedItem);
        setStatus(`Opened ${scannedItem.name}.`);
        return { ok: true, message: `Opened ${scannedItem.name}.` };
      }

      if (locationId) {
        const scannedLocation = locations.find((location) => location.id === locationId);
        if (!scannedLocation) {
          return {
            ok: false,
            message: "I could not find that location anymore. Try refreshing the inventory.",
          };
        }

        setActiveTab("inventory");
        setSelectedLocation(scannedLocation.id);
        setQuery("");
        setQuickItemOpen(true);
        setStatus(`Scanned #${scannedLocation.locationNumber} · ${scannedLocation.name}. Ready for quick photos.`);
        return {
          ok: true,
          message: `Scanned #${scannedLocation.locationNumber} · ${scannedLocation.name}.`,
        };
      }

      return {
        ok: false,
        message: "That QR code does not point to an item or location.",
      };
    },
    [items, locations],
  );

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#f7f2ea] text-[#1f2520]">
      <section className="border-b border-[#dacdbb] bg-[#fffaf1] px-4 py-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#6c7d46]">
              <Home className="h-4 w-4" />
              Whole-house inventory
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-4xl">
              Find the thing without opening every tote.
            </h1>
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
            <LocationDialog
              error={locationOpen ? formError : ""}
              isSaving={savingAction === "location"}
              open={locationOpen}
              setOpen={closeLocation}
              onSubmit={submitLocation}
            />
            <EditLocationDialog
              error={editingLocation ? formError : ""}
              isSaving={savingAction === "editLocation"}
              key={editingLocation?.id ?? "new-location-edit"}
              location={editingLocation}
              setOpen={closeEditLocation}
              onSubmit={submitEditLocation}
            />
            <ItemDialog
              error={itemOpen ? formError : ""}
              isSaving={savingAction === "item"}
              open={itemOpen}
              setOpen={closeItem}
              locations={locations}
              selectedLocation={selectedLocationRecord?.id}
              onSubmit={submitItem}
            />
            <QuickItemDialog
              count={quickItemCount}
              error={quickItemOpen ? formError : ""}
              isSaving={savingAction === "quickItem"}
              open={quickItemOpen}
              setOpen={closeQuickItem}
              locations={locations}
              selectedLocation={selectedLocationRecord?.id}
              onSubmit={submitQuickItem}
            />
            <QrScannerDialog
              onPerformance={recordPerformance}
              open={scannerOpen}
              setOpen={setScannerOpen}
              onScan={handleQrScan}
            />
            <EditItemDialog
              error={editingItem ? formError : ""}
              isDeleting={Boolean(editingItem && deletingItem === editingItem.id)}
              isSaving={savingAction === "editItem"}
              item={editingItem}
              locations={locations}
              onDelete={deleteItem}
              onSubmit={submitEditItem}
              setOpen={closeEditItem}
            />
            <Button
              className="h-11 min-w-0 rounded-md border-[#b7a98f] bg-white px-3 text-[#1f2520] hover:bg-[#f4ead8]"
              onClick={() => setScannerOpen(true)}
              type="button"
              variant="outline"
            >
              <QrCode className="h-4 w-4" />
              Scan QR
            </Button>
            <Button
              asChild
              className="h-11 min-w-0 rounded-md border-[#b7a98f] bg-white px-3 text-[#1f2520] hover:bg-[#f4ead8]"
              variant="outline"
            >
              <a href="/labels">
                <Printer className="h-4 w-4" />
                Print QR labels
              </a>
            </Button>
            <Button
              asChild
              className="h-11 min-w-0 rounded-md border-[#b7a98f] bg-white px-3 text-[#1f2520] hover:bg-[#f4ead8]"
              variant="outline"
            >
              <a href="/item-labels">
                <QrCode className="h-4 w-4" />
                Small area labels
              </a>
            </Button>
            <Button
              asChild
              className="h-11 min-w-0 rounded-md border-[#b7a98f] bg-white px-3 text-[#1f2520] hover:bg-[#f4ead8]"
              variant="outline"
            >
              <a href="/api/backup">
                <Download className="h-4 w-4" />
                Backup
              </a>
            </Button>
          </div>
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-7xl gap-4 px-4 py-5 sm:px-6 lg:grid-cols-[300px_1fr]">
        <aside className="min-w-0 space-y-4">
          <div className="grid min-w-0 grid-cols-3 gap-2">
            <Stat label="Items" value={items.length} />
            <Stat label="Areas" value={dashboardStats.areas} />
            <Stat label="Photos" value={dashboardStats.photographed} />
          </div>

          <div className="rounded-lg border border-[#dacdbb] bg-white p-3">
            <Label htmlFor="location-filter" className="text-xs text-[#7a705f]">
              Tote or location
            </Label>
            <Select value={selectedLocation} onValueChange={setSelectedLocation}>
              <SelectTrigger id="location-filter" className="mt-2 h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All totes and locations</SelectItem>
                {locations.map((location) => (
                  <SelectItem key={location.id} value={location.id}>
                    #{location.locationNumber} · {location.area} / {location.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="rounded-lg border border-[#dacdbb] bg-white">
            <div className="border-b border-[#eee4d5] p-3">
              <p className="text-sm font-semibold">Storage map</p>
              <p className="text-xs text-[#7a705f]">
                QR codes point to a tote or physical location.
              </p>
            </div>
            <div className="max-h-[520px] overflow-y-auto overflow-x-hidden p-2">
              {locations.length === 0 ? (
                <EmptyLine text="Add your first tote, shelf, closet, or bin." />
              ) : (
                locations.map((location) => (
                  <div
                    key={location.id}
                    className={`mb-2 grid w-full grid-cols-[1fr_auto_auto] items-start gap-2 rounded-md border p-2 transition ${
                      selectedLocation === location.id
                        ? "border-[#6c7d46] bg-[#f0f5e5]"
                        : "border-[#eee4d5] bg-[#fffdf8] hover:bg-[#f6efdf]"
                    }`}
                  >
                    <button
                      className="flex min-w-0 items-start gap-3 rounded-sm p-1 text-left"
                      onClick={() => setSelectedLocation(location.id)}
                    >
                      <LocationAvatar location={location} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold">
                          {location.name}
                        </span>
                        <span className="block text-xs text-[#7a705f]">
                          {location.area} / {location.kind} / {location.itemCount} items
                        </span>
                      </span>
                    </button>
                    <Button
                      aria-label={`Edit ${location.name}`}
                      className="h-8 w-8 shrink-0 rounded-md border-[#d8cab5] text-[#5f6842] hover:bg-[#f0f5e5]"
                      onClick={() => {
                        setFormError("");
                        setEditingLocation(location);
                      }}
                      size="icon"
                      type="button"
                      variant="outline"
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      aria-label={`Delete ${location.name}`}
                      className="h-8 w-8 shrink-0 rounded-md border-[#e0c7b4] text-[#8a4a2b] hover:bg-[#fff1e8]"
                      disabled={deletingLocation === location.id}
                      onClick={() => deleteLocation(location)}
                      size="icon"
                      type="button"
                      variant="outline"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>

        <section className="min-w-0">
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="sticky top-2 z-30 mb-4 grid h-14 w-full grid-cols-2 overflow-hidden rounded-full border border-[#cfc1ad] bg-[#e8dece] p-1 shadow-md">
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-[#1f2520] shadow-sm transition-transform duration-200 ease-out ${
                  activeTab === "put-back" ? "translate-x-full" : "translate-x-0"
                }`}
              />
              <TabsTrigger
                className="z-10 h-full rounded-full border-0 bg-transparent text-[#625b4f] transition-colors duration-200 data-[state=active]:bg-transparent data-[state=active]:text-white data-[state=active]:shadow-none"
                value="inventory"
              >
                <Package className="h-4 w-4" />
                Inventory
              </TabsTrigger>
              <TabsTrigger
                className="z-10 h-full rounded-full border-0 bg-transparent text-[#625b4f] transition-colors duration-200 data-[state=active]:bg-transparent data-[state=active]:text-white data-[state=active]:shadow-none"
                value="put-back"
              >
                <Clock3 className="h-4 w-4" />
                Checked Out
                {checkedOutItems.length > 0 ? (
                  <Badge className="ml-1 bg-[#a65d35] px-1.5 text-white">
                    {checkedOutItems.length}
                  </Badge>
                ) : null}
              </TabsTrigger>
            </TabsList>

            <TabsContent className="space-y-4" value="inventory">
          <div className="rounded-lg border border-[#dacdbb] bg-white p-3">
            <div className="flex items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-[#d8cab5] bg-[#fffaf1] px-3">
                <Search className="h-5 w-5 shrink-0 text-[#7a705f]" />
                <Input
                  className="h-12 min-w-0 border-0 bg-transparent px-0 text-base shadow-none focus-visible:ring-0"
                  placeholder="Search items..."
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div
                aria-label="Inventory view"
                className="grid shrink-0 grid-cols-2 rounded-md border border-[#d8cab5] bg-[#eee4d5] p-1"
                role="group"
              >
                <Button
                  aria-label="Gallery view"
                  aria-pressed={inventoryView === "gallery"}
                  className={`h-9 w-9 rounded-sm ${
                    inventoryView === "gallery"
                      ? "bg-white text-[#1f2520] shadow-sm hover:bg-white"
                      : "text-[#7a705f] hover:bg-[#f7f2ea]"
                  }`}
                  onClick={() => setInventoryView("gallery")}
                  size="icon"
                  title="Gallery view"
                  type="button"
                  variant="ghost"
                >
                  <LayoutGrid className="h-4 w-4" />
                </Button>
                <Button
                  aria-label="List view"
                  aria-pressed={inventoryView === "list"}
                  className={`h-9 w-9 rounded-sm ${
                    inventoryView === "list"
                      ? "bg-white text-[#1f2520] shadow-sm hover:bg-white"
                      : "text-[#7a705f] hover:bg-[#f7f2ea]"
                  }`}
                  onClick={() => setInventoryView("list")}
                  size="icon"
                  title="List view"
                  type="button"
                  variant="ghost"
                >
                  <List className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {status ? (
              <p className="mt-2 text-sm text-[#8a5a32]">{status}</p>
            ) : null}
          </div>

          {selectedLocationRecord ? (
            <div className="rounded-lg border border-[#cdd8ae] bg-[#f4f8eb] p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <Badge className="mb-2 bg-[#6c7d46] text-white">
                    Scan destination
                  </Badge>
                    <h2 className="flex items-center gap-2 text-xl font-semibold">
                      <LocationAvatar location={selectedLocationRecord} size="md" />
                      {selectedLocationRecord.name}
                    </h2>
                  <p className="text-sm text-[#606b48]">
                    {selectedLocationRecord.area} / {selectedLocationRecord.kind}
                    {selectedLocationRecord.notes
                      ? ` / ${selectedLocationRecord.notes}`
                      : ""}
                  </p>
                </div>
                <Button
                  className="h-11 rounded-md bg-[#1f2520] text-white hover:bg-[#364132]"
                  onClick={() => setQuickItemOpen(true)}
                >
                  <Camera className="h-4 w-4" />
                  Quick add photos
                </Button>
              </div>
            </div>
          ) : null}

          {visibleItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#c9b99c] bg-[#fffaf1] p-10 text-center">
              <Sparkles className="mx-auto h-8 w-8 text-[#6c7d46]" />
              <h2 className="mt-3 text-lg font-semibold">
                {items.length === 0 ? "Start with one tote and one photo." : "No items match this view."}
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-[#7a705f]">
                {items.length === 0
                  ? "Add a location, print its QR label, then scan that tote whenever you put something in it."
                  : "Try clearing the search or choosing all totes and locations."}
              </p>
            </div>
          ) : inventoryView === "gallery" ? (
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:gap-2 xl:grid-cols-5">
              {visibleItems.map((item) => (
                <GalleryItem
                  item={item}
                  key={item.id}
                  recentlyReturned={recentlyReturnedId === item.id}
                  onOpen={() => {
                    setFormError("");
                    setEditingItem(item);
                  }}
                />
              ))}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {visibleItems.map((item) => (
                <article
                  id={`item-${item.id}`}
                  key={item.id}
                  className={`overflow-hidden rounded-lg border bg-white transition-shadow ${
                    recentlyReturnedId === item.id
                      ? "border-[#6c7d46] ring-4 ring-[#cdd8ae]"
                      : "border-[#dacdbb]"
                  }`}
                >
                  <div className="flex aspect-[4/3] items-center justify-center bg-[#eee4d5]">
                    {item.photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        alt=""
                        className="h-full w-full object-cover"
                        src={item.photoUrl}
                      />
                    ) : (
                      <Package className="h-10 w-10 text-[#9a8b73]" />
                    )}
                  </div>
                  <div className="space-y-3 p-4">
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-semibold leading-tight">{item.name}</h3>
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary">x{item.quantity}</Badge>
                          <Button
                            aria-label={`Edit ${item.name}`}
                            className="h-8 w-8 rounded-md border-[#d8cab5] text-[#5f533f] hover:bg-[#f6efdf]"
                            onClick={() => setEditingItem(item)}
                            size="icon"
                            type="button"
                            variant="outline"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            aria-label={`Delete ${item.name}`}
                            className="h-8 w-8 rounded-md border-[#e0c7b4] text-[#8a4a2b] hover:bg-[#fff1e8]"
                            disabled={deletingItem === item.id}
                            onClick={() => deleteItem(item)}
                            size="icon"
                            type="button"
                            variant="outline"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      <p className="mt-1 text-sm text-[#7a705f]">
                        #{item.locationNumber} · {item.area} / {item.locationName}
                      </p>
                      {recentlyReturnedId === item.id ? (
                        <Badge className="mt-2 bg-[#6c7d46] text-white">
                          Returned here
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Badge className="bg-[#f1eadc] text-[#5f533f]">
                        <Tag className="mr-1 h-3 w-3" />
                        {item.category}
                      </Badge>
                      {item.tags
                        .split(",")
                        .map((tag) => tag.trim())
                        .filter(Boolean)
                        .slice(0, 4)
                        .map((tag) => (
                          <Badge
                            className="bg-[#fff7e8] text-[#7a5b2f]"
                            key={`${item.id}-${tag}`}
                          >
                            {tag}
                          </Badge>
                        ))}
                      <Badge className="bg-[#e8efd8] text-[#4f6032]">
                        <QrCode className="mr-1 h-3 w-3" />
                        {item.code}
                      </Badge>
                      {(item.photoUrls?.length ?? 0) > 1 ? (
                        <Badge className="bg-[#edf1f7] text-[#45576f]">
                          {item.photoUrls.length} photos
                        </Badge>
                      ) : null}
                    </div>
                    {item.description ? (
                      <p className="text-sm leading-6 text-[#5f533f]">
                        {item.description}
                      </p>
                    ) : null}
                    {item.checkedOutAt ? (
                      <div className="rounded-md border border-[#e0b38e] bg-[#fff4e8] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="flex items-center gap-1.5 text-sm font-semibold text-[#8a4a2b]">
                              <Clock3 className="h-4 w-4" />
                              Out for {elapsedLabel(item.checkedOutAt, now)}
                            </p>
                            <p className="mt-1 text-xs text-[#7a5b43]">
                              Put back in #{item.locationNumber} · {item.area} / {item.locationName}
                            </p>
                          </div>
                          <Button
                            className="shrink-0 border-[#d49a72] bg-white text-[#7d3c18] hover:bg-[#ffeadb]"
                            disabled={updatingCheckout === item.id}
                            onClick={() => updateCheckout(item, "return")}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <RotateCcw className="h-4 w-4" />
                            Put back
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        className="w-full border-[#b7a98f] bg-[#fffaf1] text-[#1f2520] hover:bg-[#f4ead8]"
                        disabled={updatingCheckout === item.id}
                        onClick={() => updateCheckout(item, "checkout")}
                        type="button"
                        variant="outline"
                      >
                        <Clock3 className="h-4 w-4" />
                        Check out
                      </Button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
            </TabsContent>

            <TabsContent className="space-y-3" value="put-back">
              <div className="rounded-lg border border-[#dacdbb] bg-white p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h2 className="text-xl font-semibold">Put-back priority list</h2>
                    <p className="mt-1 text-sm text-[#7a705f]">
                      Grouped by location number. Groups and items with the longest wait appear first.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className="bg-[#1f2520] text-white">
                      {checkedOutItems.length} out
                    </Badge>
                    <Button
                      className="border-[#b7a98f] bg-white text-[#1f2520] hover:bg-[#f4ead8]"
                      onClick={() => setActiveTab("inventory")}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <Package className="h-4 w-4" />
                      Back to inventory
                    </Button>
                  </div>
                </div>
              </div>

              {checkedOutItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#c9b99c] bg-[#fffaf1] p-10 text-center">
                  <RotateCcw className="mx-auto h-8 w-8 text-[#6c7d46]" />
                  <h2 className="mt-3 text-lg font-semibold">Everything is put back.</h2>
                  <p className="mt-2 text-sm text-[#7a705f]">
                    Checked-out items will appear here with their return location.
                  </p>
                  <Button
                    className="mt-4 bg-[#1f2520] text-white hover:bg-[#364132]"
                    onClick={() => setActiveTab("inventory")}
                    type="button"
                  >
                    <Package className="h-4 w-4" />
                    Go to inventory
                  </Button>
                </div>
              ) : (
                checkedOutGroups.map((group) => (
                  <section
                    className="overflow-hidden rounded-lg border border-[#dfb68f] bg-[#fffaf1]"
                    key={group.locationNumber}
                  >
                    <div className="flex items-center gap-3 border-b border-[#ead4bd] bg-white p-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-black text-lg font-bold text-white">
                        {group.locationNumber}
                      </div>
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-[#8a4a2b]">
                          Return location
                        </p>
                        <h3 className="font-semibold">
                          {group.area} / {group.locationName}
                        </h3>
                        <p className="text-xs text-[#7a705f]">
                          {group.items.length} item{group.items.length === 1 ? "" : "s"} to put back
                        </p>
                      </div>
                    </div>
                    <div className="space-y-2 p-3">
                      {group.items.map((item) => (
                        <article className="rounded-md border border-[#ead4bd] bg-white p-3" key={item.id}>
                          <div className="flex gap-3">
                            {item.photoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                alt=""
                                className="h-20 w-20 shrink-0 rounded-md object-cover"
                                src={item.photoUrl}
                              />
                            ) : null}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div>
                                  <h4 className="font-semibold">{item.name}</h4>
                                  <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[#8a4a2b]">
                                    <Clock3 className="h-4 w-4" />
                                    Checked out {elapsedLabel(item.checkedOutAt!, now)} ago
                                  </p>
                                  {item.checkedOutBy ? (
                                    <p className="mt-2 text-xs text-[#7a705f]">
                                      Checked out by {item.checkedOutBy}
                                    </p>
                                  ) : null}
                                </div>
                                <Button
                                  className="bg-[#1f2520] text-white hover:bg-[#364132]"
                                  disabled={updatingCheckout === item.id}
                                  onClick={() => updateCheckout(item, "return")}
                                  type="button"
                                >
                                  <RotateCcw className="h-4 w-4" />
                                  Mark put back
                                </Button>
                              </div>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                ))
              )}
            </TabsContent>
          </Tabs>
        </section>
      </section>

    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0 rounded-lg border border-[#dacdbb] bg-white p-3">
      <p className="truncate text-2xl font-semibold">{value}</p>
      <p className="text-xs text-[#7a705f]">{label}</p>
    </div>
  );
}

function GalleryItem({
  item,
  recentlyReturned,
  onOpen,
}: {
  item: Item;
  recentlyReturned: boolean;
  onOpen: () => void;
}) {
  return (
    <article
      className={`relative aspect-square min-w-0 overflow-hidden rounded-md border bg-[#eee4d5] ${
        recentlyReturned
          ? "border-[#6c7d46] ring-2 ring-[#9aad6b]"
          : "border-[#dacdbb]"
      }`}
      id={`item-${item.id}`}
    >
      <button
        aria-label={`Open ${item.name}`}
        className="relative h-full w-full text-left"
        onClick={onOpen}
        type="button"
      >
        {item.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt=""
            className="h-full w-full object-cover"
            decoding="async"
            loading="lazy"
            src={item.photoUrl}
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center">
            <Package className="h-8 w-8 text-[#9a8b73]" />
          </span>
        )}

        {item.checkedOutAt ? (
          <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-sm bg-[#9a4f28] px-1.5 py-1 text-[10px] font-semibold text-white shadow-sm">
            <Clock3 className="h-3 w-3" />
            Out
          </span>
        ) : null}
        {item.quantity > 1 ? (
          <span className="absolute right-1.5 top-1.5 rounded-sm bg-white/90 px-1.5 py-1 text-[10px] font-semibold text-[#1f2520] shadow-sm">
            x{item.quantity}
          </span>
        ) : null}

        <span className="absolute inset-x-0 bottom-0 block bg-black/75 px-2 py-1.5 text-white">
          <span className="block truncate text-xs font-semibold">{item.name}</span>
          <span className="block truncate text-[10px] text-white/85">
            #{item.locationNumber} · {item.locationName}
          </span>
        </span>
      </button>
    </article>
  );
}

async function readWithBarcodeDetector(
  detector: InstanceType<BarcodeDetectorConstructor>,
  video: HTMLVideoElement,
) {
  const codes = await detector.detect(video);
  return codes.find((code) => code.rawValue)?.rawValue ?? "";
}

function readWithCanvas(video: HTMLVideoElement, canvas: HTMLCanvasElement | null) {
  if (!canvas || video.videoWidth === 0 || video.videoHeight === 0) return "";

  const scale = Math.min(1, qrDecodeMaxEdge / Math.max(video.videoWidth, video.videoHeight));
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "";

  context.drawImage(video, 0, 0, width, height);
  const imageData = context.getImageData(0, 0, width, height);
  return jsQR(imageData.data, width, height, { inversionAttempts: "dontInvert" })?.data ?? "";
}

function QrScannerDialog({
  open,
  setOpen,
  onScan,
  onPerformance,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  onScan: (rawValue: string) => ScanResult;
  onPerformance: (metric: PerformanceMetric) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [message, setMessage] = useState("Point your camera at an inventory QR label.");
  const [manualValue, setManualValue] = useState("");

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let animationFrame = 0;
    let stream: MediaStream | null = null;
    let detecting = false;
    let lastDetectionAt = 0;
    let videoElement: HTMLVideoElement | null = null;
    const scanStartedAt = performance.now();
    let cameraReadyMs = 0;

    async function startScanner() {
      setMessage("Starting camera...");

      if (!navigator.mediaDevices?.getUserMedia) {
        setMessage("This browser cannot open the camera here. Paste the QR link below, or scan it with the phone Camera app.");
        return;
      }

      const detector = window.BarcodeDetector
        ? new window.BarcodeDetector({ formats: ["qr_code"] })
        : null;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });

      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      videoElement = videoRef.current;
      if (!videoElement) return;
      videoElement.srcObject = stream;
      await videoElement.play();
      cameraReadyMs = performance.now() - scanStartedAt;
      setMessage(detector ? "Point your camera at an inventory QR label." : "Camera ready. Hold the QR label flat in the box.");

      const detect = async (frameTime: number) => {
        if (cancelled || !videoElement) return;

        if (!detecting && frameTime - lastDetectionAt >= 120 && videoElement.readyState >= 2) {
          detecting = true;
          lastDetectionAt = frameTime;
          try {
            const value = detector
              ? await readWithBarcodeDetector(detector, videoElement)
              : readWithCanvas(videoElement, canvasRef.current);
            if (value) {
              const result = onScan(value);
              setMessage(result.message);
              if (result.ok) {
                onPerformance({
                  operation: "qr_scan",
                  durationMs: performance.now() - scanStartedAt,
                  details: {
                    cameraReadyMs,
                    decoder: detector ? "native" : "jsqr",
                  },
                });
                setOpen(false);
                return;
              }
            }
          } catch {
            setMessage("I could not read that QR code yet. Try holding the label flat in brighter light.");
          } finally {
            detecting = false;
          }
        }

        animationFrame = window.requestAnimationFrame(detect);
      };

      animationFrame = window.requestAnimationFrame(detect);
    }

    startScanner().catch(() => {
      if (!cancelled) {
        setMessage("Camera access was blocked. Allow camera access, paste the QR link below, or use the phone Camera app.");
      }
    });

    return () => {
      cancelled = true;
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      stream?.getTracks().forEach((track) => track.stop());
      if (videoElement) videoElement.srcObject = null;
    };
  }, [onPerformance, onScan, open, setOpen]);

  function openManualCode() {
    const result = onScan(manualValue.trim());
    setMessage(result.message);
    if (result.ok) {
      setManualValue("");
      setOpen(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Scan QR label</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="overflow-hidden rounded-lg border border-[#dacdbb] bg-black">
            <video
              aria-label="QR scanner camera preview"
              className="aspect-[3/4] max-h-[62dvh] w-full object-cover sm:aspect-video"
              muted
              playsInline
              ref={videoRef}
            />
            <canvas className="hidden" ref={canvasRef} />
          </div>
          <p className="rounded-md border border-[#dacdbb] bg-[#fffaf1] px-3 py-2 text-sm text-[#5f533f]">
            {message}
          </p>
          <div className="space-y-2">
            <Label htmlFor="manual-qr-link">Paste QR link</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="manual-qr-link"
                inputMode="url"
                onChange={(event) => setManualValue(event.target.value)}
                placeholder="https://home-inventory-qr..."
                value={manualValue}
              />
              <Button
                className="bg-[#1f2520] text-white hover:bg-[#364132]"
                disabled={!manualValue.trim()}
                onClick={openManualCode}
                type="button"
              >
                Open
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EmptyLine({ text }: { text: string }) {
  return <p className="p-4 text-sm text-[#7a705f]">{text}</p>;
}

function LocationAvatar({
  location,
  size = "sm",
}: {
  location: Pick<Location, "name" | "locationNumber" | "photoUrl">;
  size?: "sm" | "md";
}) {
  const dimension = size === "md" ? "h-11 w-11" : "h-10 w-10";
  const numberClass = size === "md" ? "text-base" : "text-sm";

  return (
    <span
      className={`relative flex ${dimension} shrink-0 items-center justify-center overflow-hidden rounded-full bg-black ${numberClass} font-bold text-white`}
    >
      {location.photoUrl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            src={location.photoUrl}
          />
          <span className="absolute inset-0 bg-black/35" />
        </>
      ) : null}
      <span className="relative z-10">{location.locationNumber}</span>
    </span>
  );
}

function FormError({ message }: { message: string }) {
  if (!message) return null;

  return (
    <div className="rounded-md border border-[#d39872] bg-[#fff3ea] px-3 py-2 text-sm text-[#7d3c18]">
      {message}
    </div>
  );
}

function LocationDialog({
  error,
  isSaving,
  open,
  setOpen,
  onSubmit,
}: {
  error: string;
  isSaving: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="h-11 min-w-0 rounded-md bg-[#6c7d46] px-3 text-white hover:bg-[#59683a]">
          <MapPin className="h-4 w-4" />
          Add location
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a tote or location</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={onSubmit}>
          <FormError message={error} />
          <Field name="name" label="Name" placeholder="Christmas tote 1" />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField name="area" label="Area" options={areaOptions} />
            <SelectField
              name="kind"
              label="Type"
              options={["Tote", "Shelf", "Closet", "Cabinet", "Drawer", "Bin"]}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="location-notes">Notes</Label>
            <Textarea
              id="location-notes"
              name="notes"
              placeholder="Top shelf, clear lid, near camping gear..."
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="location-profile-photo">Location photo</Label>
            <p className="text-xs text-[#7a705f]">Photos are automatically compressed before saving.</p>
            <Input
              accept="image/*"
              capture="environment"
              id="location-profile-photo"
              name="profilePhoto"
              type="file"
            />
          </div>
          <Button
            className="w-full bg-[#1f2520] text-white hover:bg-[#364132]"
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save location"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditLocationDialog({
  error,
  isSaving,
  location,
  setOpen,
  onSubmit,
}: {
  error: string;
  isSaving: boolean;
  location: Location | null;
  setOpen: (open: boolean) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [photoRemoval, setPhotoRemoval] = useState<{
    locationId: string | null;
    remove: boolean;
  }>({ locationId: null, remove: false });
  const removePhoto = Boolean(
    location && photoRemoval.locationId === location.id && photoRemoval.remove,
  );

  return (
    <Dialog open={Boolean(location)} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] touch-pan-y overflow-y-auto overscroll-contain p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Edit location</DialogTitle>
        </DialogHeader>
        {location ? (
          <form className="space-y-4" onSubmit={onSubmit}>
            <FormError message={error} />
            <input name="id" type="hidden" value={location.id} />
            <input
              name="removePhoto"
              type="hidden"
              value={removePhoto ? "true" : "false"}
            />
            <div className="space-y-2">
              <Label htmlFor="edit-location-number">Location number</Label>
              <Input
                defaultValue={location.locationNumber}
                id="edit-location-number"
                inputMode="numeric"
                max={9999}
                min={1}
                name="locationNumber"
                required
                type="number"
              />
              <p className="text-xs text-[#7a705f]">
                If that number is in use, the two locations swap numbers. The QR code stays the same.
              </p>
            </div>
            <Field
              defaultValue={location.name}
              name="name"
              label="Name"
              placeholder="Christmas tote 1"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                defaultValue={location.area}
                name="area"
                label="Area"
                options={areaOptions}
              />
              <SelectField
                defaultValue={location.kind}
                name="kind"
                label="Type"
                options={["Tote", "Shelf", "Closet", "Cabinet", "Drawer", "Bin"]}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-location-notes">Notes</Label>
              <Textarea
                defaultValue={location.notes}
                id="edit-location-notes"
                name="notes"
                placeholder="Top shelf, clear lid, near camping gear..."
              />
            </div>
            {location.photoUrl ? (
              <div className="space-y-2 rounded-md border border-[#dacdbb] bg-[#fffaf1] p-2">
                <div className="overflow-hidden rounded-md bg-[#eee4d5]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt=""
                    className={`h-36 w-full object-cover ${removePhoto ? "opacity-35" : ""}`}
                    src={location.photoUrl}
                  />
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-[#7a705f]">
                    {removePhoto
                      ? "Location photo will be removed when you save."
                      : "Current location photo"}
                  </p>
                  <Button
                    aria-pressed={removePhoto}
                    className="border-[#e0c7b4] text-[#8a4a2b] hover:bg-[#fff1e8]"
                    onClick={() =>
                      setPhotoRemoval({
                        locationId: location.id,
                        remove: !removePhoto,
                      })
                    }
                    type="button"
                    variant="outline"
                  >
                    <Trash2 className="h-4 w-4" />
                    {removePhoto ? "Keep photo" : "Remove photo"}
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="edit-location-profile-photo">
                {location.photoUrl ? "Replace location photo" : "Location photo"}
              </Label>
              <p className="text-xs text-[#7a705f]">New photos are automatically compressed before saving.</p>
              <Input
                accept="image/*"
                capture="environment"
                disabled={removePhoto}
                id="edit-location-profile-photo"
                name="profilePhoto"
                type="file"
              />
              {removePhoto ? (
                <p className="text-xs text-[#7a705f]">
                  Turn off Remove photo if you want to replace it instead.
                </p>
              ) : null}
            </div>
            <Button
              className="w-full bg-[#1f2520] text-white hover:bg-[#364132]"
              disabled={isSaving}
            >
              {isSaving ? "Saving..." : "Save location changes"}
            </Button>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ItemDialog({
  error,
  isSaving,
  open,
  setOpen,
  locations,
  selectedLocation,
  onSubmit,
}: {
  error: string;
  isSaving: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  locations: Location[];
  selectedLocation?: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="h-11 min-w-0 rounded-md bg-[#1f2520] px-3 text-white hover:bg-[#364132]">
          <Camera className="h-4 w-4" />
          Add item
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add an item with a photo</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={onSubmit}>
          <FormError message={error} />
          {selectedLocation ? (
            <input name="locationId" type="hidden" value={selectedLocation} />
          ) : (
            <div className="space-y-2">
              <Label htmlFor="item-location">Tote or location</Label>
              <select
                className="h-11 w-full rounded-md border border-[#d8cab5] bg-white px-3 text-sm"
                id="item-location"
                name="locationId"
                required
              >
                <option value="">Choose one</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    #{location.locationNumber} · {location.area} / {location.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Field name="name" label="Item name" placeholder="Stroller fan" />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField name="category" label="Category" options={categoryOptions} />
            <Field name="quantity" label="Quantity" placeholder="1" type="number" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="photos">Photos</Label>
            <p className="text-xs text-[#7a705f]">Photos are automatically compressed before saving.</p>
            <Input
              accept="image/*"
              capture="environment"
              id="photos"
              multiple
              name="photos"
              type="file"
            />
          </div>
          <Field
            name="tags"
            label="Tags for search"
            placeholder="Seasonal, supplies, tools, camping"
            required={false}
          />
          <div className="space-y-2">
            <Label htmlFor="description">Notes for search</Label>
            <Textarea
              id="description"
              name="description"
              placeholder="Brand, size, season, who it belongs to, or why you saved it..."
            />
          </div>
          <Button
            className="w-full bg-[#1f2520] text-white hover:bg-[#364132]"
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save item"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function QuickItemDialog({
  count,
  error,
  isSaving,
  open,
  setOpen,
  locations,
  selectedLocation,
  onSubmit,
}: {
  count: number;
  error: string;
  isSaving: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  locations: Location[];
  selectedLocation?: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const location = locations.find((candidate) => candidate.id === selectedLocation);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="h-11 min-w-0 rounded-md bg-[#6c7d46] px-3 text-white hover:bg-[#566638]">
          <Camera className="h-4 w-4" />
          Quick add
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Quick add photos</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={onSubmit}>
          <FormError message={error} />
          {selectedLocation ? (
            <input name="locationId" type="hidden" value={selectedLocation} />
          ) : (
            <div className="space-y-2">
              <Label htmlFor="quick-item-location">Tote or location</Label>
              <select
                className="h-11 w-full rounded-md border border-[#d8cab5] bg-white px-3 text-sm"
                id="quick-item-location"
                name="locationId"
                required
              >
                <option value="">Choose one</option>
                {locations.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    #{candidate.locationNumber} · {candidate.area} / {candidate.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {location ? (
            <div className="rounded-md border border-[#cdd8ae] bg-[#f4f8eb] p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#6c7d46]">
                Saving to
              </p>
              <p className="mt-1 text-sm font-semibold">
                #{location.locationNumber} · {location.area} / {location.name}
              </p>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="quick-photos">Photo</Label>
            <Input
              accept="image/*"
              capture="environment"
              disabled={isSaving}
              id="quick-photos"
              name="photos"
              onChange={(event) => {
                if (event.currentTarget.files?.length) {
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              required
              type="file"
            />
            <p className="text-xs text-[#7a705f]">
              Each photo saves as a draft item. Tap it in the gallery later to add the name and notes.
            </p>
          </div>

          {count > 0 ? (
            <Badge className="bg-[#6c7d46] text-white">
              {count} photo item{count === 1 ? "" : "s"} saved
            </Badge>
          ) : null}

          <Button
            className="w-full bg-[#1f2520] text-white hover:bg-[#364132]"
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save photo"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditItemDialog({
  error,
  isDeleting,
  isSaving,
  item,
  locations,
  onDelete,
  setOpen,
  onSubmit,
}: {
  error: string;
  isDeleting: boolean;
  isSaving: boolean;
  item: Item | null;
  locations: Location[];
  onDelete: (item: Item) => void;
  setOpen: (open: boolean) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [photoRemoval, setPhotoRemoval] = useState<{
    itemId: string | null;
    remove: boolean;
  }>({ itemId: null, remove: false });
  const removePhoto = Boolean(
    item && photoRemoval.itemId === item.id && photoRemoval.remove,
  );

  return (
    <Dialog open={Boolean(item)} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] touch-pan-y overflow-y-auto overscroll-contain p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Edit item</DialogTitle>
        </DialogHeader>
        {item ? (
          <form className="space-y-3 sm:space-y-4" onSubmit={onSubmit}>
            <FormError message={error} />
            <input name="id" type="hidden" value={item.id} />
            <input
              name="removePhoto"
              type="hidden"
              value={removePhoto ? "true" : "false"}
            />
            <div className="space-y-2">
              <Label htmlFor="edit-item-location">Tote or location</Label>
              <select
                className="h-11 w-full rounded-md border border-[#d8cab5] bg-white px-3 text-sm"
                defaultValue={item.locationId}
                id="edit-item-location"
                name="locationId"
                required
              >
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    #{location.locationNumber} · {location.area} / {location.name}
                  </option>
                ))}
              </select>
            </div>
            <Field
              defaultValue={item.name}
              name="name"
              label="Item name"
              placeholder="Stroller fan"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                defaultValue={item.category}
                name="category"
                label="Category"
                options={categoryOptions}
              />
              <Field
                defaultValue={String(item.quantity)}
                name="quantity"
                label="Quantity"
                placeholder="1"
                type="number"
              />
            </div>
            <Field
              defaultValue={item.tags}
              name="tags"
              label="Tags for search"
              placeholder="Seasonal, supplies, tools, camping"
              required={false}
            />
            {(item.photoUrls?.length || (item.photoUrl ? 1 : 0)) > 0 ? (
              <div className="space-y-2 rounded-md border border-[#dacdbb] bg-[#fffaf1] p-2">
                <div className="grid grid-cols-2 gap-2">
                  {(item.photoUrls?.length ? item.photoUrls : item.photoUrl ? [item.photoUrl] : []).map(
                    (photoUrl) => (
                      <div
                        className="overflow-hidden rounded-md bg-[#eee4d5]"
                        key={photoUrl}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          alt=""
                          className={`h-20 w-full object-cover sm:h-28 ${removePhoto ? "opacity-35" : ""}`}
                          src={photoUrl}
                        />
                      </div>
                    ),
                  )}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-[#7a705f]">
                    {removePhoto
                      ? "Photos will be removed when you save."
                      : `${item.photoUrls?.length || 1} current photo${(item.photoUrls?.length || 1) === 1 ? "" : "s"}`}
                  </p>
                  <Button
                    aria-pressed={removePhoto}
                    className="border-[#e0c7b4] text-[#8a4a2b] hover:bg-[#fff1e8]"
                    onClick={() =>
                      setPhotoRemoval({
                        itemId: item.id,
                        remove: !removePhoto,
                      })
                    }
                    type="button"
                    variant="outline"
                  >
                    <Trash2 className="h-4 w-4" />
                    {removePhoto ? "Keep photos" : "Remove photos"}
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="edit-photos">Add more photos</Label>
              <p className="text-xs text-[#7a705f]">New photos are automatically compressed before saving.</p>
              <Input
                accept="image/*"
                capture="environment"
                disabled={removePhoto}
                id="edit-photos"
                multiple
                name="photos"
                type="file"
              />
              {removePhoto ? (
                <p className="text-xs text-[#7a705f]">
                  Turn off Remove photos if you want to add more instead.
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-description">Notes for search</Label>
              <Textarea
                defaultValue={item.description}
                id="edit-description"
                name="description"
                placeholder="Brand, size, season, who it belongs to, or why you saved it..."
              />
            </div>
            <Button
              className="w-full bg-[#1f2520] text-white hover:bg-[#364132]"
              disabled={isSaving || isDeleting}
            >
              {isSaving ? "Saving..." : "Save changes"}
            </Button>
            <Button
              className="w-full border-[#e0c7b4] text-[#8a4a2b] hover:bg-[#fff1e8]"
              disabled={isSaving || isDeleting}
              onClick={() => onDelete(item)}
              type="button"
              variant="outline"
            >
              <Trash2 className="h-4 w-4" />
              {isDeleting ? "Deleting..." : "Delete item"}
            </Button>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Field({
  name,
  label,
  placeholder,
  defaultValue,
  required = true,
  type = "text",
}: {
  name: string;
  label: string;
  placeholder: string;
  defaultValue?: string;
  required?: boolean;
  type?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input
        defaultValue={defaultValue}
        id={name}
        min={type === "number" ? 1 : undefined}
        name={name}
        placeholder={placeholder}
        required={required}
        type={type}
      />
    </div>
  );
}

function SelectField({
  name,
  label,
  options,
  defaultValue,
}: {
  name: string;
  label: string;
  options: string[];
  defaultValue?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <select
        className="h-11 w-full rounded-md border border-[#d8cab5] bg-white px-3 text-sm"
        defaultValue={defaultValue}
        id={name}
        name={name}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  );
}
