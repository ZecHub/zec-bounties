import { NextResponse, type NextRequest } from "next/server";
import { resolveInterfaceStyle } from "@/lib/interface-styles";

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

  // Classic lives under /workspace; the address bar keeps the plain path
  const style = resolveInterfaceStyle(
    request.cookies.get("interfaceStyle")?.value,
  );
  if (style !== "classic") {
    return NextResponse.next();
  }

  const rewrittenUrl = request.nextUrl.clone();
  rewrittenUrl.pathname = `${WORKSPACE_PREFIX}${pathname}`;
  return NextResponse.rewrite(rewrittenUrl);
}
