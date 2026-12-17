import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { env } from "@/app/runtime/env";
import { ADMIN_SESSION_COOKIE, deleteAdminSession, getAdminSession } from "@/app/lib/site-admin";
import { getSiteUserSession, revokeSiteUserSession, SITE_USER_SESSION_COOKIE } from "@/app/lib/site-user-auth";
import { handleVibrationRequest } from "@/modules/vibration/server/index.js";

import { iotRequest } from "@/modules/vibration/server/iot.js";

const iotBindings = () => ({
  PROFILE_DB: env.DB, BUCKET: env.BUCKET, PRIVATE_PILOT: Boolean(config.VIBRATION_SITES_OWNER_EMAIL),
});

const paths = new Set([
  "/api/account",
  "/api/account/members",
  "/api/account/standard-reviews",
  "/api/account/sign-out",
  "/api/ai/settings/status",
  "/api/ai/settings/models",
  "/api/ai/settings/save",
  "/api/ai/settings/remove",
  "/api/ai/interpret",
  "/api/ai/verify",
]);

const config = env as typeof env & {
  VIBRATION_SITES_OWNER_EMAIL?: string;
  VIBRATION_AI_KEY_ENCRYPTION?: string;
  VIBRATION_AI_COMPATIBLE_BASE?: string;
};

const noStore = { "Cache-Control": "no-store" };
type Identity = {
  userId: string;
  name: string;
  email: string;
  homeOwner: boolean;
  session: "sites" | "admin" | "account";
};

async function identity(request: Request): Promise<Identity | null> {
  if (config.VIBRATION_SITES_OWNER_EMAIL) {
    // This mode is configured only on an owner-private Sites deployment.
    const id = request.headers.get("oai-authenticated-user-id");
    const email = request.headers.get("oai-authenticated-user-email") || "";
    if (!id || email.trim().toLowerCase() !== config.VIBRATION_SITES_OWNER_EMAIL.trim().toLowerCase()) return null;
    return { userId: `sites:${id}`, email, name: email, homeOwner: true, session: "sites" };
  }
  const admin = await getAdminSession();
  if (admin?.role === "owner") {
    return { userId: `admin:${admin.id}`, email: admin.email, name: admin.name, homeOwner: true, session: "admin" };
  }
  const user = await getSiteUserSession();
  if (user?.accountStatus !== "active" || !user.privacyCurrent) return null;
  return { userId: `account:${user.id}`, email: user.email, name: user.fullName, homeOwner: false, session: "account" };
}

async function signOut(user: Identity) {
  const destination = user.session === "sites" ? "/signout-with-chatgpt?return_to=%2F" : "/";
  const response = new NextResponse(null, { status: 303, headers: { ...noStore, Location: destination } });
  const expired = { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 } as const;
  response.cookies.set("__Host-ibex_vibration_session", "", expired);
  if (user.session === "sites") return response;

  const cookieStore = await cookies();
  if (user.session === "admin") {
    await deleteAdminSession(cookieStore.get(ADMIN_SESSION_COOKIE)?.value);
    response.cookies.set(ADMIN_SESSION_COOKIE, "", expired);
  } else {
    await revokeSiteUserSession(cookieStore.get(SITE_USER_SESSION_COOKIE)?.value);
    response.cookies.set(SITE_USER_SESSION_COOKIE, "", expired);
  }
  return response;
}

async function handle(request: Request) {
  const url = new URL(request.url);
  const path = url.pathname.slice("/vibration".length);
  const iot = path.startsWith("/api/iot/");
  if (iot && path === "/api/iot/v1/uplinks") {
    url.pathname = path;
    return iotRequest(new Request(url, request), iotBindings(), null);
  }
  if (!iot && !paths.has(path)) return Response.json({ code: "NOT_FOUND" }, { status: 404, headers: noStore });
  if (request.headers.get("Origin") !== url.origin) {
    return Response.json({ code: "ORIGIN_REJECTED" }, { status: 403, headers: noStore });
  }

  try {
    const user = await identity(request);
    if (!user) {
      const mode = config.VIBRATION_SITES_OWNER_EMAIL ? "sites" : "home";
      return Response.json({ code: "SIGN_IN_REQUIRED" }, {
        status: 401, headers: { ...noStore, "X-IBEX-Vibration-Auth": mode },
      });
    }
    if (path === "/api/account/sign-out" && request.method === "POST") return signOut(user);
    url.pathname = path;
    if (iot) return iotRequest(new Request(url, request), iotBindings(), user);
    return handleVibrationRequest(new Request(url, request), {
      PROFILE_DB: env.DB,
      IBEX_AI_KEY_ENCRYPTION: config.VIBRATION_AI_KEY_ENCRYPTION,
      IBEX_AI_COMPATIBLE_BASE: config.VIBRATION_AI_COMPATIBLE_BASE,
    }, user);
  } catch (error) {
    console.error("vibration_request_failed", error instanceof Error ? error.name : "UnknownError");
    return Response.json({ code: "ACCOUNT_UNAVAILABLE" }, { status: 503, headers: noStore });
  }
}

export const POST = handle;
export const PATCH = handle;
