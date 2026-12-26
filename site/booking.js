{
  const cfg = window.CABIN;
  const byEmail = !cfg.bookingUrl;
  const $ = id => document.getElementById(id);
  const money = n => '$' + n.toLocaleString('en-CA');
  let weeks = [];
  let prices = {
    thursday: { main: cfg.weeklyPrice, both: cfg.weeklyPrice + cfg.guestCabinPrice },
    friday: { main: cfg.fridayPrice, both: cfg.fridayPrice + cfg.fridayGuestCabinPrice }
  };

  // Dates are calendar days, so all date maths stays in UTC.
  const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
  const day = iso => new Date(iso).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', timeZone: 'UTC' });

  function allWeeks() {
    return Array.from({ length: cfg.weekCount }, (_, i) => {
      const start = addDays(cfg.firstWeek, i * 7);
      return { start, end: addDays(start, 7), open: true, guestCabin: true };
    });
  }

  async function loadWeeks() {
    if (byEmail) return allWeeks();
    const res = await fetch(cfg.bookingUrl);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    $('arrive').hidden = !data.fridays; // an older booking script only takes Thursdays
    if (data.fridays) $('weeks-title').textContent = 'Summer 2027, checkout on Thursday';
    if (data.prices) prices = data.prices;
    for (const el of document.querySelectorAll('[data-price]')) el.textContent = money(prices.thursday[el.dataset.price]);
    return data.weeks;
  }

  const chosenWeek = () => weeks.find(w => w.start === document.querySelector('[name=week]:checked')?.value);

  const friday = () => !$('arrive').hidden && $('friday').checked;
  const arrival = week => friday() ? addDays(week.start, 1) : week.start;
  const price = both => prices[friday() ? 'friday' : 'thursday'][both ? 'both' : 'main'];

  // Apps Script accepts plain text posts from other sites without a preflight request.
  async function post(body) {
    const res = await fetch(cfg.bookingUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    return data;
  }

  function message() {
    const known = $('referred').value.trim();
    return (known ? `Stayed before, or referred by: ${known}\n` : '') + $('message').value;
  }

  function drawWeeks() {
    const keep = chosenWeek()?.start;
    $('weeks').replaceChildren(...weeks.map(w => {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      const dates = document.createElement('span');
      const state = document.createElement('span');
      Object.assign(radio, { type: 'radio', name: 'week', value: w.start, id: 'week-' + w.start, disabled: !w.open, required: true });
      radio.checked = w.open && w.start === keep;
      dates.textContent = `${day(w.start)} to ${day(w.end)}`;
      state.textContent = byEmail ? '' : w.open ? 'Open' : 'Booked';
      label.className = w.open ? '' : 'taken';
      label.append(radio, dates, state);
      return label;
    }));
    update();
  }

  function update() {
    const week = chosenWeek();
    const both = $('bothCabins');
    both.disabled = Boolean(week && !week.guestCabin);
    if (both.disabled) $('mainOnly').checked = true;
    $('both-text').textContent = both.disabled
      ? 'Both cabins: the guest cabin is taken this week'
      : `Both cabins, up to ${cfg.maxGuests + cfg.guestCabinGuests} guests`;
    $('guests').max = cfg.maxGuests + (both.checked ? cfg.guestCabinGuests : 0);
    $('chosen').textContent = week ? `${day(arrival(week))} to ${day(week.end)}, before tax` : 'No week chosen yet';
    $('total').textContent = week ? money(price(both.checked)) : '';
    $('main-price').textContent = money(price(false));
    $('both-price').textContent = money(price(true));
  }

  function show(text, kind) {
    $('result').textContent = text;
    $('result').className = 'wide ' + kind;
  }

  async function refresh() {
    try {
      weeks = await loadWeeks();
      $('weeks-note').textContent = byEmail ? 'Some weeks may already be booked. We will check yours and reply by email.'
        : weeks.some(w => w.open) ? '' : 'Every summer week is booked. Email us about other dates.';
      $('send').disabled = false;
      drawWeeks();
    } catch (err) {
      console.error(err);
      $('weeks-note').textContent = `We can't load the calendar right now. Please email ${cfg.email} to book.`;
      $('send').disabled = true;
    }
  }

  async function send(event) {
    event.preventDefault();
    const week = chosenWeek();
    const text = `${day(arrival(week))} to ${day(week.end)}`;
    if (byEmail) {
      const body = [
        `Week: ${text}, ${week.start.slice(0, 4)}`,
        `Cabins: ${$('bothCabins').checked ? 'both cabins' : 'main cabin'}`,
        `Guests: ${$('guests').value}`,
        `Name: ${$('name').value}`,
        `Email: ${$('email').value}`,
        `Phone: ${$('phone').value}`,
        '', message()
      ].join('\r\n');
      location.href = `mailto:${cfg.email}?subject=${encodeURIComponent('Booking request: ' + text)}&body=${encodeURIComponent(body)}`;
      show(`Your email app should open with the request written out. Please press send there. If nothing opens, email ${cfg.email}.`, 'good');
      return;
    }
    $('send').disabled = true;
    show('Sending your request…', '');
    try {
      await post({
        start: week.start,
        arrive: friday() ? 'friday' : 'thursday',
        guestCabin: $('bothCabins').checked,
        guests: Number($('guests').value),
        name: $('name').value,
        email: $('email').value,
        phone: $('phone').value,
        message: message(),
        website: $('website').value
      });
      $('form').reset();
      show(`Thank you. We are holding ${text} for you and will email you within 48 hours.`, 'good');
    } catch (err) {
      console.error(err);
      show(err instanceof TypeError || err instanceof SyntaxError
        ? `We couldn't tell if your request went through. Please email ${cfg.email}.`
        : err.message, 'bad');
    }
    await refresh();
  }

  if (byEmail) {
    $('send').textContent = 'Write the email';
    $('step-ask').textContent = 'Your email comes straight to us. You pay nothing yet.';
  }
  $('form').addEventListener('change', () => { show('', ''); update(); });
  $('form').addEventListener('submit', send);
  refresh();
}
