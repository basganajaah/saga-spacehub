# Saga Spacehub — Personal Digital Hub

Single-screen bento-grid personal hub. Next.js (App Router) + TypeScript + CSS Modules.
All dependencies are free and open source (MIT): `next`, `react`, `motion`, `typewriter-effect`, `lucide-react`. Font: Inter via `next/font` (SIL OFL).

## Run

```bash
npm install
npm run dev
npm run build && npm start
```

## Visitor counter

The footer shows **Total Views**, counted once per anonymous browser in each
30-minute window. Repeated refreshes and page navigation within that window do
not add views. The API also tracks **Unique Visitors Today** using the
`Asia/Jakarta` calendar day. These visitor keys and daily aggregates expire
after 48 hours; the lifetime total does not expire. The daily value is
available to assistive technology and on hover.

The counter uses Upstash Redis over its serverless REST API. Its atomic Lua
script deduplicates simultaneous requests. Visitor IDs are random UUIDs in
HttpOnly, first-party cookies; only their SHA-256 hashes are used in Redis.
Cookies last one year and are created by the counter API. Automated requests
with common bot user-agent markers are ignored. Duplicate in-flight client
requests are shared, while the Redis script remains the source of truth for
deduplication. The client fetches the count after rendering, so a counter
outage does not block the page.

Owner activation accepts five failed token attempts per client address in a
15-minute window. The address is HMACed before it is used as a short-lived
Redis key; no raw address is stored. On deployment, ensure the trusted proxy
supplies the rightmost `X-Forwarded-For` address. Owner credentials are sent
only in the authorization header and are never logged or placed in URLs.

Other options considered:

- Local SQLite needs persistent shared storage, which typical serverless
  deployments do not provide.
- A hosted PostgreSQL service works, but requires a schema and database
  functions for atomic deduplication.
- Upstash requires an account and has a free tier (one database, up to 250 MB,
  10 GB monthly bandwidth, and 500,000 commands at the time of writing). It is
  managed rather than open source; its Redis-compatible REST API avoids another
  app dependency and fits serverless hosting. Usage above free limits can cost
  money, so set provider usage alerts.

### Configuration

Create a free Upstash Redis database and copy its REST URL and token into
`.env.local` for development and your hosting provider's environment settings
for production:

```dotenv
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
VISITOR_COUNTER_OWNER_TOKEN=
```

Generate a strong owner token, for example with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
Set all three values in both development and production. If configuration is
missing or Redis is unavailable, the page still renders and the footer shows an
unavailable marker.

To exclude the owner browser, open the deployed site, then run this in that
site's browser developer console, substituting the server-only owner token:

```js
fetch("/api/visitor-counter/owner", {
  method: "POST",
  headers: { Authorization: "Bearer <VISITOR_COUNTER_OWNER_TOKEN>" },
});
```

The endpoint stores a signed, HttpOnly owner cookie; the secret itself is never
sent to application client code or stored in the cookie. Repeat this setup on
each browser/device used by the owner. Removing the owner cookie opts that
browser back into counting.

No schema or migration is needed. The feature uses the same REST API in local
development and production; set the environment values in Vercel Project
Settings → Environment Variables (or the equivalent on your host), then
redeploy. Requests are made only after the page has rendered.
