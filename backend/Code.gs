/**
 * Cabin Dreams bookings.
 * Runs in the cabin's Google account, bound to the "Cabin Dreams bookings" spreadsheet.
 * Airbnb and Vrbo calendars are read live. Direct bookings go into one Google Calendar,
 * which Airbnb and Vrbo import. See SETUP.md.
 */

const SETTINGS = {
  ownerEmails: ['cabindreams19@gmail.com'],
  siteUrl: 'https://cabindreams.online/',
  calendarName: 'Cabin Dreams direct bookings',
  sheetName: 'Bookings',
  holdHours: 48,
  // thursday is 7 nights, friday is 6 nights. Both leave on Thursday.
  prices: { thursday: { main: 3399, both: 4499 }, friday: { main: 3399, both: 4499 } },
  returningPrices: { thursday: { main: 3000, both: 4000 }, friday: { main: 3000, both: 4000 } },
  maxGuests: 6,
  guestCabinGuests: 4,
  firstWeek: '2027-07-01', // a Thursday
  weekCount: 9,            // the last checkout is 2027-09-02
  maxOpenRequests: 6       // stops someone blocking the whole summer with fake requests
};

const COLUMNS = ['id', 'status', 'created', 'start', 'end', 'guestCabin', 'total', 'name',
  'email', 'phone', 'guests', 'message', 'eventId', 'warned'];

/* ---------- Dates and calendars (no Google services) ---------- */

function addDays(iso, n) {
  const p = iso.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

function seasonWeeks(s) {
  const weeks = [];
  for (let i = 0; i < s.weekCount; i++) {
    const start = addDays(s.firstWeek, i * 7);
    weeks.push({ start: start, end: addDays(start, 7) });
  }
  return weeks;
}

/** Reads the events of an .ics file. An end date is the checkout day, so it is not a booked night. */
function parseIcs(text) {
  if (!/BEGIN:VCALENDAR/.test(text) || !/END:VCALENDAR/.test(text)) {
    throw new Error('The calendar did not load properly.');
  }
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let e = null;
  lines.forEach(function (line) {
    if (line === 'BEGIN:VEVENT') { e = { summary: '' }; return; }
    if (line === 'END:VEVENT') {
      if (e && e.start && !e.cancelled) {
        if (!e.end || e.end <= e.start) e.end = addDays(e.start, 1);
        events.push({ start: e.start, end: e.end, summary: e.summary });
      }
      e = null;
      return;
    }
    if (!e) return;
    const m = line.match(/^([A-Z-]+)[^:]*:(.*)$/);
    if (!m) return;
    const day = m[2].replace(/^(\d{4})(\d{2})(\d{2}).*$/, '$1-$2-$3');
    if (m[1] === 'DTSTART') e.start = day;
    if (m[1] === 'DTEND') e.end = day;
    if (m[1] === 'SUMMARY') e.summary = m[2];
    if (m[1] === 'STATUS' && m[2] === 'CANCELLED') e.cancelled = true;
  });
  return events;
}

function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

/** A real booking, not a blocked date. Airbnb and Vrbo both start these with "Reserved". */
function isReservation(event) {
  return /^reserved/i.test(event.summary);
}

/** Checks a request from the website. Returns clean values or throws a message for the guest. */
function cleanRequest(raw, s) {
  const text = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max); };
  const week = seasonWeeks(s).filter(function (w) { return w.start === raw.start; })[0];
  if (!week) throw new Error('Please choose one of the weeks on the page.');
  const guestCabin = raw.guestCabin === true;
  const friday = raw.arrive === 'friday';
  const guests = Number(raw.guests);
  const limit = s.maxGuests + (guestCabin ? s.guestCabinGuests : 0);
  if (!Number.isInteger(guests) || guests < 1 || guests > limit) {
    throw new Error(guestCabin ? 'We can host up to ' + limit + ' guests in both cabins.'
      : 'The main cabin takes up to ' + limit + ' guests. Please choose both cabins for a larger group.');
  }
  const name = text(raw.name, 100).replace(/[\r\n]+/g, ' ');
  const email = text(raw.email, 150);
  if (!name) throw new Error('Please enter your name.');
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) {
    throw new Error('Please check your email address.');
  }
  return {
    start: friday ? addDays(week.start, 1) : week.start, end: week.end, guestCabin: guestCabin, guests: guests,
    name: name, email: email, phone: text(raw.phone, 40), message: text(raw.message, 1500),
    total: s.prices[friday ? 'friday' : 'thursday'][guestCabin ? 'both' : 'main']
  };
}

function isActive(b) {
  return b.status === 'requested' || b.status === 'confirmed';
}

function esc(v) {
  return String(v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
}

/* ---------- Web app ---------- */

function doGet() {
  return json(function () { return { ok: true, fridays: true, prices: SETTINGS.prices, weeks: getAvailability() }; });
}

function doPost(e) {
  return json(function () {
    const raw = JSON.parse(e.postData.contents);
    if (raw.website) return { ok: true }; // hidden field that only bots fill in
    if (raw.review) {
      const note = raw.answer ? decide(raw.review, raw.key, raw.answer) : '';
      return reviewInfo(raw.review, raw.key, note);
    }
    return requestBooking(raw);
  });
}

function json(work) {
  let result;
  try {
    result = work();
  } catch (err) {
    console.error(err);
    result = { ok: false, error: err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function getAvailability() {
  const cache = CacheService.getScriptCache();
  const saved = cache.get('weeks');
  if (saved) return JSON.parse(saved);
  const outside = loadOutsideCalendars();
  const all = readBookings();
  const bookings = all.filter(isActive);
  const blocks = ownerBlocks(all);
  const weeks = seasonWeeks(SETTINGS).map(function (w) {
    return {
      start: w.start,
      end: w.end,
      open: !outside.main.concat(bookings, blocks).some(function (x) { return overlaps(w, x); }),
      guestCabin: !outside.guest.concat(blocks).some(function (x) { return overlaps(w, x); })
    };
  });
  cache.put('weeks', JSON.stringify(weeks), 300);
  return weeks;
}

/**
 * Loads the calendars that other sites publish. If one can't be read this throws,
 * so the site never offers a week it could not check.
 */
function loadOutsideCalendars() {
  const props = PropertiesService.getScriptProperties();
  const load = function (names, required) {
    let events = [];
    names.forEach(function (name) {
      const url = props.getProperty(name);
      if (!url) {
        if (required.indexOf(name) >= 0) throw new Error('The booking calendar is not set up yet.');
        return;
      }
      const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) {
        throw new Error('We could not check the calendar just now. Please try again in a few minutes.');
      }
      events = events.concat(parseIcs(res.getContentText()));
    });
    return events;
  };
  // A reservation of the listing for both cabins also takes the main cabin. A block on it
  // only means the two can't be rented together.
  const both = load(['AIRBNB_BOTH_ICS', 'VRBO_BOTH_ICS'], ['AIRBNB_BOTH_ICS']);
  return {
    main: load(['AIRBNB_MAIN_ICS', 'VRBO_MAIN_ICS'], ['AIRBNB_MAIN_ICS']).concat(both.filter(isReservation)),
    guest: load(['AIRBNB_GUEST_ICS', 'VRBO_GUEST_ICS'], []).filter(isReservation).concat(both)
  };
}

function requestBooking(raw) {
  const r = cleanRequest(raw, SETTINGS);
  return withLock(function () {
    const all = readBookings();
    const active = all.filter(isActive);
    const waiting = active.filter(function (b) { return b.status === 'requested'; });
    if (waiting.length >= SETTINGS.maxOpenRequests ||
        waiting.some(function (b) { return b.email.toLowerCase() === r.email.toLowerCase(); })) {
      throw new Error('We already have a request waiting for a reply. Please email us at ' +
        SETTINGS.ownerEmails[0] + '.');
    }
    const outside = loadOutsideCalendars();
    if (outside.main.concat(active, ownerBlocks(all)).some(function (x) { return overlaps(r, x); })) {
      CacheService.getScriptCache().remove('weeks');
      throw new Error('Sorry, that week has just been taken. Please choose another.');
    }
    if (r.guestCabin && outside.guest.some(function (x) { return overlaps(r, x); })) {
      throw new Error('Sorry, the guest cabin is taken that week. The main cabin is still open.');
    }

    r.id = Utilities.getUuid();
    r.status = 'requested';
    r.created = new Date().toISOString();
    r.warned = '';
    // The title goes to Airbnb and Vrbo, so it holds no guest details.
    r.eventId = getCalendar().createAllDayEvent('Cabin Dreams direct booking',
      localDate(r.start), localDate(r.end)).getId();
    addBooking(r);
    CacheService.getScriptCache().remove('weeks');

    emailOwners('Booking request: ' + weekText(r) + ', ' + r.name,
      '<p><b>' + esc(r.name) + '</b> asked for <b>' + weekText(r) + '</b>.</p>' + detailsHtml(r) + '<p>' + returningText(r) + '.</p>' +
      '<p><a href="' + reviewUrl(r) + '">Review this request</a> to confirm or decline it. ' +
      'The week is held for ' + SETTINGS.holdHours + ' hours.</p>' +
      '<p>Airbnb can take 4 hours or more to pick up the hold. To close the gap now, open the calendar ' +
      'of <b>both</b> Airbnb listings, find "Website direct bookings" and press Refresh.</p>', r.email);
    emailGuest(r, 'We got your request for ' + weekText(r),
      '<p>Hi ' + esc(r.name) + ',</p><p>Thanks for asking about Cabin Dreams. We are holding ' +
      weekText(r) + ' for you and will reply within ' + SETTINGS.holdHours +
      ' hours. Your booking is not confirmed until you hear from us.</p>' + detailsHtml(r));
    return { ok: true };
  });
}

/**
 * Events the owners put in the direct bookings calendar by hand close both cabins. The script's
 * own holds are left out, because the sheet covers them.
 */
function ownerBlocks(bookings) {
  const ours = bookings.map(function (b) { return b.eventId; });
  const day = function (date) { return Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM-dd'); };
  const weeks = seasonWeeks(SETTINGS);
  return getCalendar()
    .getEvents(localDate(weeks[0].start), localDate(weeks[weeks.length - 1].end))
    .filter(function (e) { return ours.indexOf(e.getId()) < 0; })
    .map(function (e) {
      if (e.isAllDayEvent()) return { start: day(e.getAllDayStartDate()), end: day(e.getAllDayEndDate()) };
      // A timed event takes every night it touches. One ending at midnight stops the day before.
      const last = new Date(Math.max(e.getEndTime().getTime() - 1, e.getStartTime().getTime()));
      return { start: day(e.getStartTime()), end: addDays(day(last), 1) };
    });
}

/* ---------- Owner's review page ---------- */

function reviewKey(id) {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('REVIEW_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('REVIEW_SECRET', secret);
  }
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(id, secret));
}

function reviewUrl(b) {
  // The site's own page, because Google's web app pages fail for people signed in to two accounts.
  // The part after # is not sent to the web server.
  return SETTINGS.siteUrl + 'review.html#' + b.id + '/' + encodeURIComponent(reviewKey(b.id));
}

function findBooking(id, key) {
  const b = key === reviewKey(String(id)) &&
    readBookings().filter(function (x) { return x.id === id; })[0];
  if (!b) throw new Error('This link is not valid.');
  return b;
}

function reviewInfo(id, key, note) {
  const b = findBooking(id, key);
  return {
    ok: true, note: note, status: b.status, week: weekText(b), name: b.name, email: b.email,
    phone: b.phone, guests: b.guests, cabins: b.guestCabin ? 'Main cabin and guest cabin' : 'Main cabin only',
    total: '$' + Number(b.total).toLocaleString('en-CA') + ' CAD (' + returningText(b) + ')', message: b.message
  };
}

/** Runs when an owner presses a button on the review page. */
function decide(id, key, answer) {
  if (answer !== 'confirmed' && answer !== 'declined') throw new Error('Unknown answer.');
  return withLock(function () {
    const b = findBooking(id, key);
    if (b.status !== 'requested') return 'This request is already ' + b.status + '.';
    if (answer === 'confirmed') {
      if (hasOutsideReservation(b, loadOutsideCalendars())) {
        return 'Not confirmed: Airbnb or Vrbo now has a reservation for these dates. ' +
          'Decline this request, or cancel the other booking first.';
      }
      updateBooking(b.id, { status: 'confirmed' });
      emailGuest(b, 'Your week at Cabin Dreams is confirmed: ' + weekText(b),
        '<p>Hi ' + esc(b.name) + ',</p><p>Your booking is confirmed for <b>' + weekText(b) +
        '</b>. Check-in is from 4 PM and checkout is by 11 AM.</p>' + detailsHtml(b) +
        '<p>We will email you separately with how to pay by Interac e-Transfer. ' +
        'If you have a returning guest or referral discount, we will take it off there.</p>');
      return 'Confirmed. ' + b.name + ' has been emailed. Now send them the payment details.';
    }
    closeBooking(b, 'declined');
    emailGuest(b, 'Your request for ' + weekText(b),
      '<p>Hi ' + esc(b.name) + ',</p><p>Sorry, we can\'t host you for ' + weekText(b) +
      '. Reply to this email if other dates would work.</p>');
    return 'Declined. ' + b.name + ' has been emailed and the week is open again.';
  });
}

/**
 * After a hold reaches Airbnb, Airbnb sends it back as "Not available". Only real
 * reservations count here, or every request would clash with itself.
 */
function hasOutsideReservation(b, outside) {
  const list = outside.main.concat(b.guestCabin ? outside.guest : []);
  return list.filter(isReservation).some(function (x) { return overlaps(b, x); });
}

/* ---------- Runs every 15 minutes ---------- */

function checkBookings() {
  withLock(function () {
    const now = Date.now();
    readBookings().forEach(function (b) {
      if (b.status !== 'requested') return;
      if (now - Date.parse(b.created) < SETTINGS.holdHours * 3600 * 1000) return;
      closeBooking(b, 'expired');
      emailOwners('Request expired: ' + weekText(b) + ', ' + b.name,
        '<p>Nobody answered this request in ' + SETTINGS.holdHours + ' hours, so the week is open again. ' +
        esc(b.name) + ' was told.</p>' + detailsHtml(b), b.email);
      emailGuest(b, 'Your request for ' + weekText(b),
        '<p>Hi ' + esc(b.name) + ',</p><p>Sorry, we could not confirm ' + weekText(b) +
        ' in time, so the hold has ended. Reply to this email if you would still like to come.</p>');
    });
    const outside = loadOutsideCalendars();
    readBookings().filter(isActive).forEach(function (b) {
      if (b.warned || !hasOutsideReservation(b, outside)) return;
      emailOwners('DOUBLE BOOKING: ' + weekText(b),
        '<p>Airbnb or Vrbo has a reservation that overlaps the direct booking for <b>' + esc(b.name) +
        '</b>. Please sort this out today.</p>' + detailsHtml(b), b.email);
      updateBooking(b.id, { warned: new Date().toISOString() });
    });
  });
}

/* ---------- Storage and email ---------- */

function withLock(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const result = work();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function getSheet() {
  return SpreadsheetApp.getActive().getSheetByName(SETTINGS.sheetName);
}

function getCalendar() {
  return CalendarApp.getCalendarById(PropertiesService.getScriptProperties().getProperty('CALENDAR_ID'));
}

function readBookings() {
  return getSheet().getDataRange().getValues().slice(1).map(function (row) {
    const b = {};
    COLUMNS.forEach(function (c, i) { b[c] = row[i]; });
    b.guestCabin = b.guestCabin === 'yes';
    return b;
  });
}

function addBooking(b) {
  const sheet = getSheet();
  const row = COLUMNS.map(function (c) {
    if (c === 'guestCabin') return b.guestCabin ? 'yes' : 'no';
    return String(b[c]).replace(/^=/, "'="); // a guest can't enter a formula
  });
  // Plain text format, so dates stay as typed.
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, COLUMNS.length).setNumberFormat('@').setValues([row]);
}

function updateBooking(id, changes) {
  const sheet = getSheet();
  const ids = sheet.getDataRange().getValues().map(function (row) { return row[0]; });
  const row = ids.indexOf(id) + 1;
  Object.keys(changes).forEach(function (c) {
    sheet.getRange(row, COLUMNS.indexOf(c) + 1).setValue(changes[c]);
  });
  CacheService.getScriptCache().remove('weeks');
}

function closeBooking(b, status) {
  const event = getCalendar().getEventById(b.eventId);
  if (event) event.deleteEvent();
  updateBooking(b.id, { status: status });
}

function localDate(iso) {
  const p = iso.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function weekText(b) {
  const f = function (iso) { return Utilities.formatDate(localDate(iso), Session.getScriptTimeZone(), 'MMMM d'); };
  return f(b.start) + ' to ' + f(b.end) + ', ' + b.start.slice(0, 4);
}

function detailsHtml(b) {
  return '<ul><li>Main cabin' + (b.guestCabin ? ' and guest cabin' : ' only') + '</li><li>Total: $' +
    Number(b.total).toLocaleString('en-CA') + ' CAD</li><li>Guests: ' + esc(b.guests) + '</li>' +
     (b.message ? '<li>Message: ' + esc(b.message) + '</li>' : '') + '</ul>';
}

/** The discount is the owners' call, so only they see it. The guest names who referred them in the message. */
function returningText(b) {
  const nights = b.start === addDays(b.end, -6) ? 'friday' : 'thursday';
  return 'For a returning or referred guest: $' +
    SETTINGS.returningPrices[nights][b.guestCabin ? 'both' : 'main'].toLocaleString('en-CA') + ' CAD';
}

function emailOwners(subject, html, replyTo) {
  MailApp.sendEmail({ to: SETTINGS.ownerEmails.join(','), subject: subject, htmlBody: html,
    replyTo: replyTo, name: 'Cabin Dreams website' });
}

function emailGuest(b, subject, html) {
  MailApp.sendEmail({ to: b.email, subject: subject, htmlBody: html,
    replyTo: SETTINGS.ownerEmails[0], name: 'Cabin Dreams' });
}

/* ---------- Run once, by hand ---------- */

function setup() {
  const book = SpreadsheetApp.getActive();
  if (!getSheet()) {
    const sheet = book.insertSheet(SETTINGS.sheetName);
    sheet.appendRow(COLUMNS);
    sheet.setFrozenRows(1);
  }
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('CALENDAR_ID')) {
    props.setProperty('CALENDAR_ID', CalendarApp.createCalendar(SETTINGS.calendarName).getId());
  }
  const running = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'checkBookings';
  });
  if (!running) ScriptApp.newTrigger('checkBookings').timeBased().everyMinutes(15).create();
}
