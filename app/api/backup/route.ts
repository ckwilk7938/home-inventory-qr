import { env } from "cloudflare:workers";

type LocationRow = {
  id: string;
  name: string;
  area: string;
  kind: string;
  code: string;
  location_number: number | null;
  notes: string;
  photo_key: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

type ItemRow = {
  id: string;
  location_id: string;
  name: string;
  category: string;
  quantity: number;
  description: string;
  tags: string;
  photo_key: string | null;
  photo_keys: string;
  photo_content_type: string | null;
  checked_out_at: string | null;
  checked_out_by: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  location_name: string;
  area: string;
  code: string;
  location_number: number | null;
};

type ZipFile = {
  name: string;
  bytes: Uint8Array;
};

const encoder = new TextEncoder();

function requireDb() {
  if (!env.DB) throw new Error("Database is not configured yet.");
  return env.DB;
}

function requireBucket() {
  if (!env.BUCKET) throw new Error("Photo storage is not configured yet.");
  return env.BUCKET;
}

function textFile(value: string) {
  return encoder.encode(value);
}

function csvCell(value: unknown) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csv(headers: string[], rows: unknown[][]) {
  return [
    headers.join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ].join("\n");
}

function extensionFrom(contentType: string | null, key: string) {
  const keyExtension = key.match(/\.[a-z0-9]{2,5}$/i)?.[0];
  if (keyExtension) return keyExtension.toLowerCase();
  if (contentType === "image/png") return ".png";
  if (contentType === "image/webp") return ".webp";
  if (contentType === "image/gif") return ".gif";
  return ".jpg";
}

function cleanFilePart(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 48) || "item"
  );
}

function parsePhotoKeys(value: string | null | undefined) {
  if (!value) return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((key): key is string => typeof key === "string" && key.length > 0)
      : [];
  } catch {
    return [];
  }
}

function photoKeysFor(item: { photo_key: string | null; photo_keys?: string | null }) {
  return [...new Set([item.photo_key, ...parsePhotoKeys(item.photo_keys)].filter(Boolean))] as string[];
}

function locationPhotoKeyFor(location: { photo_key: string | null }) {
  return location.photo_key ? [location.photo_key] : [];
}

let crcTable: Uint32Array | null = null;

function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let crc = index;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    crcTable[index] = crc >>> 0;
  }
  return crcTable;
}

function crc32(bytes: Uint8Array) {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}

function writeUint32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

function concat(parts: Uint8Array[]) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function dosTimestamp(date = new Date()) {
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = Math.max(1, date.getDate());
  const month = date.getMonth() + 1;
  const year = Math.max(1980, date.getFullYear()) - 1980;
  return { date: (year << 9) | (month << 5) | day, time };
}

function zip(files: ZipFile[]) {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  const { date, time } = dosTimestamp();
  let offset = 0;

  for (const file of files) {
    const nameBytes = textFile(file.name);
    const crc = crc32(file.bytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    writeUint32(localView, 0, 0x04034b50);
    writeUint16(localView, 4, 20);
    writeUint16(localView, 6, 0);
    writeUint16(localView, 8, 0);
    writeUint16(localView, 10, time);
    writeUint16(localView, 12, date);
    writeUint32(localView, 14, crc);
    writeUint32(localView, 18, file.bytes.length);
    writeUint32(localView, 22, file.bytes.length);
    writeUint16(localView, 26, nameBytes.length);
    writeUint16(localView, 28, 0);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, file.bytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    writeUint32(centralView, 0, 0x02014b50);
    writeUint16(centralView, 4, 20);
    writeUint16(centralView, 6, 20);
    writeUint16(centralView, 8, 0);
    writeUint16(centralView, 10, 0);
    writeUint16(centralView, 12, time);
    writeUint16(centralView, 14, date);
    writeUint32(centralView, 16, crc);
    writeUint32(centralView, 20, file.bytes.length);
    writeUint32(centralView, 24, file.bytes.length);
    writeUint16(centralView, 28, nameBytes.length);
    writeUint16(centralView, 30, 0);
    writeUint16(centralView, 32, 0);
    writeUint16(centralView, 34, 0);
    writeUint16(centralView, 36, 0);
    writeUint32(centralView, 38, 0);
    writeUint32(centralView, 42, offset);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + file.bytes.length;
  }

  const centralDirectory = concat(centralParts);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  writeUint32(endView, 0, 0x06054b50);
  writeUint16(endView, 4, 0);
  writeUint16(endView, 6, 0);
  writeUint16(endView, 8, files.length);
  writeUint16(endView, 10, files.length);
  writeUint32(endView, 12, centralDirectory.length);
  writeUint32(endView, 16, offset);
  writeUint16(endView, 20, 0);

  return concat([...localParts, centralDirectory, end]);
}

export async function GET() {
  try {
    const db = requireDb();
    const bucket = requireBucket();

    const [locationsResult, itemsResult] = await Promise.all([
      db
        .prepare(
          `SELECT *
           FROM locations
           ORDER BY area COLLATE NOCASE, name COLLATE NOCASE`,
        )
        .all<LocationRow>(),
      db
        .prepare(
          `SELECT i.*, l.name AS location_name, l.area, l.code, l.location_number
           FROM items i
           JOIN locations l ON l.id = i.location_id
           ORDER BY i.updated_at DESC, i.name COLLATE NOCASE`,
        )
        .all<ItemRow>(),
    ]);

    const locations = locationsResult.results ?? [];
    const items = itemsResult.results ?? [];
    const photoFiles = new Map<string, string>();
    const files: ZipFile[] = [];

    for (const location of locations) {
      for (const photoKey of locationPhotoKeyFor(location)) {
        if (photoFiles.has(photoKey)) continue;
        const object = await bucket.get(photoKey);
        if (!object) continue;

        const extension = extensionFrom(null, photoKey);
        const filename = `location-photos/${cleanFilePart(location.area)}-${cleanFilePart(location.name)}-${location.id.slice(0, 8)}${extension}`;
        photoFiles.set(photoKey, filename);
        files.push({ name: filename, bytes: new Uint8Array(await object.arrayBuffer()) });
      }
    }

    for (const item of items) {
      let photoIndex = 0;
      for (const photoKey of photoKeysFor(item)) {
        if (photoFiles.has(photoKey)) continue;
        photoIndex += 1;
        const object = await bucket.get(photoKey);
        if (!object) continue;

        const extension = extensionFrom(item.photo_content_type, photoKey);
        const suffix = photoIndex === 1 ? "" : `-${photoIndex}`;
        const filename = `photos/${cleanFilePart(item.location_name)}-${cleanFilePart(item.name)}-${item.id.slice(0, 8)}${suffix}${extension}`;
        photoFiles.set(photoKey, filename);
        files.push({ name: filename, bytes: new Uint8Array(await object.arrayBuffer()) });
      }
    }

    const exportedAt = new Date().toISOString();
    const manifest = {
      exportedAt,
      locationCount: locations.length,
      itemCount: items.length,
      photoCount: photoFiles.size,
      locations: locations.map((location) => ({
        ...location,
        backup_photo_files: locationPhotoKeyFor(location).map((key) => photoFiles.get(key)).filter(Boolean),
      })),
      items: items.map((item) => ({
        ...item,
        backup_photo_files: photoKeysFor(item).map((key) => photoFiles.get(key)).filter(Boolean),
      })),
    };

    files.unshift(
      {
        name: "README.txt",
        bytes: textFile(
          [
            "Home Inventory QR backup",
            `Exported: ${exportedAt}`,
            "",
            "inventory.json has the complete searchable data.",
            "locations.csv and items.csv are spreadsheet-friendly copies.",
            "location-photos/ contains location profile photos that were found in storage.",
            "photos/ contains item photos that were found in storage.",
          ].join("\n"),
        ),
      },
      {
        name: "inventory.json",
        bytes: textFile(JSON.stringify(manifest, null, 2)),
      },
      {
        name: "locations.csv",
        bytes: textFile(
          csv(
            [
              "id",
              "location_number",
              "name",
              "area",
              "kind",
              "code",
              "notes",
              "photo_files",
              "created_by",
              "created_at",
              "updated_at",
            ],
            locations.map((location) => [
              location.id,
              location.location_number,
              location.name,
              location.area,
              location.kind,
              location.code,
              location.notes,
              locationPhotoKeyFor(location).map((key) => photoFiles.get(key)).filter(Boolean).join("; "),
              location.created_by,
              location.created_at,
              location.updated_at,
            ]),
          ),
        ),
      },
      {
        name: "items.csv",
        bytes: textFile(
          csv(
            [
              "id",
              "name",
              "category",
              "quantity",
              "description",
              "tags",
              "location_name",
              "area",
              "location_code",
              "location_number",
              "photo_files",
              "checked_out_at",
              "checked_out_by",
              "created_by",
              "created_at",
              "updated_at",
            ],
            items.map((item) => [
              item.id,
              item.name,
              item.category,
              item.quantity,
              item.description,
              item.tags,
              item.location_name,
              item.area,
              item.code,
              item.location_number,
              photoKeysFor(item).map((key) => photoFiles.get(key)).filter(Boolean).join("; "),
              item.checked_out_at,
              item.checked_out_by,
              item.created_by,
              item.created_at,
              item.updated_at,
            ]),
          ),
        ),
      },
    );

    const body = zip(files);
    const filename = `home-inventory-backup-${exportedAt.slice(0, 10)}.zip`;

    return new Response(body, {
      headers: {
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="${filename}"`,
        "content-type": "application/zip",
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not create backup." },
      { status: 500 },
    );
  }
}
