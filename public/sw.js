const CACHE='summit-shell-v42';self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['/','/manifest.webmanifest','/branding/summit-footy.png','/home.css','/home.js','/language.js','/support.js','/locations.js','/promotions.js','/reports.js','/reviews.js','/split.js','/admin-menu.js','/policies.js','/profiles.js','/invoice.js','/game-tools.js','/game-day.js','/player-policies.html','/photos/gallery.json']))));self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const key of await caches.keys()){
    if(/^summit-shell-v[0-9]+$/.test(key) && key!==CACHE)await caches.delete(key);
  }
  await self.clients.claim();
})()));self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).pathname.startsWith('/api/')||new URL(e.request.url).pathname.startsWith('/.netlify/functions/'))return;e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)))});

