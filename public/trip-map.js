(() => {
  const mercator = (lat, lon, zoom) => {
    const scale = 256 * 2 ** zoom;
    const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const sin = Math.sin(clamped * Math.PI / 180);
    return {
      x: (lon + 180) / 360 * scale,
      y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
    };
  };
  window.LuxentiaTripMap = (container, places = []) => {
    if (!container) return;
    container.replaceChildren();
    const mapped = places.filter(place => Number.isFinite(Number(place.latitude)) && Number.isFinite(Number(place.longitude))
      && place.latitude !== null && place.longitude !== null);
    if (!mapped.length) {
      const note = document.createElement('p');
      note.className = 'map-empty';
      note.textContent = 'Add a place with coordinates to see it on the map. Luxentia does not geocode names or guess locations.';
      container.append(note);
      return;
    }

    const width = Math.max(300, Math.round(container.clientWidth || 620));
    const height = 300;
    const centerLat = mapped.reduce((sum, place) => sum + Number(place.latitude), 0) / mapped.length;
    let longitudes = mapped.map(place => Number(place.longitude));
    let minLon = Math.min(...longitudes);
    let maxLon = Math.max(...longitudes);
    const minLat = Math.min(...mapped.map(place => Number(place.latitude)));
    const maxLat = Math.max(...mapped.map(place => Number(place.latitude)));
    let zoom = 2;
    for (let candidate = 2; candidate <= 16; candidate += 1) {
      const first = mercator(minLat, minLon, candidate);
      const last = mercator(maxLat, maxLon, candidate);
      if (Math.abs(last.x - first.x) > width - 90 || Math.abs(last.y - first.y) > height - 90) break;
      zoom = candidate;
    }
    if (minLon === maxLon && minLat === maxLat) zoom = Math.min(11, zoom + 4);
    const projected = mapped.map(place => ({ place, ...mercator(Number(place.latitude), Number(place.longitude), zoom) }));
    const center = mercator(centerLat, (minLon + maxLon) / 2, zoom);
    const left = center.x - width / 2;
    const top = center.y - height / 2;
    const firstTileX = Math.floor(left / 256);
    const lastTileX = Math.floor((left + width) / 256);
    const firstTileY = Math.floor(top / 256);
    const lastTileY = Math.floor((top + height) / 256);
    const worldTiles = 2 ** zoom;

    container.classList.add('trip-map');
    container.setAttribute('role', 'region');
    container.setAttribute('aria-label', `Map showing ${mapped.length} itinerary ${mapped.length === 1 ? 'place' : 'places'} from user-provided coordinates`);
    const tiles = document.createElement('div');
    tiles.className = 'map-tiles';
    for (let x = firstTileX; x <= lastTileX; x += 1) {
      for (let y = firstTileY; y <= lastTileY; y += 1) {
        if (y < 0 || y >= worldTiles) continue;
        const image = document.createElement('img');
        image.alt = '';
        image.setAttribute('aria-hidden', 'true');
        image.width = 256;
        image.height = 256;
        const wrappedX = ((x % worldTiles) + worldTiles) % worldTiles;
        image.src = `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${y}.png`;
        image.style.left = `${x * 256 - left}px`;
        image.style.top = `${y * 256 - top}px`;
        tiles.append(image);
      }
    }
    const markers = document.createElement('div');
    markers.className = 'map-markers';
    for (const [index, item] of projected.entries()) {
      const marker = document.createElement('span');
      marker.className = 'map-marker';
      marker.style.left = `${item.x - left}px`;
      marker.style.top = `${item.y - top}px`;
      marker.textContent = String(index + 1);
      marker.setAttribute('aria-hidden', 'true');
      markers.append(marker);
    }
    const attribution = document.createElement('a');
    attribution.className = 'map-attribution';
    attribution.href = 'https://www.openstreetmap.org/copyright';
    attribution.target = '_blank';
    attribution.rel = 'noopener noreferrer';
    attribution.textContent = '© OpenStreetMap contributors';
    container.append(tiles, markers, attribution);
  };
})();
