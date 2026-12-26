// Runs the real Code.gs with stand-ins for Google's services: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../backend/Code.gs'), 'utf8');
const ics = events => ['BEGIN:VCALENDAR', ...events.flatMap(([start, end, summary]) => [
  'BEGIN:VEVENT', `DTSTART;VALUE=DATE:${start.replaceAll('-', '')}`,
  `DTEND;VALUE=DATE:${end.replaceAll('-', '')}`, `SUMMARY:${summary}`, 'END:VEVENT'
]), 'END:VCALENDAR'].join('\r\n');

function makeApp() {
  const feeds = { main: ics([]), guest: ics([]), both: ics([]) };
  const props = { AIRBNB_MAIN_ICS: 'main', AIRBNB_GUEST_ICS: 'guest', AIRBNB_BOTH_ICS: 'both', CALENDAR_ID: 'cal' };
  const cache = {}, events = {}, mail = [];
  const rows = [];
  let n = 0;
  const range = (r, c) => {
    const api = {
      setNumberFormat: () => api,
      setValues: v => { rows[r - 1] = v[0].slice(); },
      setValue: v => { rows[r - 1][c - 1] = v; }
    };
    return api;
  };
  const sheet = { getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }), getLastRow: () => rows.length, getRange: range };
  const ctx = vm.createContext({
    console: { error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    UrlFetchApp: { fetch: url => ({ getResponseCode: () => feeds[url] === null ? 503 : 200, getContentText: () => feeds[url] }) },
    CalendarApp: { getCalendarById: () => ({
      createAllDayEvent: (title, start, end) => { const id = 'e' + ++n; events[id] = { title, start, end }; return { getId: () => id }; },
      getEventById: id => events[id] && { deleteEvent: () => { delete events[id]; } },
      getEvents: (from, to) => Object.entries(events).filter(([, e]) => e.start < to && from < e.end).map(([id, e]) => ({
        getId: () => id, isAllDayEvent: () => !e.timed,
        getAllDayStartDate: () => e.start, getAllDayEndDate: () => e.end,
        getStartTime: () => e.start, getEndTime: () => e.end
      }))
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { flush() {}, getActive: () => ({ getSheetByName: () => sheet }) },
    MailApp: { sendEmail: m => mail.push(m) },
    Session: { getScriptTimeZone: () => 'America/Winnipeg' },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (v, k) => crypto.createHmac('sha256', k).update(v).digest(),
      base64EncodeWebSafe: b => b.toString('base64url'),
      formatDate: (d, zone, format) => d.toLocaleDateString('en-CA', format === 'yyyy-MM-dd'
        ? { year: 'numeric', month: '2-digit', day: '2-digit' } : { month: 'long', day: 'numeric' })
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => JSON.parse(t) }) }
  });
  vm.runInContext(code, ctx);
  rows.push(vm.runInContext('COLUMNS.slice()', ctx));
  const app = {
    ctx, feeds, events, mail, rows,
    weeks: () => { delete cache.weeks; return ctx.doGet({}); },
    ask: extra => ctx.doPost({ postData: { contents: JSON.stringify({ start: '2027-07-08', guests: 4, name: 'Sam', email: 'sam@example.com', ...extra }) } }),
    status: i => rows[i][1],
    answer: (i, a) => ctx.decide(rows[i][0], ctx.reviewKey(rows[i][0]), a)
  };
  return app;
}

test('offers nine Thursday weeks ending September 2', () => {
  const { weeks } = makeApp().weeks();
  assert.equal(weeks.length, 9);
  assert.ok(weeks.every(w => new Date(w.start).getUTCDay() === 4 && w.open));
  assert.equal(weeks[8].end, '2027-09-02');
});

test('an Airbnb booking closes its week only, and checkout day stays free', () => {
  const app = makeApp();
  app.feeds.main = ics([['2027-07-08', '2027-07-15', 'Reserved']]);
  assert.deepEqual(Array.from(app.weeks().weeks, w => w.open).slice(0, 4), [true, false, true, true]);
  assert.equal(app.ask().ok, false);
  assert.equal(app.rows.length, 1);
});

test('dates blocked by hand on Airbnb are closed too', () => {
  const app = makeApp();
  app.feeds.main = ics([['2027-07-10', '2027-07-11', 'Airbnb (Not available)']]);
  assert.equal(app.weeks().weeks[1].open, false);
});

test('a request holds the week, blocks a second guest and sends no guest name to Airbnb', () => {
  const app = makeApp();
  assert.equal(app.ask({ guestCabin: true, guests: 10 }).ok, true);
  assert.equal(app.weeks().weeks[1].open, false);
  assert.equal(app.ask({ email: 'kim@example.com' }).ok, false);
  const [event] = Object.values(app.events);
  assert.equal(event.title, 'Cabin Dreams direct booking');
  assert.equal(event.end.getDate(), 15);
  assert.equal(app.rows[1][6], '4800');
  assert.equal(app.mail.length, 2);
});

test('confirming works after Airbnb echoes our own hold back', () => {
  const app = makeApp();
  app.ask();
  app.feeds.main = ics([['2027-07-08', '2027-07-15', 'Airbnb (Not available)']]);
  assert.match(app.answer(1, 'confirmed'), /^Confirmed/);
  assert.equal(app.status(1), 'confirmed');
});

test('confirming is refused if Airbnb took a booking meanwhile', () => {
  const app = makeApp();
  app.ask();
  app.feeds.main = ics([['2027-07-08', '2027-07-15', 'Reserved']]);
  assert.match(app.answer(1, 'confirmed'), /^Not confirmed/);
  assert.equal(app.status(1), 'requested');
});

test('declining opens the week again', () => {
  const app = makeApp();
  app.ask();
  app.answer(1, 'declined');
  assert.equal(Object.keys(app.events).length, 0);
  assert.equal(app.weeks().weeks[1].open, true);
});

test('a hold ends after 48 hours', () => {
  const app = makeApp();
  app.ask();
  app.rows[1][2] = new Date(Date.now() - 47 * 36e5).toISOString();
  app.ctx.checkBookings();
  assert.equal(app.status(1), 'requested');
  app.rows[1][2] = new Date(Date.now() - 49 * 36e5).toISOString();
  app.ctx.checkBookings();
  assert.equal(app.status(1), 'expired');
  assert.equal(app.weeks().weeks[1].open, true);
});

test('a double booking warns the owners once', () => {
  const app = makeApp();
  app.ask();
  app.answer(1, 'confirmed');
  app.feeds.main = ics([['2027-07-10', '2027-07-12', 'Reserved']]);
  app.ctx.checkBookings();
  app.ctx.checkBookings();
  assert.equal(app.mail.filter(m => m.subject.startsWith('DOUBLE BOOKING')).length, 1);
});

test('nothing is offered when Airbnb cannot be read', () => {
  for (const bad of [null, '<html>Sign in</html>']) {
    const app = makeApp();
    app.feeds.main = bad;
    assert.equal(app.weeks().ok, false);
    assert.equal(app.ask().ok, false);
  }
});

test('the guest cabin ignores host blocks but not reservations', () => {
  const app = makeApp();
  app.feeds.guest = ics([['2027-07-01', '2027-09-01', 'Airbnb (Not available)']]);
  assert.equal(app.weeks().weeks[1].guestCabin, true);
  app.feeds.guest = ics([['2027-07-08', '2027-07-15', 'Reserved']]);
  assert.equal(app.weeks().weeks[1].guestCabin, false);
  assert.equal(app.ask({ guestCabin: true }).ok, false);
  assert.equal(app.ask().ok, true);
});

test('a booking of the 10-guest listing closes the week, and a block on it only stops both cabins', () => {
  const app = makeApp();
  app.feeds.both = ics([['2027-07-08', '2027-07-15', 'Airbnb (Not available)']]);
  assert.equal(app.weeks().weeks[1].open, true);
  assert.equal(app.weeks().weeks[1].guestCabin, false);
  assert.equal(app.ask({ guestCabin: true }).ok, false);
  assert.equal(app.ask().ok, true);
  app.feeds.both = ics([['2027-07-08', '2027-07-15', 'Reserved']]);
  assert.match(app.answer(1, 'confirmed'), /^Not confirmed/);
  assert.equal(app.weeks().weeks[1].guestCabin, false);
});

test('bad requests are refused', () => {
  const app = makeApp();
  for (const bad of [{ start: '2027-07-09' }, { guests: 7 }, { guests: 0 }, { name: ' ' }, { email: 'a@b.ca,c@d.ca' }]) {
    assert.equal(app.ask(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(app.mail.length, 0);
});

test('guest text cannot become a formula or HTML, and review links need the right key', () => {
  const app = makeApp();
  app.ask({ name: '=1+1', message: '<img src=x>' });
  assert.equal(app.rows[1][7], "'=1+1");
  assert.ok(app.mail.every(m => !m.htmlBody.includes('<img')));
  assert.throws(() => app.ctx.decide(app.rows[1][0], 'wrong', 'confirmed'), /not valid/);
});

test('the emailed review link shows the request and takes an answer', () => {
  const app = makeApp();
  app.ask({ guestCabin: true, guests: 9 });
  const link = app.mail[0].htmlBody.match(/review\.html#([^"]+)"/)[1];
  const [review, key] = link.split('/').map(decodeURIComponent);
  const post = body => app.ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  const shown = post({ review, key });
  assert.equal(shown.status, 'requested');
  assert.equal(shown.total, '$4,800 CAD (For a returning or referred guest: $4,500 CAD)');
  assert.equal(app.status(1), 'requested');
  assert.equal(post({ review, key: 'wrong', answer: 'confirmed' }).ok, false);
  assert.equal(app.status(1), 'requested');
  assert.equal(post({ review, key, answer: 'confirmed' }).status, 'confirmed');
  assert.equal(app.status(1), 'confirmed');
});

test('a Friday arrival is six nights at the six-night price and takes the whole week', () => {
  const app = makeApp();
  assert.equal(app.ask({ arrive: 'friday', guestCabin: true, guests: 9 }).ok, true);
  assert.deepEqual(Array.from(app.rows[1]).slice(3, 7), ['2027-07-09', '2027-07-15', 'yes', '4600']);
  assert.equal(app.weeks().weeks[1].open, false);
  assert.equal(app.weeks().weeks[0].open, true);
  assert.match(app.mail[0].subject, /July 9 to July 15/);
  assert.equal(app.ask({ start: '2027-07-22', arrive: 'friday', email: 'kim@example.com' }).ok, true);
  assert.equal(app.rows[2][6], '3400');
});

test('only the owners see the returning guest price', () => {
  const app = makeApp();
  app.ask({ guestCabin: true, guests: 8, arrive: 'friday' });
  assert.match(app.mail[0].htmlBody, /returning or referred guest: \$4,300 CAD/);
  assert.doesNotMatch(app.mail[1].htmlBody, /4,300/);
  assert.match(app.mail[1].htmlBody, /\$4,600 CAD/);
});

test('an event the owners add to the calendar closes both cabins for that week only', () => {
  const app = makeApp();
  app.events.own = { start: new Date(2027, 6, 10), end: new Date(2027, 6, 11) };
  assert.equal(app.weeks().weeks[1].open, false);
  assert.equal(app.weeks().weeks[1].guestCabin, false);
  assert.equal(app.weeks().weeks[0].open, true);
  assert.equal(app.weeks().weeks[2].open, true);
  assert.equal(app.ask().ok, false);
  delete app.events.own;
  assert.equal(app.weeks().weeks[1].open, true);
});

test('a timed event takes the nights it touches', () => {
  const app = makeApp();
  app.events.own = { timed: true, start: new Date(2027, 6, 14, 18), end: new Date(2027, 6, 15, 0) };
  assert.equal(app.weeks().weeks[1].open, false);
  assert.equal(app.weeks().weeks[2].open, true);
  app.events.own.end = new Date(2027, 6, 15, 10);
  assert.equal(app.weeks().weeks[2].open, false);
});

test('the script\'s own hold does not block confirming or warn of a double booking', () => {
  const app = makeApp();
  assert.equal(app.ask().ok, true);
  assert.match(app.answer(1, 'confirmed'), /^Confirmed/);
  app.ctx.checkBookings();
  assert.equal(app.mail.some(m => /DOUBLE/.test(m.subject)), false);
});
