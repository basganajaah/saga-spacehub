import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const VISITOR_COOKIE = "sh_visitor";
export const OWNER_COOKIE = "sh_owner";

const VIEW_WINDOW_SECONDS = 30 * 60;
const DAILY_VISITOR_TTL_SECONDS = 2 * 24 * 60 * 60;
const OWNER_AUTH_FAILURE_LIMIT = 5;
const OWNER_AUTH_FAILURE_WINDOW_SECONDS = 15 * 60;
const jakartaDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Jakarta",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const incrementScript = `
if ARGV[3] == '1' then
  local counted = redis.call('SET', KEYS[1], '1', 'NX', 'EX', ARGV[1])
  if counted then redis.call('INCR', KEYS[2]) end
  local unique = redis.call('SET', KEYS[3], '1', 'NX', 'EX', ARGV[2])
  if unique then redis.call('INCR', KEYS[4]) end
end
local total = redis.call('GET', KEYS[2]) or '0'
local uniqueCount = redis.call('GET', KEYS[4]) or '0'
return {total, uniqueCount}
`;

const ownerAuthFailureScript = `
local failures = tonumber(redis.call('GET', KEYS[1]) or '0')
if failures >= tonumber(ARGV[1]) then
  return {0, redis.call('TTL', KEYS[1])}
end
failures = redis.call('INCR', KEYS[1])
if failures == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return {1, redis.call('TTL', KEYS[1])}
`;

type UpstashReply = {
  error?: unknown;
  result?: unknown;
};

export type VisitorCounts = {
  totalViews: number;
  uniqueVisitorsToday: number;
};

export function isCounterConfigured() {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL &&
      process.env.UPSTASH_REDIS_REST_TOKEN &&
      process.env.VISITOR_COUNTER_OWNER_TOKEN,
  );
}

export function isValidVisitorId(value: string | undefined): value is string {
  return Boolean(
    value &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
      ),
  );
}

export function createVisitorId() {
  return randomUUID();
}

export function createOwnerCookieValue() {
  const token = process.env.VISITOR_COUNTER_OWNER_TOKEN;
  if (!token) {
    throw new Error("VISITOR_COUNTER_OWNER_TOKEN is not configured");
  }

  const nonce = randomUUID();
  const signature = createHmac("sha256", token).update(nonce).digest("hex");
  return `${nonce}.${signature}`;
}

export function isOwnerCookieValid(value: string | undefined) {
  const token = process.env.VISITOR_COUNTER_OWNER_TOKEN;
  if (!token || !value) return false;

  const [nonce, signature] = value.split(".");
  if (!isValidVisitorId(nonce) || !signature || !/^[0-9a-f]{64}$/i.test(signature)) {
    return false;
  }

  const expected = createHmac("sha256", token).update(nonce).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function isOwnerTokenValid(value: string | undefined) {
  const token = process.env.VISITOR_COUNTER_OWNER_TOKEN;
  if (!token || !value) return false;

  const expected = createHash("sha256").update(token).digest();
  const received = createHash("sha256").update(value).digest();
  return timingSafeEqual(received, expected);
}

function getJakartaCalendarDate(date: Date) {
  const parts = new Map(
    jakartaDateFormatter
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  );
  const year = parts.get("year");
  const month = parts.get("month");
  const day = parts.get("day");
  if (!year || !month || !day) {
    throw new Error("Unable to determine the Asia/Jakarta calendar date");
  }
  return `${year}-${month}-${day}`;
}

function parseCount(value: unknown): number {
  const count = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Visitor counter returned an invalid count");
  }
  return count;
}

async function runRedisCommand(command: Array<string | number>) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error("Upstash Redis is not configured");
  }

  const response = await fetch(`${url.replace(/\/+$/, "")}/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });

  if (!response.ok) {
    throw new Error(`Upstash Redis request failed with status ${response.status}`);
  }

  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object") {
    throw new Error("Upstash Redis returned an invalid response");
  }

  const result = payload as UpstashReply;
  if (typeof result.error === "string") {
    throw new Error(`Upstash Redis command failed: ${result.error}`);
  }
  return result.result;
}

export async function trackVisitor(
  visitorId: string,
  shouldCount: boolean,
): Promise<VisitorCounts> {
  const visitorHash = createHash("sha256").update(visitorId).digest("hex");
  const today = getJakartaCalendarDate(new Date());
  const keys = [
    `visitor-counter:view:${visitorHash}`,
    "visitor-counter:total-views",
    `visitor-counter:unique:${today}:${visitorHash}`,
    `visitor-counter:unique-count:${today}`,
  ];
  const command = [
    "EVAL",
    incrementScript,
    keys.length,
    ...keys,
    VIEW_WINDOW_SECONDS,
    DAILY_VISITOR_TTL_SECONDS,
    shouldCount ? "1" : "0",
  ];

  const result = await runRedisCommand(command);
  if (!Array.isArray(result) || result.length !== 2) {
    throw new Error("Upstash Redis returned an invalid response");
  }

  return {
    totalViews: parseCount(result[0]),
    uniqueVisitorsToday: parseCount(result[1]),
  };
}

export async function recordOwnerAuthFailure(clientAddress: string) {
  const token = process.env.VISITOR_COUNTER_OWNER_TOKEN;
  if (!token) {
    throw new Error("VISITOR_COUNTER_OWNER_TOKEN is not configured");
  }

  const addressHash = createHmac("sha256", token)
    .update(clientAddress)
    .digest("hex");
  const result = await runRedisCommand([
    "EVAL",
    ownerAuthFailureScript,
    1,
    `visitor-counter:owner-auth-failures:${addressHash}`,
    OWNER_AUTH_FAILURE_LIMIT,
    OWNER_AUTH_FAILURE_WINDOW_SECONDS,
  ]);
  if (!Array.isArray(result) || result.length !== 2) {
    throw new Error("Upstash Redis returned an invalid rate-limit response");
  }

  const allowed = parseCount(result[0]);
  const retryAfter = parseCount(result[1]);
  return allowed === 0 ? Math.max(retryAfter, 1) : null;
}
