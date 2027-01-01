import { NextResponse, type NextRequest } from "next/server";

const WORKSPACE_PREFIX = "/workspace";

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  if (
    // Framework and rewrite paths: /_next, /_backend, /_vercel
    pathname.startsWith("/_") ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/workspace" ||
    pathname.startsWith(`${WORKSPACE_PREFIX}/`) ||
    /\.[^/]+$/.test(pathname)
  ) {
    return NextResponse.next();
  }

  // Every page lives under /workspace; the address bar keeps the plain path.
  // Classic and Glossy share these pages and differ only in globals.css.
  const rewrittenUrl = request.nextUrl.clone();
  rewrittenUrl.pathname = `${WORKSPACE_PREFIX}${pathname}`;
  return NextResponse.rewrite(rewrittenUrl);
}
