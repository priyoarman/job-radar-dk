import { type NextRequest, NextResponse } from "next/server";
import { isAuthorized } from "./lib/auth";

export function proxy(request: NextRequest): NextResponse {
  if (isAuthorized(request.headers.get("authorization"), process.env["DASHBOARD_PASSWORD"])) {
    return NextResponse.next();
  }
  return new NextResponse("Password required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Job Radar", charset="UTF-8"' },
  });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
