import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const locations = sqliteTable("locations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  area: text("area").notNull(),
  kind: text("kind").notNull().default("Tote"),
  code: text("code").notNull().unique(),
  locationNumber: integer("location_number"),
  notes: text("notes").notNull().default(""),
  photoKey: text("photo_key"),
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const items = sqliteTable("items", {
  id: text("id").primaryKey(),
  locationId: text("location_id")
    .notNull()
    .references(() => locations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category").notNull().default("Other"),
  quantity: integer("quantity").notNull().default(1),
  description: text("description").notNull().default(""),
  tags: text("tags").notNull().default(""),
  photoKey: text("photo_key"),
  photoKeys: text("photo_keys").notNull().default("[]"),
  photoContentType: text("photo_content_type"),
  checkedOutAt: text("checked_out_at"),
  checkedOutBy: text("checked_out_by").notNull().default(""),
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
