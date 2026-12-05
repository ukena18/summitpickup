(() => {
  const byId = id => document.getElementById(id);
  const grid = byId('photoGrid'), more = byId('morePhotos'), viewer = byId('photoViewer');
  let photos = [], shown = 0, current = 0;
  function view(i) {
    if (!photos.length) return;
    current = (i + photos.length) % photos.length;
    byId('viewerImage').src = photos[current].src;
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
      img.src = photos[i].thumb; img.alt = 'Summit Pickup Footy community photo ' + (i + 1);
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
  let slide = 0, timer;
  function showSlide(offset) {
    slide = (slide + offset + photos.length) % photos.length;
    const hero = byId('heroPhoto');
    hero.style.backgroundImage = 'url(' + JSON.stringify(photos[slide].slide) + ')';
    hero.classList.add('has-photo');
    byId('slideCount').textContent = (slide + 1) + ' / ' + photos.length;
  }
  function stop() { clearInterval(timer); timer = null; byId('slidePlay').textContent = 'Play'; }
  byId('slidePrev').onclick = () => { stop(); showSlide(-1); };
  byId('slideNext').onclick = () => { stop(); showSlide(1); };
  byId('slidePlay').onclick = () => {
    if (timer) return stop();
    timer = setInterval(() => showSlide(1), 5000);
    byId('slidePlay').textContent = 'Pause';
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  function openGallery() {
    if (!shown && !byId('photos').classList.contains('hide')) appendPhotos();
  }
  document.addEventListener('pagechange', () => { stop(); openGallery(); });
  fetch('/photos/gallery.json', {cache: 'no-cache'}).then(r => {
    if (!r.ok) throw Error('Gallery unavailable');
    return r.json();
  }).then(entries => {
    if (!Array.isArray(entries)) return;
    photos = entries.map(p => typeof p === 'string' ? {src:p,slide:p,thumb:p} : p).filter(p => p?.src?.startsWith('/photos/'));
    if (!photos.length) return;
    showSlide(0);
    byId('slideControls').classList.toggle('hide', photos.length < 2);
    byId('galleryEmpty').classList.add('hide');
    byId('photoCount').textContent = photos.length + (photos.length === 1 ? ' photo' : ' photos');
    openGallery();
  }).catch(() => {});
})();
