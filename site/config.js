// Paste the Apps Script web app address into bookingUrl to turn on real bookings.
// While it is empty the site can't check the calendars, so the form writes an email instead.
window.CABIN = {
  bookingUrl: 'https://script.google.com/macros/s/AKfycbzXsGgxZkgAwXdYhFDOhxiLMoyg_Vb19n0_EdLel5DmJzuUG6jLFPIWvIDJCb0zMaq8rg/exec',
  email: 'cabindreams19@gmail.com',
  firstWeek: '2027-07-01',
  weekCount: 9,
  // Closed weeks that show "Reserved" instead of "Booked", by start date.
  reservedWeeks: ['2027-08-05'],
  weeklyPrice: 3399,
  guestCabinPrice: 1100,
  maxGuests: 6,
  guestCabinGuests: 4
};
