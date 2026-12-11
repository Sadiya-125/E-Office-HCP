import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before every request. Two optional jobs, both configured by environment variables:
 *
 * 1. Password protection (HTTP Basic auth): set BASIC_AUTH_USER and BASIC_AUTH_PASSWORD.
 *
 * 2. Split deployment: the pages on a frontend host (e.g. Vercel) and the API on a backend
 *    with a persistent disk that can run OCR (e.g. Render).
 *    - Frontend: set BACKEND_URL (e.g. https://e-office-hcp-api.onrender.com) and BACKEND_SECRET.
 *      Every /api/* call is forwarded there with the secret attached, so the browser only
 *      ever talks to the frontend's own address.
 *    - Backend: set the same BACKEND_SECRET. /api/* then only answers callers that send the
 *      secret (the frontend) or valid Basic-auth credentials, so the backend address cannot be
 *      used to bypass the password.
 *
 * /api/health stays open so hosting platforms can probe it.
 */
const SECRET_HEADER = "x-backend-secret";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const isHealth = pathname === "/api/health";
  const backendUrl = process.env.BACKEND_URL?.replace(/\/+$/, "");
  const secret = process.env.BACKEND_SECRET;

  const authConfigured = !!(process.env.BASIC_AUTH_USER && process.env.BASIC_AUTH_PASSWORD);
  const authOk = authConfigured && hasValidBasicAuth(request);
  const secretOk = !!secret && safeEqual(request.headers.get(SECRET_HEADER) ?? "", secret);

  if (authConfigured && !authOk && !secretOk && !isHealth) return unauthorized();

  // frontend: hand API calls to the backend
  if (backendUrl && isApi) {
    const headers = new Headers(request.headers);
    if (secret) headers.set(SECRET_HEADER, secret);
    return NextResponse.rewrite(new URL(pathname + search, backendUrl), { request: { headers } });
  }

  // backend: API only for the frontend (secret) or a signed-in user
  if (secret && !backendUrl && isApi && !isHealth && !secretOk && !authOk) return unauthorized();

  return NextResponse.next();
}

function hasValidBasicAuth(request: NextRequest) {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const [u, ...rest] = atob(header.slice(6)).split(":");
    return safeEqual(u, process.env.BASIC_AUTH_USER!) && safeEqual(rest.join(":"), process.env.BASIC_AUTH_PASSWORD!);
  } catch {
    return false;
  }
}

function unauthorized() {
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Requisition Desk", charset="UTF-8"' },
  });
}

/** Constant-time comparison so secrets cannot be guessed from response timing. */
function safeEqual(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
