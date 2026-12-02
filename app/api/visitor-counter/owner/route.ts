import { NextRequest, NextResponse } from "next/server";
import {
  createOwnerCookieValue,
  isCounterConfigured,
  isOwnerTokenValid,
  OWNER_COOKIE,
  recordOwnerAuthFailure,
} from "@/lib/visitor-counter";

const noStoreHeaders = { "Cache-Control": "no-store" };

function isSameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  return !origin || origin === request.nextUrl.origin;
}

function getClientAddress(request: NextRequest) {
  const forwardedAddresses = request.headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((address) => address.trim())
    .filter(Boolean);

  return (
    forwardedAddresses?.[forwardedAddresses.length - 1] ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

export async function POST(request: NextRequest) {
  if (!isCounterConfigured()) {
    return NextResponse.json(
      { error: "Visitor counter is not configured" },
      { status: 503, headers: noStoreHeaders },
    );
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403, headers: noStoreHeaders },
    );
  }

  const authorization = request.headers.get("authorization") ?? "";
  const token = /^Bearer (.+)$/.exec(authorization)?.[1];
  if (!isOwnerTokenValid(token)) {
    try {
      const retryAfter = await recordOwnerAuthFailure(getClientAddress(request));
      if (retryAfter !== null) {
        return NextResponse.json(
          { error: "Too many failed owner-authentication attempts" },
          {
            status: 429,
            headers: { ...noStoreHeaders, "Retry-After": String(retryAfter) },
          },
        );
      }
    } catch (error) {
      console.error("Owner activation rate limit failed", error);
      return NextResponse.json(
        { error: "Owner authentication is temporarily unavailable" },
        { status: 503, headers: noStoreHeaders },
      );
    }

    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: noStoreHeaders },
    );
  }

  const response = NextResponse.json({ ok: true }, { headers: noStoreHeaders });
  response.cookies.set(OWNER_COOKIE, createOwnerCookieValue(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  return response;
}
