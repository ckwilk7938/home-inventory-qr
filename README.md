# Home Inventory QR

A mobile-first inventory app designed to answer one simple question: where did I put that thing? Organize storage locations, attach QR labels to totes or shelves, photograph items, and search across the whole inventory.

## Features

- QR labels for containers and individual items, with camera scanning
- Photo gallery and list views; searchable items, categories, tags, and locations
- Quick photo capture and draft item entry; fill in descriptions later
- Editable location numbering, check-out and put-back workflows
- Printable labels and inventory backup/export

## Privacy and hosting

This repository contains a generic, empty template. It does not contain the original household's inventory, photos, names, live location codes, deployment ID, or history. All database migrations are schema-only.

The existing implementation was designed for a **private ChatGPT Sites deployment**, which supplies the access-control layer and authenticated identity headers. This template is not safe to expose directly to the public Internet with real records: the inventory and photo APIs must be behind a trusted authentication and authorization gateway. For a standalone deployment, configure authentication for all pages and API routes (including exports and media) and ensure trusted identity headers cannot be spoofed by clients.

Use a new database and object-storage bucket for each deployment. Never upload your real database, backups, photos, access tokens, or production configuration to public Git repositories.

## Development

Built with React, TypeScript, Tailwind CSS, Next.js/Vinext, Cloudflare Worker runtime, D1-compatible SQLite and object storage (R2). Requirements: Node.js 22.13 or later, npm, and the Linux build scripts' prerequisites (`flock`, GNU `timeout`, and `curl`).

```sh
npm ci
npm run dev
```

`npm run build` builds the deployment artifact; `npm test` runs the project's tests. The hosting manifest has an intentionally empty project ID; attach your own project and provision fresh database and bucket bindings before deploying. Local development is for testing only and should not be externally exposed.

## License

MIT. See [LICENSE](LICENSE). Third-party licenses and notices remain applicable.
