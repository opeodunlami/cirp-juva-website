# Vercel deployment

1. Import this folder or its Git repository into Vercel. No build command or output-directory override is required.
2. In the Vercel project, open **Storage**, create a **Private Blob** store, and connect it to the project. Vercel adds `BLOB_READ_WRITE_TOKEN` automatically.
3. Deploy. The page is served from `index.html`; waitlist submissions are validated by `/api/waitlist` and stored as private JSON blobs keyed by a one-way email hash.

Optional: set `WAITLIST_NOTIFICATION_WEBHOOK` to a trusted server-side CRM or notification endpoint. It is called only after durable storage succeeds.

The browser queues a submission temporarily when the endpoint is unavailable and retries when connectivity returns. The product video, fonts, deterministic JUVA demo, and page motion are all same-origin and require no third-party runtime scripts.
