(() => {
  const token = window.location.pathname.match(/^\/trip\/([a-f0-9]{64})\/?$/i)?.[1] || '';
  const status = document.getElementById('shared-status');
  const content = document.getElementById('shared-content');
  const title = document.getElementById('shared-title');
  const meta = document.getElementById('shared-meta');
  const destination = document.getElementById('shared-destination');
  const placeList = document.getElementById('shared-place-list');
  const safeLink = value => {
    if (typeof value !== 'string' || !value) return '';
    if (/^\/(?!\/)[^\u0000-\u001f\\]*$/.test(value)) return value;
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  };
  const displayDate = value => {
    if (!value) return '';
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
  };
  if (!token) {
    status.textContent = 'This shared-trip link is not valid.';
  } else {
    fetch(`/api/shared/trips/${token}`, { headers: { Accept: 'application/json' } })
      .then(async response => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'This shared trip is no longer available.');
        return result.trip;
      })
      .then(trip => {
        title.textContent = trip.name || trip.destination;
        destination.textContent = trip.destination || '';
        const details = [displayDate(trip.travel_date), trip.style].filter(Boolean);
        meta.textContent = [details.join(' · '), 'Only this trip was shared by its owner.'].filter(Boolean).join(' — ');
        const places = Array.isArray(trip.places) ? trip.places : [];
        const groups = new Map();
        for (const place of places) {
          const day = Number(place.day_number) || 1;
          if (!groups.has(day)) groups.set(day, []);
          groups.get(day).push(place);
        }
        placeList.replaceChildren();
        if (!places.length) {
          const empty = document.createElement('p');
          empty.className = 'trip-empty';
          empty.textContent = 'No itinerary places have been added to this trip yet.';
          placeList.append(empty);
        } else {
          for (const [day, dayPlaces] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
            const section = document.createElement('section');
            section.className = 'itinerary-day';
            const heading = document.createElement('h3');
            heading.textContent = `Day ${day}`;
            section.append(heading);
            for (const place of dayPlaces) {
              const item = document.createElement('article');
              item.className = 'shared-place';
              const label = document.createElement('span');
              label.textContent = place.name;
              item.append(label);
              const href = safeLink(place.place_url);
              if (href) {
                const link = document.createElement('a');
                link.href = href;
                link.textContent = 'Open place';
                if (/^https?:/i.test(href)) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
                item.append(link);
              }
              section.append(item);
            }
            placeList.append(section);
          }
        }
        window.LuxentiaTripMap?.(document.getElementById('shared-map'), places);
        status.hidden = true;
        content.hidden = false;
      })
      .catch(error => {
        status.textContent = error.message || 'This shared trip is no longer available.';
      });
  }
})();
