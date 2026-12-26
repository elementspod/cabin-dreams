{
  const $ = id => document.getElementById(id);
  const [review, key] = location.hash.slice(1).split('/').map(decodeURIComponent);

  async function ask(answer) {
    $('answers').hidden = true;
    $('note').textContent = answer ? 'Working…' : 'Loading the request…';
    try {
      const res = await fetch(window.CABIN.bookingUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ review, key, answer })
      });
      const b = await res.json();
      if (!b.ok) throw new Error(b.error);
      const rows = { Name: b.name, Email: b.email, Phone: b.phone, Cabins: b.cabins, Guests: b.guests, Total: b.total, Message: b.message };
      $('week').textContent = b.week;
      $('note').textContent = b.note || (b.status === 'requested' ? 'Waiting for your answer.' : `This request is ${b.status}.`);
      $('details').replaceChildren(...Object.entries(rows).filter(r => r[1]).flatMap(([name, value]) => {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = name;
        dd.textContent = value;
        return [dt, dd];
      }));
      $('answers').hidden = b.status !== 'requested';
    } catch (err) {
      console.error(err);
      $('note').textContent = `${err.message} If this keeps happening, open the link in the email again.`;
    }
  }

  document.querySelectorAll('[data-answer]').forEach(b => b.addEventListener('click', () => ask(b.dataset.answer)));
  if (review && key) ask();
  else $('note').textContent = 'This link is not valid. Open it from the booking email.';
}
