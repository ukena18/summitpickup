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
      tile.setAttribute('aria-label', tr('Open community photo ') + (i + 1));
      const img = document.createElement('img');
      img.src = photos[i].thumb; img.alt = tr('Summit Pickup Footy community photo')+' ' + (i + 1);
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
  let group = 0, timer;
  const groupSize = 5;
  const compactHome = matchMedia('(max-width:760px)');
  compactHome.addEventListener('change', () => {
    if (compactHome.matches) stop();
    if (photos.length) showSlide(0);
  });
  function showSlide(offset) {
    const groups = Math.ceil(photos.length / groupSize);
    group = (group + offset + groups) % groups;
    const start = compactHome.matches ? 0 : group * groupSize;
    const batch = photos.slice(start, start + (compactHome.matches ? 1 : groupSize));
    const board = byId('homePhotos');
    board.replaceChildren();
    batch.forEach((photo, position) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'gallery-tile';
      tile.setAttribute('aria-label', tr('Enlarge photo ') + (start + position + 1));
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.src = position === 0 ? photo.slide : photo.thumb;
      tile.append(image);
      tile.onclick = () => { stop(); view(start + position); };
      board.append(tile);
    });
    byId('slideCount').textContent = (start + 1) + '–' + (start + batch.length) + ' / ' + photos.length;
  }
  function setPlaybackIcon(playing) {
    const button = byId('slidePlay');
    button.dataset.playing = String(playing);
    button.title = playing ? tr('Pause slideshow') : tr('Play slideshow');
    button.setAttribute('aria-label', button.title);
  }
  function stop() { clearInterval(timer); timer = null; setPlaybackIcon(false); }
  byId('slidePrev').onclick = () => { stop(); showSlide(-1); };
  byId('slideNext').onclick = () => { stop(); showSlide(1); };
  byId('slidePlay').onclick = () => {
    if (timer) return stop();
    timer = setInterval(() => showSlide(1), 5000);
    setPlaybackIcon(true);
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  function updateCount() {
    byId('photoCount').textContent = photos.length + (photos.length === 1 ? tr(' photo') : tr(' photos'));
  }
  document.addEventListener('languagechange', () => {
    if (!photos.length) return;
    updateCount();
    showSlide(0);
    setPlaybackIcon(!!timer);
    Array.from(grid.children).forEach((tile,i) => {
      tile.setAttribute('aria-label',tr('Open community photo ') + (i+1));
      tile.querySelector('img').alt = tr('Summit Pickup Footy community photo')+' '+(i+1);
    });
  });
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
    byId('slideControls').classList.toggle('hide', photos.length <= groupSize);
    byId('galleryEmpty').classList.add('hide');
    updateCount();
    openGallery();
  }).catch(() => {});
})();
