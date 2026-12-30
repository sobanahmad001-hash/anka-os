import { calendar, deliver, slots } from "./calendar.ts";
function check(value: unknown) {
  if (!value) throw Error("Unexpected calendar behavior");
}
Deno.test("Chicago bookable hours follow DST, exclude weekends and external, held and moving slots", () => {
  const c = { zone: "America/Chicago", first_hour: 8, last_hour: 10 };
  const today = Date.parse("2026-03-06T01:00:00Z");
  const open = slots(c, [{
    start: "2026-03-06T14:00Z",
    end: "2026-03-06T14:30Z",
  }, {
    start: "2026-03-06T14:30Z",
    end: "2026-03-06T15:00Z",
    move: "2026-03-06T15:30Z",
  }], today);
  check(
    open[0] === "2026-03-06T15:00:00.000Z" &&
      open[1] === "2026-03-09T13:00:00.000Z",
  );
});
Deno.test("Meet is created without guests, sends once and retries reuse the original event", async () => {
  const writes: string[] = [];
  const google = async (
    path: string,
    method?: string,
    body?: Record<string, unknown>,
    etag?: string,
  ) => {
    writes.push(path);
    if (method === "POST") {
      check(!body?.attendees && path.includes("sendUpdates=none"));
    } else {check(
        method === "PATCH" && etag === "v1" && path.includes("sendUpdates=all"),
      );}
    check(!JSON.stringify(body).includes("private problem"));
    return {
      ...body,
      etag: "v1",
      hangoutLink: "https://meet.google.com/abc-defg-hij",
    };
  };
  const args = [
    { id: "abc", zone: "America/Chicago", problem: "private problem" },
    "2026-12-17T15:00:00Z",
    "guest@example.org",
    "aabc",
  ] as const;
  const event = await deliver(google, null, ...args);
  await deliver(google, event, ...args);
  check(writes.length === 2);
});

Deno.test("delegation never enables a paused sender, owner settings or arbitrary updates", async () => {
  const cfg = {clientId:"",clientSecret:"",encryptionMaterial:"",redirectUri:"",appUrl:""};
  for (const operation of ["invite","move","cancel","sync","settings","unexpected"]) {
    let calls = 0;
    let blocked = false;
    try {
      await calendar({operation,enabled:true},cfg,async op=>{
        calls++;
        check(op==="status");
        return {mine:false,delegated:["pipeline"],enabled:false};
      });
    } catch(e) {
      blocked = e instanceof Error && /paused|connected closer/.test(e.message);
    }
    check(calls===1 && blocked);
  }
});
