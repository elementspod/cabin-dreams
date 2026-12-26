# Cabin Dreams website

A one-page site that takes direct booking requests, with availability kept in step with Airbnb and Vrbo.

- `site/` is the website. It has no build step. The weeks are in `site/config.js`. Its prices are only a fallback: the site shows the prices the script sends.
- `backend/` is a Google Apps Script that runs in the cabin's Google account. Prices and weeks are at the top of `Code.gs`. The weeks must match `site/config.js`.
- `SETUP.md` covers connecting the calendars.

`bookingUrl` in `site/config.js` is the script's web app address. If it is empty, the form writes an email to the owners and shows no availability.

Owners confirm or decline on `site/review.html`, from the link in the booking email. If the site's address changes, update `siteUrl` in `backend/Code.gs`. After any change to `Code.gs`, paste it into the script, then use Deploy > Manage deployments > Edit > New version, which keeps the same address. Pushing to `main` publishes `site/` through GitHub Pages.

Run the tests with `node --test test/*.test.js`.

## Blocking dates yourselves

Add an event to the "Cabin Dreams direct bookings" Google Calendar. It closes both cabins for those nights on the website and, once they import it, on Airbnb.

## Returning and referred guests

There are no codes or online payments. A guest can write who they are or who referred them, which arrives at the top of their message. The owners' email and review page show the discounted total (`returningPrices` in `Code.gs`), and the owners take the discount off when they send the payment details.

## How the calendars stay in step

1. The site asks the script for open weeks. The script reads the Airbnb (and Vrbo) calendars live, with a 5-minute cache.
2. A request checks those calendars again, then puts a 48-hour hold in the "Cabin Dreams direct bookings" Google Calendar.
3. Airbnb and Vrbo import that calendar and block the dates. This can take Airbnb 4 hours or more.
4. The owners get an email with a link to confirm or decline. Confirming checks Airbnb and Vrbo once more.
5. Every 15 minutes the script ends old holds and emails the owners if a direct booking overlaps an Airbnb or Vrbo reservation.

**Remaining gap:** until Airbnb imports a new hold, someone could still book that week there. Pressing Refresh on the connected calendar of both Airbnb listings after each request closes the gap.

Never commit the calendar addresses. Anyone who has one can read that calendar.
