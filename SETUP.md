# Going live

Do these in order. Nothing is public until step 5.

1. **Get the Airbnb calendar addresses.** In each Airbnb listing's calendar settings, under connected calendars, copy the export link (it ends in `.ics`).
2. **Create the script.** Signed in as the cabin's Google account, make a spreadsheet called "Cabin Dreams bookings". Open Extensions > Apps Script and paste in `Code.gs` and `appsscript.json` (turn on showing the manifest in Project Settings).
   - In Project Settings > Script properties, add `AIRBNB_MAIN_ICS` (6 guests) and `AIRBNB_BOTH_ICS` (both cabins, 10 guests). Add `AIRBNB_GUEST_ICS` while the old guest cabin listing still exists, and `VRBO_MAIN_ICS` and `VRBO_BOTH_ICS` if Vrbo is used.
   - Run `setup` once and approve the permissions.
   - Deploy as a web app that runs as you, with access for anyone. Copy its address.
3. **Connect the direct bookings calendar to Airbnb.** In Google Calendar, open the settings of "Cabin Dreams direct bookings" and copy the secret address in iCal format. Import it into both Airbnb listings, 6 guests and 10 guests.
4. **Test.** Put the web app address in `site/config.js`, open the site locally, send a request, confirm that Airbnb blocks the week after a refresh, then decline it.
5. **Publish.** Publish `site/` with GitHub Pages and point the domain at it. Keep the WordPress site until the new one is checked.

While the Airbnb listing is set to "Dates unavailable by default", its calendar may report every week as blocked, and the site would then show them as booked. Open the dates on Airbnb first.
