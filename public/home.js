(() => {
  const byId = id => document.getElementById(id);
  const grid = byId('photoGrid'), more = byId('morePhotos'), viewer = byId('photoViewer');
  let photos = [], shown = 0, current = 0;
  function view(i) {
    if (!photos.length) return;
    current = (i + photos.length) % photos.length;
    byId('viewerImage').src = photos[current];
    byId('viewerCounter').textContent = (current + 1) + ' / ' + photos.length;
    if (!viewer.open) viewer.showModal();
  }
  function appendPhotos() {
    const end = Math.min(photos.length, shown + 12);
    for (let i = shown; i < end; i++) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'gallery-tile';
      tile.setAttribute('aria-label', 'Open community photo ' + (i + 1));
      const img = document.createElement('img');
      img.src = photos[i]; img.alt = 'Summit Pickup Footy community photo ' + (i + 1);
      img.loading = 'lazy'; img.decoding = 'async';
      tile.append(img); tile.addEventListener('click', () => view(i)); grid.append(tile);
    }
    shown = end;
    more.classList.toggle('hide', shown >= photos.length);
  }
  more.addEventListener('click', appendPhotos);
  byId('closePhoto').addEventListener('click', () => viewer.close());
  byId('prevPhoto').addEventListener('click', () => view(current - 1));
  byId('nextPhoto').addEventListener('click', () => view(current + 1));
  viewer.addEventListener('click', e => { if (e.target === viewer) viewer.close(); });
  viewer.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); view(current - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); view(current + 1); }
  });
  fetch('/photos/gallery.json', {cache: 'no-cache'}).then(r => {
    if (!r.ok) throw Error('Gallery unavailable');
    return r.json();
  }).then(entries => {
    if (!Array.isArray(entries)) return;
    photos = entries.filter(p => typeof p === 'string' && p.startsWith('/photos/'));
    if (!photos.length) return;
    const hero = byId('heroPhoto');
    const image = new Image();
    image.onload = () => { hero.style.backgroundImage = 'url("' + photos[0] + '")'; hero.classList.add('has-photo'); };
    image.src = photos[0];
    byId('galleryEmpty').classList.add('hide');
    byId('photoCount').textContent = photos.length + (photos.length === 1 ? ' photo' : ' photos');
    appendPhotos();
  }).catch(() => {});
})();
