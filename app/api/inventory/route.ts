import { env } from "cloudflare:workers";
import { headers } from "next/headers";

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
  item_count: number;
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

type LocationIdRow = {
  id: string;
};

type LocationNumberRow = {
  id: string;
  location_number?: number | null;
};

type ExistingPhotoRow = {
  photo_key: string | null;
  photo_keys: string;
  photo_content_type: string | null;
};

type ExistingLocationPhotoRow = {
  photo_key: string | null;
  location_number: number | null;
};

class BadRequestError extends Error {}

const maxStoredPhotoBytes = 220_000;

function json(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

function requireDb() {
  if (!env.DB) throw new Error("Database is not configured yet.");
  return env.DB;
}

function requireBucket() {
  if (!env.BUCKET) throw new Error("Photo storage is not configured yet.");
  return env.BUCKET;
}

async function currentUser() {
  const requestHeaders = await headers();
  const encodedName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedName)
      : null;

  return (
    fullName ||
    requestHeaders.get("oai-authenticated-user-email") ||
    "Shared household"
  );
}

function clean(value: FormDataEntryValue | null, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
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

function photoKeysFor(row: { photo_key: string | null; photo_keys?: string | null }) {
  return [...new Set([row.photo_key, ...parsePhotoKeys(row.photo_keys)].filter(Boolean))] as string[];
}

async function storePhotos(itemId: string, photos: FormDataEntryValue[]) {
  const files = photos.filter(
    (photo): photo is File => photo instanceof File && photo.size > 0,
  );
  if (files.length === 0) return [];

  for (const photo of files.slice(0, 8)) {
    if (photo.size > maxStoredPhotoBytes) {
      throw new BadRequestError("This photo is too large to store. Try a smaller photo or take it a little farther away.");
    }
  }

  const bucket = requireBucket();
  const timestamp = Date.now();

  return await Promise.all(files.slice(0, 8).map(async (photo, photoIndex) => {
    const index = photoIndex + 1;
    const cleanName =
      photo.name.replace(/[^a-zA-Z0-9. -]/g, "").slice(0, 70) || `photo-${index}.jpg`;
    const key = `${itemId}-${timestamp}-${index}-${cleanName}`;
    await bucket.put(key, await photo.arrayBuffer(), {
      httpMetadata: { contentType: photo.type || "image/jpeg" },
    });
    return key;
  }));
}

function makeCode(name: string) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 24);
  return `${base || "location"}-${Math.random().toString(36).slice(2, 7)}`;
}

async function ensureLocationNumbers(db: ReturnType<typeof requireDb>) {
  const missing = await db
    .prepare(
      `SELECT id
       FROM locations
       WHERE location_number IS NULL OR location_number < 1
       ORDER BY created_at, id`,
    )
    .all<LocationNumberRow>();

  if (!missing.results?.length) return;

  const highest = await db
    .prepare("SELECT COALESCE(MAX(location_number), 0) AS location_number FROM locations")
    .first<LocationNumberRow>();
  const start = Number(highest?.location_number ?? 0);

  await db.batch(
    missing.results.map((location, index) =>
      db
        .prepare(
          `UPDATE locations
           SET location_number = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND (location_number IS NULL OR location_number < 1)`,
        )
        .bind(start + index + 1, location.id),
    ),
  );
}

function normalizeLocation(row: LocationRow) {
  return {
    id: row.id,
    name: row.name,
    area: row.area,
    kind: row.kind,
    code: row.code,
    locationNumber: row.location_number ?? 0,
    notes: row.notes,
    photoUrl: row.photo_key
      ? `/api/photos/${encodeURIComponent(row.photo_key)}`
      : null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    itemCount: row.item_count,
  };
}

function normalizeItem(row: ItemRow) {
  const photoKeys = photoKeysFor(row);
  return {
    id: row.id,
    locationId: row.location_id,
    name: row.name,
    category: row.category,
    quantity: row.quantity,
    description: row.description,
    tags: row.tags || "",
    photoUrls: photoKeys.map((key) => `/api/photos/${encodeURIComponent(key)}`),
    photoUrl: photoKeys[0]
      ? `/api/photos/${encodeURIComponent(photoKeys[0])}`
      : null,
    checkedOutAt: row.checked_out_at,
    checkedOutBy: row.checked_out_by || "",
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    locationName: row.location_name,
    area: row.area,
    code: row.code,
    locationNumber: row.location_number ?? 0,
  };
}

export async function GET(request: Request) {
  try {
    const db = requireDb();
    await ensureLocationNumbers(db);
    const url = new URL(request.url);
    const query = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
    const locationId = url.searchParams.get("locationId")?.trim() ?? "";

    const locationsResult = await db
      .prepare(
        `SELECT l.*, COUNT(i.id) AS item_count
         FROM locations l
         LEFT JOIN items i ON i.location_id = l.id
         GROUP BY l.id
         ORDER BY l.location_number, l.area COLLATE NOCASE, l.name COLLATE NOCASE`,
      )
      .all<LocationRow>();

    let itemStatement = `SELECT i.*, l.name AS location_name, l.area, l.code, l.location_number
      FROM items i
      JOIN locations l ON l.id = i.location_id`;
    const binds: string[] = [];
    const clauses: string[] = [];

    if (query) {
      clauses.push(
        `(LOWER(i.name) LIKE ? OR LOWER(i.category) LIKE ? OR LOWER(i.description) LIKE ? OR LOWER(i.tags) LIKE ? OR LOWER(l.name) LIKE ? OR LOWER(l.area) LIKE ? OR CAST(l.location_number AS TEXT) LIKE ?)`,
      );
      const pattern = `%${query}%`;
      binds.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }

    if (locationId) {
      clauses.push("i.location_id = ?");
      binds.push(locationId);
    }

    if (clauses.length) itemStatement += ` WHERE ${clauses.join(" AND ")}`;
    itemStatement += " ORDER BY i.updated_at DESC, i.name COLLATE NOCASE";

    const itemsResult = await db.prepare(itemStatement).bind(...binds).all<ItemRow>();

    return json({
      locations: (locationsResult.results ?? []).map(normalizeLocation),
      items: (itemsResult.results ?? []).map(normalizeItem),
    });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Inventory unavailable" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const db = requireDb();
    const user = await currentUser();
    await ensureLocationNumbers(db);
    const form = await request.formData();
    const type = clean(form.get("type"));

    if (type === "location") {
      const name = clean(form.get("name"));
      const area = clean(form.get("area"), "Whole house");
      const kind = clean(form.get("kind"), "Tote");
      const notes = clean(form.get("notes"));

      if (!name) return json({ error: "Location name is required." }, { status: 400 });

      const existing = await db
        .prepare(
          `SELECT id FROM locations
           WHERE LOWER(name) = LOWER(?)
             AND LOWER(area) = LOWER(?)
             AND LOWER(kind) = LOWER(?)
           LIMIT 1`,
        )
        .bind(name, area, kind)
        .first<LocationIdRow>();

      if (existing?.id) return json({ id: existing.id, duplicate: true });

      const id = crypto.randomUUID();
      const code = makeCode(name || area);
      const photoKeys = await storePhotos(id, [form.get("profilePhoto") ?? ""]);
      const highest = await db
        .prepare("SELECT COALESCE(MAX(location_number), 0) AS location_number FROM locations")
        .first<LocationNumberRow>();
      const locationNumber = Number(highest?.location_number ?? 0) + 1;

      await db
        .prepare(
          `INSERT INTO locations
           (id, name, area, kind, code, location_number, notes, photo_key, created_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        )
        .bind(id, name, area, kind, code, locationNumber, notes, photoKeys[0] ?? null, user)
        .run();

      return json({ id }, { status: 201 });
    }

    if (type === "item") {
      const itemStartedAt = Date.now();
      const id = crypto.randomUUID();
      const locationId = clean(form.get("locationId"));
      const name = clean(form.get("name"));
      const category = clean(form.get("category"), "Other");
      const description = clean(form.get("description"));
      const tags = clean(form.get("tags"));
      const quantity = Number.parseInt(clean(form.get("quantity"), "1"), 10) || 1;

      if (!locationId) return json({ error: "Choose a tote or location." }, { status: 400 });
      if (!name) return json({ error: "Item name is required." }, { status: 400 });

      const photoStartedAt = Date.now();
      const photoKeys = await storePhotos(id, [
        ...form.getAll("photos"),
        form.get("photo") ?? "",
      ]);
      const photoUploadMs = Date.now() - photoStartedAt;

      const databaseStartedAt = Date.now();
      await db
        .prepare(
          `INSERT INTO items
           (id, location_id, name, category, quantity, description, tags, photo_key, photo_keys, photo_content_type, created_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        )
        .bind(
          id,
          locationId,
          name,
          category,
          quantity,
          description,
          tags,
          photoKeys[0] ?? null,
          JSON.stringify(photoKeys),
          photoKeys.length > 0 ? "image/jpeg" : null,
          user,
        )
        .run();

      const savedItem = await db
        .prepare(
          `SELECT i.*, l.name AS location_name, l.area, l.code, l.location_number
           FROM items i
           JOIN locations l ON l.id = i.location_id
           WHERE i.id = ?
           LIMIT 1`,
        )
        .bind(id)
        .first<ItemRow>();
      const databaseMs = Date.now() - databaseStartedAt;

      return json(
        {
          id,
          item: savedItem ? normalizeItem(savedItem) : null,
          serverTiming: {
            databaseMs,
            photoUploadMs,
            totalMs: Date.now() - itemStartedAt,
          },
        },
        { status: 201 },
      );
    }

    return json({ error: "Unknown inventory action." }, { status: 400 });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Could not save inventory." },
      { status: error instanceof BadRequestError ? 400 : 500 },
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const db = requireDb();
    await ensureLocationNumbers(db);
    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const type = clean(form.get("type"));

      if (type === "location") {
        const id = clean(form.get("id"));
        const name = clean(form.get("name"));
        const area = clean(form.get("area"), "Whole house");
        const kind = clean(form.get("kind"), "Tote");
        const notes = clean(form.get("notes"));
        const locationNumber = Number.parseInt(clean(form.get("locationNumber")), 10);
        const removePhoto = clean(form.get("removePhoto")) === "true";

        if (!id || !name) {
          return json({ error: "Location and name are required." }, { status: 400 });
        }
        if (!Number.isInteger(locationNumber) || locationNumber < 1 || locationNumber > 9999) {
          return json(
            { error: "Location number must be between 1 and 9999." },
            { status: 400 },
          );
        }

        const duplicate = await db
          .prepare(
            `SELECT id FROM locations
             WHERE id <> ?
               AND LOWER(name) = LOWER(?)
               AND LOWER(area) = LOWER(?)
               AND LOWER(kind) = LOWER(?)
             LIMIT 1`,
          )
          .bind(id, name, area, kind)
          .first<LocationIdRow>();

        if (duplicate?.id) {
          return json(
            { error: "A location with that name, area, and type already exists." },
            { status: 409 },
          );
        }

        const existing = await db
          .prepare("SELECT photo_key, location_number FROM locations WHERE id = ? LIMIT 1")
          .bind(id)
          .first<ExistingLocationPhotoRow>();

        if (!existing) return json({ error: "Location was not found." }, { status: 404 });

        const newPhotoKeys = await storePhotos(id, [form.get("profilePhoto") ?? ""]);
        const oldPhotoKey = existing.photo_key;
        const nextPhotoKey = removePhoto ? null : (newPhotoKeys[0] ?? oldPhotoKey);
        const previousLocationNumber = Number(existing.location_number);
        const occupyingLocation =
          locationNumber !== previousLocationNumber
            ? await db
                .prepare(
                  `SELECT id FROM locations
                   WHERE id <> ? AND location_number = ?
                   LIMIT 1`,
                )
                .bind(id, locationNumber)
                .first<LocationIdRow>()
            : null;

        const updates = [];
        if (occupyingLocation?.id) {
          updates.push(
            db
              .prepare(
                `UPDATE locations
                 SET location_number = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
              )
              .bind(previousLocationNumber, occupyingLocation.id),
          );
        }
        updates.push(
          db
            .prepare(
            `UPDATE locations
             SET name = ?,
                 area = ?,
                 kind = ?,
                 location_number = ?,
                 notes = ?,
                 photo_key = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            )
            .bind(name, area, kind, locationNumber, notes, nextPhotoKey, id),
        );
        await db.batch(updates);

        if ((removePhoto || newPhotoKeys.length > 0) && oldPhotoKey) {
          await requireBucket().delete(oldPhotoKey);
        }

        return json({ id, locationNumber, swapped: Boolean(occupyingLocation?.id) });
      }

      if (type !== "item") {
        return json({ error: "Unknown update action." }, { status: 400 });
      }

      const id = clean(form.get("id"));
      const locationId = clean(form.get("locationId"));
      const name = clean(form.get("name"));
      const category = clean(form.get("category"), "Other");
      const description = clean(form.get("description"));
      const tags = clean(form.get("tags"));
      const quantity = Number.parseInt(clean(form.get("quantity"), "1"), 10) || 1;
      const removePhoto = clean(form.get("removePhoto")) === "true";

      if (!id) return json({ error: "Item is required." }, { status: 400 });
      if (!locationId) return json({ error: "Choose a tote or location." }, { status: 400 });
      if (!name) return json({ error: "Item name is required." }, { status: 400 });

      const existing = await db
        .prepare("SELECT photo_key, photo_keys, photo_content_type FROM items WHERE id = ? LIMIT 1")
        .bind(id)
        .first<ExistingPhotoRow>();

      if (!existing) return json({ error: "Item was not found." }, { status: 404 });

      let photoKeys = photoKeysFor(existing);
      const newPhotoKeys = await storePhotos(id, [
        ...form.getAll("photos"),
        form.get("photo") ?? "",
      ]);

      if (removePhoto && photoKeys.length > 0) {
        const bucket = requireBucket();
        await Promise.all(photoKeys.map((key) => bucket.delete(key)));
        photoKeys = [];
      }
      photoKeys = [...new Set([...photoKeys, ...newPhotoKeys])].slice(0, 12);

      await db
        .prepare(
          `UPDATE items
           SET location_id = ?,
               name = ?,
               category = ?,
               quantity = ?,
               description = ?,
               tags = ?,
               photo_key = ?,
               photo_keys = ?,
               photo_content_type = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
        )
        .bind(
          locationId,
          name,
          category,
          quantity,
          description,
          tags,
          photoKeys[0] ?? null,
          JSON.stringify(photoKeys),
          photoKeys.length > 0 ? "image/jpeg" : null,
          id,
        )
        .run();

      return json({ id });
    }

    const body = (await request.json()) as {
      action?: unknown;
      id?: unknown;
      name?: unknown;
      area?: unknown;
      kind?: unknown;
      notes?: unknown;
    };
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const action = typeof body.action === "string" ? body.action.trim() : "";

    if (action === "checkout" || action === "return") {
      if (!id) return json({ error: "Item is required." }, { status: 400 });

      if (action === "checkout") {
        const user = await currentUser();
        await db
          .prepare(
            `UPDATE items
             SET checked_out_at = CURRENT_TIMESTAMP,
                 checked_out_by = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          )
          .bind(user, id)
          .run();
      } else {
        await db
          .prepare(
            `UPDATE items
             SET checked_out_at = NULL,
                 checked_out_by = '',
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          )
          .bind(id)
          .run();
      }

      return json({ id });
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const area =
      typeof body.area === "string" && body.area.trim()
        ? body.area.trim()
        : "Whole house";
    const kind =
      typeof body.kind === "string" && body.kind.trim()
        ? body.kind.trim()
        : "Tote";
    const notes = typeof body.notes === "string" ? body.notes.trim() : "";

    if (!id || !name) {
      return json({ error: "Location and name are required." }, { status: 400 });
    }

    const existing = await db
      .prepare(
        `SELECT id FROM locations
         WHERE id <> ?
           AND LOWER(name) = LOWER(?)
           AND LOWER(area) = LOWER(?)
           AND LOWER(kind) = LOWER(?)
         LIMIT 1`,
      )
      .bind(id, name, area, kind)
      .first<LocationIdRow>();

    if (existing?.id) {
      return json(
        { error: "A location with that name, area, and type already exists." },
        { status: 409 },
      );
    }

    await db
      .prepare(
        `UPDATE locations
         SET name = ?,
             area = ?,
             kind = ?,
             notes = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(name, area, kind, notes, id)
      .run();

    return json({ id });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Could not update location." },
      { status: error instanceof BadRequestError ? 400 : 500 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const db = requireDb();
    const body = (await request.json()) as { itemIds?: unknown; locationIds?: unknown };
    const itemIds = Array.isArray(body.itemIds)
      ? [...new Set(body.itemIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))]
      : [];
    const locationIds = Array.isArray(body.locationIds)
      ? [...new Set(body.locationIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))]
      : [];

    if (itemIds.length > 0) {
      if (itemIds.length > 50) {
        return json({ error: "Choose 50 or fewer items to delete." }, { status: 400 });
      }

      const photoKeys = new Set<string>();
      for (const id of itemIds) {
        const item = await db
          .prepare("SELECT photo_key, photo_keys FROM items WHERE id = ?")
          .bind(id)
          .first<{ photo_key: string | null; photo_keys: string }>();
        if (item) {
          for (const key of photoKeysFor(item)) photoKeys.add(key);
        }
      }

      if (photoKeys.size > 0) {
        const bucket = requireBucket();
        await Promise.all([...photoKeys].map((key) => bucket.delete(key)));
      }

      await db.batch(
        itemIds.map((id) => db.prepare("DELETE FROM items WHERE id = ?").bind(id)),
      );

      return json({ deleted: itemIds.length });
    }

    if (locationIds.length === 0 || locationIds.length > 50) {
      return json({ error: "Choose between 1 and 50 locations to delete." }, { status: 400 });
    }

    const photoKeys = new Set<string>();
    for (const id of locationIds) {
      const location = await db
        .prepare("SELECT photo_key FROM locations WHERE id = ?")
        .bind(id)
        .first<{ photo_key: string | null }>();
      if (location?.photo_key) photoKeys.add(location.photo_key);

      const photos = await db
        .prepare("SELECT photo_key, photo_keys FROM items WHERE location_id = ?")
        .bind(id)
        .all<{ photo_key: string | null; photo_keys: string }>();
      for (const photo of photos.results ?? []) {
        for (const key of photoKeysFor(photo)) photoKeys.add(key);
      }
    }

    if (photoKeys.size > 0) {
      const bucket = requireBucket();
      await Promise.all([...photoKeys].map((key) => bucket.delete(key)));
    }

    await db.batch([
      ...locationIds.map((id) =>
        db.prepare("DELETE FROM items WHERE location_id = ?").bind(id),
      ),
      ...locationIds.map((id) =>
        db.prepare("DELETE FROM locations WHERE id = ?").bind(id),
      ),
    ]);

    return json({ deleted: locationIds.length });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Could not delete locations." },
      { status: 500 },
    );
  }
}
