import { NextRequest, NextResponse } from "next/server";
import {
  createVisitorId,
  isCounterConfigured,
  isOwnerCookieValid,
  isValidVisitorId,
  OWNER_COOKIE,
  trackVisitor,
  VISITOR_COOKIE,
} from "@/lib/visitor-counter";

export const runtime = "nodejs";

const botPattern = /bot|crawler|spider|slurp|headless|preview/i;
const noStoreHeaders = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  if (!isCounterConfigured()) {
    return NextResponse.json(
      { error: "Visitor counter is not configured" },
      { status: 503, headers: noStoreHeaders },
    );
  }

  const userAgent = request.headers.get("user-agent") ?? "";
  if (botPattern.test(userAgent)) {
    return new NextResponse(null, { status: 204, headers: noStoreHeaders });
  }

  const currentVisitorId = request.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = isValidVisitorId(currentVisitorId)
    ? currentVisitorId
    : createVisitorId();
  const shouldCount = !isOwnerCookieValid(
    request.cookies.get(OWNER_COOKIE)?.value,
  );

  function addVisitorCookie(response: NextResponse) {
    if (visitorId !== currentVisitorId) {
      response.cookies.set(VISITOR_COOKIE, visitorId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 365,
        path: "/",
      });
    }
    return response;
  }

  try {
    const counts = await trackVisitor(visitorId, shouldCount);
    return addVisitorCookie(
      NextResponse.json(counts, { headers: noStoreHeaders }),
    );
  } catch (error) {
    console.error("Visitor counter request failed", error);
    return addVisitorCookie(
      NextResponse.json(
        { error: "Visitor count is temporarily unavailable" },
        { status: 503, headers: noStoreHeaders },
      ),
    );
  }
}
