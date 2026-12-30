type Row = Record<string, any>;
type Google = (
  path: string,
  method?: string,
  body?: Row,
  etag?: string,
) => Promise<any>;
type Bridge = (op: string, params?: Row) => Promise<any>;
const events = "/calendars/primary/events";
const days = ["", "MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const iso = (ms: number) => new Date(ms).toISOString();
class Busy extends Error {}
async function checkSeries(google: Google, s: Row, secondary: string) {
  const ids = ["primary", ...(secondary ? [secondary] : [])];
  const span = s.minutes * 60000;
  const list = s.starts.map(Date.parse);
  const data = await google("/freeBusy", "POST", {
    timeMin: iso(list[0]),
    timeMax: iso(list.at(-1) + span),
    items: ids.map((id) => ({ id })),
  });
  for (const id of ids) {
    const busy = data.calendars?.[id];
    if (!Array.isArray(busy?.busy) || busy.errors?.length) {
      throw Error("Calendar availability unavailable. Retry the draft.");
    }
    for (const t of list) {
      if (
        busy.busy.some((b: Row) =>
          Date.parse(b.start) < t + span && Date.parse(b.end) > t
        )
      ) {
        const when = new Date(t).toLocaleString("en-GB", {
          timeZone: "Asia/Karachi",
        });
        throw new Busy(
          "Calendar busy on " + when + " PKT. Choose another time.",
        );
      }
    }
  }
}
export async function publishSeries(
  google: Google,
  s: Row,
  secondary: string,
  cancel: boolean,
) {
  const id = "b" + s.id.replaceAll("-", ""), path = events + "/" + id;
  let event = await google(path);
  const matches = (e: Row) =>
    e?.extendedProperties?.private?.salesTeam === s.id;
  if (event?.status === "cancelled") {
    if (cancel) return null;
    throw Error(
      "Series removed from Google. Cancel the draft and start again.",
    );
  }
  if (event && !matches(event)) {
    throw Error("Calendar event mismatch. Ask the organizer to review.");
  }
  if (cancel) {
    if (event) {
      if (!event.etag) throw Error("Refresh the meeting first.");
      await google(path + "?sendUpdates=all", "DELETE", undefined, event.etag);
    }
    return null;
  }
  if (!event) {
    await checkSeries(google, s, secondary);
    const start = Date.parse(s.starts[0]);
    const timeZone = "Asia/Karachi";
    const rule = "RRULE:FREQ=WEEKLY;BYDAY=" + s.days.map((d: number) =>
      days[d]
    ).join(",") + ";COUNT=" + s.starts.length;
    event = await google(
      events + "?conferenceDataVersion=1&sendUpdates=none",
      "POST",
      {
        id,
        summary: s.title,
        start: { dateTime: iso(start), timeZone },
        end: { dateTime: iso(start + s.minutes * 60000), timeZone },
        ...(s.starts.length > 1 ? { recurrence: [rule] } : {}),
        guestsCanModify: false,
        guestsCanInviteOthers: false,
        guestsCanSeeOtherGuests: false,
        reminders: {
          useDefault: false,
          overrides: [15, 5].map((minutes) => ({ method: "popup", minutes })),
        },
        extendedProperties: { private: { salesTeam: s.id } },
        conferenceData: {
          createRequest: {
            requestId: id,
            conferenceSolutionKey: { type: "hangoutsMeet" },
          },
        },
      },
    );
  }
  for (let n = 0; n < 3 && !event?.hangoutLink; n++) {
    await new Promise((r) => setTimeout(r, 500));
    event = await google(path);
  }
  if (
    !event?.hangoutLink || !matches(event) || !event.etag ||
    !/^https:\/\/meet[.]google[.]com\/[a-z-]+$/.test(event.hangoutLink)
  ) {
    throw Error("Meet link pending. Retry the saved draft.");
  }
  if (
    Date.parse(event.start?.dateTime) !== Date.parse(s.starts[0]) ||
    Date.parse(event.end?.dateTime) !==
      Date.parse(s.starts[0]) + s.minutes * 60000 ||
    event.summary !== s.title
  ) throw Error("Google meeting changed. Review the draft before sending.");
  const sent = (event.attendees || []).filter((x: Row) => !x.organizer).map((
    x: Row,
  ) => x.email?.toLowerCase()).sort();
  if (sent.length) {
    if (JSON.stringify(sent) !== JSON.stringify([...s.guests].sort())) {
      throw Error("Guest list changed. Check the original event.");
    }
  } else {
    await google(path + "?conferenceDataVersion=1&sendUpdates=all", "PATCH", {
      attendees: s.guests.map((email: string) => ({
        email,
        responseStatus: "needsAction",
      })),
    }, event.etag);
  }
  return event.hangoutLink;
}
export async function teamCalendar(
  b: Row,
  google: Google,
  secondary: string,
  db: Bridge,
) {
  const s = await db(b.operation, {
    series: b.series,
    title: b.title,
    start: b.start,
    minutes: b.minutes,
    count: b.count,
    days: b.days,
    members: b.members,
  });
  const key = { series: s.id, lease: s.lease };
  try {
    const link = await publishSeries(
      google,
      s,
      secondary,
      b.operation === "teamCancel",
    );
    return await db("teamFinish", { ...key, link });
  } catch (error) {
    await db(error instanceof Busy ? "teamDiscard" : "teamRelease", key);
    throw error;
  }
}
