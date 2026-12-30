import { publishSeries } from "./team.ts";
function assert(condition: unknown) {
  if (!condition) throw Error("Team meeting contract failed");
}
const data = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Morning stand-up",
  starts: ["2030-01-07T14:00:00Z", "2030-01-09T14:00:00Z"],
  minutes: 15,
  days: [1, 3],
  guests: ["agent@example.org"],
  notes: "private",
};
Deno.test("one Google series, stable ID, private notes omitted and retries do not re-invite", async () => {
  let event: any = null;
  const changes: string[] = [];
  const google = async (
    path: string,
    method = "GET",
    body?: any,
    tag?: string,
  ) => {
    if (method === "GET") return event;
    if (path === "/freeBusy") return { calendars: { primary: { busy: [] } } };
    changes.push(method);
    assert(!JSON.stringify(body ?? {}).includes("private note"));
    if (method === "POST") {
      assert(
        !body.attendees && path.includes("sendUpdates=none") && !body.notes,
      );
      assert(body.recurrence[0] === "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=2");
      assert(
        body.start.timeZone === "Asia/Karachi" &&
          body.reminders.overrides.length === 2,
      );
      return event = {
        ...body,
        etag: "v1",
        hangoutLink: "https://meet.google.com/abc-defg-hij",
      };
    }
    if (method === "DELETE") {
      assert(tag === "v2");
      event = null;
      return {};
    }
    assert(
      tag === "v1" && path.includes("sendUpdates=all") &&
        body.attendees[0].email === data.guests[0],
    );
    return event = { ...event, ...body, etag: "v2" };
  };
  for (const cancel of [false, false, true, true]) {
    await publishSeries(google, data, "", cancel);
  }
  assert(changes.join() === "POST,PATCH,DELETE");
});
Deno.test("an unavailable occurrence or unrelated Google event stops the entire series", async () => {
  for (const other of [null, { id: "another", etag: "x" }]) {
    let writes = 0, blocked = false;
    try {
      await publishSeries(
        async (path, method) => {
          if (path === "/freeBusy") {
            return {
              calendars: {
                primary: {
                  busy: [{
                    start: data.starts[1],
                    end: "2030-01-09T15:00:00Z",
                  }],
                },
              },
            };
          }
          if (method && method !== "GET") writes++;
          return other;
        },
        data,
        "",
        false,
      );
    } catch {
      blocked = true;
    }
    assert(blocked && writes === 0);
  }
});
