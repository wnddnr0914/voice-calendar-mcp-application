import { URL, URLSearchParams } from 'node:url';
import { Response } from 'miniflare';
import rrule from 'rrule';

const { RRule } = rrule;
const wall = (iso) => new Date(iso.slice(0, 19) + 'Z');
const kst = (date) => date.toISOString().slice(0, 19) + '+09:00';
const instant = (value) => value.dateTime ?? value.date + 'T00:00:00+09:00';
const accountEmail = (id) => id + '@example.test';

function expanded(event, from, to) {
  if (!event.recurrence?.length) return [event];
  const rangeStart = wall(from);
  const rangeEnd = wall(to);
  const date = instant(event.start), end = instant(event.end);
  const duration = Date.parse(end) - Date.parse(date);
  const rule = new RRule({ ...RRule.parseString(event.recurrence[0]), dtstart: wall(date) });
  return rule.between(new Date(rangeStart.getTime() - duration), rangeEnd, true).map((occurrence) => ({
    ...event,
    id: event.id + '-' + occurrence.getTime(),
    start: { dateTime: kst(occurrence) },
    end: { dateTime: kst(new Date(occurrence.getTime() + duration)) },
    recurringEventId: event.id,
    recurrence: undefined,
  }));
}

/** The Worker can reach only this local fake for all of its outbound requests. */
export function fakeServices() {
  const calendars = new Map();
  const requests = [];
  let nextId = 1;
  let calendarAuthFailure = false;
  function eventsFor(account, id) {
    const key = account + '|' + id;
    if (!calendars.has(key)) calendars.set(key, new Map());
    return calendars.get(key);
  }

  async function outboundService(request) {
    const url = new URL(request.url);
    const method = request.method;
    requests.push({ origin: url.origin, method, path: url.pathname });
    const access = request.headers.get('Authorization') ?? '';
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token' && method === 'POST') {
      const params = new URLSearchParams(await request.text());
      const id = params.get('code');
      if (!['alpha', 'beta', 'outsider'].includes(id)) return Response.json({}, { status: 400 });
      return Response.json({ access_token: 'mock-google-' + id, scope: 'openid email https://www.googleapis.com/auth/calendar.events', refresh_token: 'mock-refresh-' + id, expires_in: 3600 });
    }

    const account = /^Bearer mock-google-(alpha|beta|outsider)$/.exec(access)?.[1];
    if (!account) return Response.json({}, { status: 401 });
    if (url.origin === 'https://openidconnect.googleapis.com' && url.pathname === '/v1/userinfo') {
      return Response.json({ email: accountEmail(account), email_verified: true });
    }

    const route = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(url.pathname);
    if (url.origin !== 'https://www.googleapis.com' || !route) return new Response(null, { status: 501 });
    if (calendarAuthFailure === 403) return Response.json({error:{details:[{reason:'ACCESS_TOKEN_SCOPE_INSUFFICIENT'}],message:'private diagnostic'}}, {status:403});
    if (calendarAuthFailure) return new Response(null, { status: 401 });
    const calendar = eventsFor(account, decodeURIComponent(route[1]));
    const id = route[2] ? decodeURIComponent(route[2]) : null;
    if (method === 'GET' && id) {
      return calendar.has(id) ? Response.json(calendar.get(id)) : new Response(null, { status: 404 });
    }
    if (method === 'GET') {
      const from = url.searchParams.get('timeMin'), to = url.searchParams.get('timeMax');
      const query = url.searchParams.get('q') ?? '';
      const items = [...calendar.values()]
        .flatMap((event) => expanded(event, from, to))
        .filter(event => Date.parse(instant(event.start)) < Date.parse(to) &&
          Date.parse(instant(event.end)) > Date.parse(from) && event.summary.includes(query))
        .sort((a, b) => instant(a.start).localeCompare(instant(b.start)));
      return Response.json({ items });
    }
    if (url.searchParams.get('sendUpdates') !== 'none') return new Response(null, { status: 400 });
    if (method === 'POST' && !id) {
      const event = { ...(await request.json()), id: 'event-' + nextId++ };
      calendar.set(event.id, event);
      return Response.json(event);
    }
    if (!id || !calendar.has(id)) return new Response(null, { status: 404 });
    if (method === 'PATCH') {
      const event = { ...calendar.get(id), ...(await request.json()) };
      calendar.set(id, event);
      return Response.json(event);
    }
    if (method === 'DELETE') {
      calendar.delete(id);
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 405 });
  }
  return {
    outboundService, requests, eventsFor, accountEmail,
    writes: () => requests.filter(({ origin, method }) => origin === 'https://www.googleapis.com' && method !== 'GET'),
    rejectCalendar: (status = 401) => { calendarAuthFailure = status; },
  };
}
