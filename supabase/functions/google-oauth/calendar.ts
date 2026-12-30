import { teamCalendar } from "./team.ts";
import {
  decryptSecret,
  encryptSecret,
  pkceChallenge,
  randomToken,
  sha256,
} from "../_shared/googleOAuthTokens.ts";
type Config = {
  clientId: string;
  clientSecret: string;
  encryptionMaterial: string;
  redirectUri: string;
  appUrl: string;
};
type Body = Record<string, any>;
type Bridge = (op: string, params?: Body) => Promise<any>;
const address = "info@ankasphere.com";
const scopes = [
  "calendar.events.owned",
  "calendar.calendars.readonly",
  "calendar.events.freebusy",
].map((s) => "https://www.googleapis.com/auth/" + s);
const root = "https://www.googleapis.com/calendar/v3";
const events = "/calendars/primary/events";
const half = 1800000;
const iso = (n: number) => new Date(n).toISOString();
const email = (s: unknown) => String(s ?? "").trim().toLowerCase();
const valid = (s: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s);
async function token(c: Config, params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      ...params,
      client_id: c.clientId,
      client_secret: c.clientSecret,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error("Reconnect the organizer in Calendar settings.");
  return await r.json();
}
function api(access: string) {
  return async (path: string, method = "GET", body?: Body, etag?: string) => {
    const r = await fetch(root + path, {
      method,
      headers: {
        Authorization: "Bearer " + access,
        "Content-Type": "application/json",
        ...(etag ? { "If-Match": etag } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    if (
      (r.status === 404 || r.status === 410) && method === "GET" &&
      path.startsWith(events + "/")
    ) return null;
    if (!r.ok) {
      throw Error(
        r.status === 403
          ? "Check Calendar API access, consent and permissions."
          : "Calendar update interrupted. Refresh before retrying.",
      );
    }
    return r.status === 204 ? {} : await r.json();
  };
}
async function checkMeet(google: ReturnType<typeof api>) {
  const cal = await google("/calendars/primary");
  if (
    !cal?.conferenceProperties?.allowedConferenceSolutionTypes?.includes(
      "hangoutsMeet",
    )
  ) throw Error("Google Meet is unavailable for this calendar.");
}
export async function loginResult(url: URL, c: Config, db: Bridge) {
  const redirect = new URL("/sphere/sales", c.appUrl);
  let result = "retry";
  try {
    const s = await db("consume", {
      digest: await sha256(url.searchParams.get("state") || ""),
    });
    const code = url.searchParams.get("code");
    if (!code) throw Error();
    const t = await token(c, {
      code,
      grant_type: "authorization_code",
      redirect_uri: c.redirectUri,
      code_verifier: await decryptSecret(
        s.verifier.ciphertext,
        s.verifier.iv,
        c.encryptionMaterial,
      ),
    });
    result = "permissions";
    if (
      !t.refresh_token || !scopes.every((x) => t.scope?.split(" ").includes(x))
    ) throw Error();
    const me = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: "Bearer " + t.access_token },
      signal: AbortSignal.timeout(8000),
    });
    const info = await me.json();
    result = "account";
    if (!me.ok || !info.email_verified || email(info.email) !== address) {
      throw Error();
    }
    result = "meet";
    await checkMeet(api(t.access_token));
    result = "retry";
    await db("connect", {
      org: s.org,
      actor: s.actor,
      address,
      credential: await encryptSecret(t.refresh_token, c.encryptionMaterial),
    });
    result = "connected";
  } catch { /* No OAuth codes or Google error bodies in redirects. */ }
  redirect.searchParams.set("calendar", result);
  return Response.redirect(redirect.href, 303);
}
export function slots(c: Body, busy: Body[], now: number) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: c.zone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const openings = [];
  for (
    let t = Math.ceil((now + 15 * 60000) / half) * half;
    t < now + 14 * 86400000;
    t += half
  ) {
    const parts = Object.fromEntries(
      fmt.formatToParts(t).map((p) => [p.type, p.value]),
    );
    if (
      ["Sun", "Sat"].includes(parts.weekday) || +parts.hour < c.first_hour ||
      +parts.hour >= c.last_hour
    ) continue;
    if (
      busy.some((b) =>
        Date.parse(b.start) < t + half && Date.parse(b.end) > t ||
        b.move && Date.parse(b.move) === t
      )
    ) continue;
    openings.push(iso(t));
  }
  return openings;
}
async function available(
  c: Body,
  google: ReturnType<typeof api>,
  db: Bridge,
  own?: string,
) {
  const now = Date.now(),
    ids = ["primary", ...(c.availability ? [c.availability] : [])];
  const data = await google("/freeBusy", "POST", {
    timeMin: iso(now),
    timeMax: iso(now + 15 * 86400000),
    items: ids.map((id) => ({ id })),
  });
  const busy = ids.flatMap((id) => {
    const x = data.calendars?.[id];
    if (!Array.isArray(x?.busy) || x.errors?.length) {
      throw Error("Cannot verify availability. Check free/busy sharing.");
    }
    return x.busy;
  });
  const internal = await db("busy");
  return slots(c, [
    ...busy,
    ...internal.filter((v: Body) => !own || v.id !== own),
  ], now);
}
export async function calendar(b: Body, c: Config, db: Bridge) {
  const op = b.operation;
  if (op === "status" || op === "disconnect") return db(op);
  if (op === "start") {
    const state = "sales." + randomToken(), verifier = randomToken(64);
    await db("start", {
      digest: await sha256(state),
      verifier: await encryptSecret(verifier, c.encryptionMaterial),
    });
    return {
      url: "https://accounts.google.com/o/oauth2/v2/auth?" +
        new URLSearchParams({
          client_id: c.clientId,
          redirect_uri: c.redirectUri,
          response_type: "code",
          access_type: "offline",
          prompt: "consent select_account",
          login_hint: address,
          scope: "openid email " + scopes.join(" "),
          state,
          code_challenge: await pkceChallenge(verifier),
          code_challenge_method: "S256",
        }),
    };
  }
  const status = await db("status");
  const team = ["teamCreate", "teamRetry", "teamCancel"].includes(op);
  if (team && !status.enabled && !(op === "teamCancel" && status.mine)) {
    throw Error("Calendar sending is paused. Ask the organizer to review.");
  }
  const delegated = Array.isArray(status.delegated) && status.delegated.length > 0 &&
    (op === "invite" || op === "sync" || team);
  if (!status.mine && op !== "slots" && !delegated) {
    throw Error("Only the connected closer can manage this event.");
  }
  if (op === "settings" && b.enabled === false) {
    return db("settings", { ...prefs(b), enabled: false });
  }
  if (!status.enabled && (op === "invite" || op === "move" || (!status.mine && delegated))) {
    throw Error("Invitations are paused.");
  }
  const cfg = await db("config");
  const cred = cfg.credential;
  const access = await token(c, {
    grant_type: "refresh_token",
    refresh_token: await decryptSecret(
      cred.ciphertext,
      cred.iv,
      c.encryptionMaterial,
    ),
  });
  const google = api(access.access_token);
  if (team) return teamCalendar(b, google, cfg.availability, db);
  if (op === "settings") {
    const settings = prefs(b);
    await checkMeet(google);
    await available(
      {
        ...cfg,
        ...settings,
        first_hour: settings.first,
        last_hour: settings.last,
      },
      google,
      db,
    );
    if (b.verified !== true) {
      throw Error(
        "Verify hosting and availability before enabling invitations.",
      );
    }
    return db("settings", { ...settings, enabled: true });
  }
  if (op === "slots") {
    if (!cfg.enabled) throw Error("Calendar booking paused.");
    return { slots: await available(cfg, google, db), closer: cfg.actor };
  }
  const key = { meeting: b.meeting, revision: b.revision, intent: op };
  const m = await db("read", key);
  if (!status.mine && (!delegated || !status.delegated.includes(m.business_pipeline) ||
    m.closer !== status.closer || (op === "invite" && (m.state !== "pending" || m.change_start)))) {
    throw Error("Meeting outside delegated business.");
  }
  if (!["invite", "move", "cancel", "sync"].includes(op)) {
    throw Error("Unknown operation.");
  }
  if (!m.calendar_state && op !== "invite") {
    throw Error("No Google event linked.");
  }
  const guest = email(b.guest || m.guest_email);
  if (!valid(guest) || guest === address) throw Error("Check guest email.");
  const id = "a" + m.id.replaceAll("-", ""), path = events + "/" + id;
  let event = await google(path);
  if (
    event && event.status !== "cancelled" &&
    event.extendedProperties?.private?.anka !== m.id
  ) throw Error("Event mismatch. Review Calendar.");
  if (op === "cancel") {
    if (event && event.status !== "cancelled") {
      await google(path + "?sendUpdates=all", "DELETE", undefined, event.etag);
    }
    return db("finish", { ...key, status: "cancelled" });
  }
  if (
    event?.status === "cancelled" ||
    (!event && op === "sync" && m.calendar_state !== "sending")
  ) return db("finish", { ...key, status: "cancelled" });
  if (op === "sync" && m.calendar_state === "sending") {
    throw Error("Finish the pending update or cancel the event.");
  }
  if (op === "invite" || op === "move") {
    if (!cfg.enabled) throw Error("Invitations are paused.");
    const start = iso(Date.parse(op === "move" ? b.start : m.starts));
    if (op === "move" && !event) throw Error("Calendar event unavailable.");
    if (m.calendar_state !== "sending") {
      if (!((await available(cfg, google, db, m.id)).includes(start))) {
        throw Error("This time is unavailable. Choose another slot.");
      }
      if (
        op === "invite" && Date.parse(m.ends) - Date.parse(m.starts) !== half
      ) throw Error("Choose a 30-minute slot first.");
    }
    const lock = await db("reserve", {
      ...key,
      guest,
      start: op === "move" ? start : null,
    });
    key.revision = lock.revision;
    event = await deliver(google, event, lock, start, guest, id);
  }
  if (!event?.hangoutLink) {
    throw Error("Meet link pending. Refresh and retry the same meeting.");
  }
  const attendee = event.attendees?.find((v: Body) => email(v.email) === guest);
  if (!attendee) throw Error("Guest missing. Review the original event.");
  const update = {
    status: attendee.responseStatus || "needsAction",
    start: event.start.dateTime,
    end: event.end.dateTime,
    link: event.hangoutLink,
  };
  if (
    op === "sync" && m.calendar_state === update.status &&
    Date.parse(m.starts) === Date.parse(update.start) &&
    Date.parse(m.ends) === Date.parse(update.end) && m.link === update.link
  ) return { unchanged: true };
  return db("finish", { ...key, ...update });
}
function prefs(b: Body) {
  const availability = email(b.availability);
  if (availability && !valid(availability)) {
    throw Error("Check the additional calendar address.");
  }
  return {
    zone: String(b.zone),
    first: Number(b.first),
    last: Number(b.last),
    availability,
  };
}
export async function deliver(
  google: ReturnType<typeof api>,
  event: Body | null,
  m: Body,
  start: string,
  guest: string,
  id: string,
) {
  const path = events + "/" + id;
  const timing = {
    start: { dateTime: start, timeZone: m.zone },
    end: { dateTime: iso(Date.parse(start) + half), timeZone: m.zone },
  };
  if (!event) {
    // Create without attendees. The prospect is added only after Meet is ready.
    event = await google(
      events + "?conferenceDataVersion=1&sendUpdates=none",
      "POST",
      {
        id,
        summary: "Discovery with Anka Sphere",
        description: "Review your business priorities and agree next steps.",
        ...timing,
        guestsCanModify: false,
        guestsCanInviteOthers: false,
        extendedProperties: { private: { anka: m.id } },
        conferenceData: {
          createRequest: {
            requestId: m.id,
            conferenceSolutionKey: { type: "hangoutsMeet" },
          },
        },
      },
    );
  }
  for (let i = 0; i < 3 && !event?.hangoutLink; i++) {
    await new Promise((r) => setTimeout(r, 500));
    event = await google(path);
  }
  if (!event?.hangoutLink) {
    throw Error(
      "Meet link unavailable. Retry the same invitation or cancel the draft.",
    );
  }
  if (
    event.attendees?.some((v: Body) => email(v.email) !== guest && !v.organizer)
  ) throw Error("Extra guests detected. Review the original calendar event.");
  const invited = event.attendees?.some((v: Body) => email(v.email) === guest);
  if (invited && Date.parse(event.start.dateTime) === Date.parse(start)) {
    return event;
  }
  if (!event.etag) throw Error("Refresh the event first.");
  return google(path + "?conferenceDataVersion=1&sendUpdates=all", "PATCH", {
    ...timing,
    attendees: [{ email: guest, responseStatus: "needsAction" }],
  }, event.etag);
}
