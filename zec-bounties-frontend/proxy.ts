import { NextResponse, type NextRequest } from "next/server";

const WORKSPACE_PREFIX = "/workspace";

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  if (
    pathname.startsWith("/_next/") ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/workspace" ||
    pathname.startsWith(`${WORKSPACE_PREFIX}/`) ||
    /\.[^/]+$/.test(pathname)
  ) {
    return NextResponse.next();
  }

  if (request.cookies.get("interfaceStyle")?.value !== "classic") {
    return NextResponse.next();
  }

  const rewrittenUrl = request.nextUrl.clone();
  rewrittenUrl.pathname = `${WORKSPACE_PREFIX}${pathname}`;
  return NextResponse.rewrite(rewrittenUrl);
}
