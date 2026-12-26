// Paste the Apps Script web app address into bookingUrl to turn on real bookings.
// While it is empty the site can't check the calendars, so the form writes an email instead.
window.CABIN = {
  bookingUrl: 'https://script.google.com/macros/s/AKfycbzXsGgxZkgAwXdYhFDOhxiLMoyg_Vb19n0_EdLel5DmJzuUG6jLFPIWvIDJCb0zMaq8rg/exec',
  email: 'cabindreams19@gmail.com',
  firstWeek: '2027-07-01',
  weekCount: 9,
  weeklyPrice: 3600,
  guestCabinPrice: 1200,
  fridayPrice: 3400, // 6 nights, Friday to Thursday
  fridayGuestCabinPrice: 1200,
  maxGuests: 6,
  guestCabinGuests: 4
};
