// Game-day details are rendered outside the periodically replaced game list.
const gameDay = (() => {
  const labels = {normal:'On schedule',watch:'Weather watch',snow:'Cancelled due to snow',cancelled:'Game cancelled',notice:'Organizer update'};
  const towns = ['Frisco','Breckenridge','Dillon','Silverthorne'];
  const dialog = document.getElementById('dayDialog');
  let rideId, request = 0;
  const school = s => s.venue !== 'outdoor' && isHighSchoolTurf(s.location);
  function type(s) {
    if (school(s)) return 'Indoor turf';
    if (s.venue === 'indoor' || (s.venue !== 'outdoor' && /indoor|gym/i.test(s.location))) return 'Indoor';
    if (s.venue === 'outdoor' || /outdoor|peninsula|grass|adventure park/i.test(s.location)) return 'Outdoor';
    return '';
  }
  function alertBox(s, header=false) {
    if ((!s.alert || s.alert === 'normal') && !s.note && s.status !== 'cancelled') return '';
    const heading = labels[s.alert] || (s.status === 'cancelled' ? labels.cancelled : labels.notice);
    const date = new Date(s.date+'T12:00:00').toLocaleDateString(siteLanguage.locale,{month:'short',day:'numeric'});
    return `<div class="field-alert ${s.status==='cancelled'?'off':''}"><strong>${tr(heading)}</strong>
      ${header ? escapeHTML(date+' · '+formatGameTime(s.start)+' · '+s.location) : ''}
      ${s.note ? '<div>'+escapeHTML(s.note)+'</div>' : ''}</div>`;
  }
  function button(action,label,id=''){
    return `<button type="button" class="secondary" data-day="${action}" data-game="${escapeHTML(id)}">${tr(label)}</button>`;
  }
  function entrance(s){
    return school(s) ? `<button type="button" class="entrance-link" aria-label="${tr('Door 28 · Map & photos')}" aria-haspopup="dialog" onclick="$('entranceGuide').showModal()"><img loading="lazy" src="/venues/high-school/entrance.jpg" width="64" height="48" alt=""><span>${tr('Door 28 · Map & photos')}</span></button>` : '';
  }
  function forecastLink(s){
    return !s.ended && s.status==='open' ? `<a class="forecast" data-hour="${s.date}T${s.start.slice(0,2)}:00" href="https://forecast.weather.gov/MapClick.php?lat=39.57&amp;lon=-106.1" target="_blank" rel="noopener noreferrer">${tr('Forecast')} ↗</a>` : '';
  }
  function tools(s) {
    const links=entrance(s)+forecastLink(s);
    return alertBox(s)+(links?'<div class="day-tools">'+links+'</div>':'');
  }
  function gear(field) {
    const shoe = {'Indoor turf':'For indoor turf, bring clean turf shoes. Check with the organizer before wearing cleats.',
      Indoor:'For gym floors, bring clean, non-marking indoor shoes.',
      Outdoor:'For grass, bring soccer cleats and layers for changing weather. Follow posted footwear rules.'};
    return `<p>${tr('Bring water, shin guards and a light and a dark shirt so you can switch teams.')}</p>
      <p>${tr(shoe[field] || 'Check the game location for the right surface and footwear.')}</p>`;
  }
  function directory(){
    return `<div class="field-guide">
      <section><img src="/venues/high-school/entrance.jpg" alt="${tr('Indoor turf · Door 28')}">
        <h3>Summit High School · Frisco</h3><b>${tr('Indoor turf')}</b>
        <p>${tr('From the lot off Alpensee Drive, follow the sidewalk to Door 28 marked VESTIBULE.')}</p>
        ${button('entrance','Door 28 · Map & photos')}${gear('Indoor turf')}</section>
      <section><img src="/previews/9878d49c-4862-4714-bfb1-bca13f19e9b2.jpeg.420.jpg" alt="${tr('Outdoor game example')}">
        <small>${tr('Outdoor game example')}</small><h3>Peninsula · Frisco Adventure Park</h3><b>${tr('Outdoor grass')}</b>
        <p>${tr('Parking at Frisco Adventure Park, 621 Recreation Way. Check the game listing for your assigned field.')}</p>
        <a href="https://www.townoffrisco.com/things-to-do/parks/peninsula-multi-purpose-ball-field/" target="_blank" rel="noopener">${tr('Field details ↗')}</a>${gear('Outdoor')}</section>
    </div>`;
  }
  function open(title,html) {
    $('dayTitle').textContent=tr(title);
    $('dayBody').innerHTML=html;
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
  }
  dialog.addEventListener('close',()=>{request++;rideId=null;$('dayBody').replaceChildren()});
  async function showRides(s,ride) {
    if(s.myStatus!=='confirmed') return open('Carpool',tr('Reserve a spot to see or post rides for this game.'));
    const token=++request;
    rideId=s.id;
    open('Carpool',tr('Loading…'));
    try {
      const {rides}=await api({action:ride===undefined?'rides':'setRide',sessionId:s.id,playerId:identity.id,playerSecret:identity.secret,ride});
      if(token!==request || !dialog.open) return;
      const mine=rides.find(r=>r.mine);
      const kind=k=>tr(k==='offer'?'Offering a ride':'Need a ride');
      open('Carpool',`<p>${escapeHTML(s.date+' · '+s.location)}</p>
        <div class="day-tools">${button('rides','Refresh rides',s.id)}</div>
        ${rides.map(r=>`<div class="ride-post"><strong>${escapeHTML(r.town)} · ${kind(r.kind)}</strong><br>${escapeHTML(r.name)} · <a href="tel:${escapeHTML(r.contact)}">${escapeHTML(r.contact)}</a></div>`).join('') || '<p>'+tr('No rides posted yet.')+'</p>'}
        <form id="rideForm">
          <label>${tr('Leaving from')}<select name="town">${towns.map(t=>`<option ${mine?.town===t?'selected':''}>${t}</option>`).join('')}</select></label>
          <label>${tr('Ride type')}<select name="kind"><option value="offer">${kind('offer')}</option><option value="need" ${mine?.kind==='need'?'selected':''}>${kind('need')}</option></select></label>
          <label>${tr('Contact number')}<input name="contact" type="tel" maxlength="24" required placeholder="9705550100" value="${escapeHTML(mine?.contact||'')}"></label>
          <label class="share-ride"><input required type="checkbox">${tr('Share this number and my display name with confirmed players for this game.')}</label>
          <p role="alert"></p><button>${tr(mine?'Update ride':'Post ride')}</button>
          ${mine?button('removeRide','Remove my post',s.id):''}
        </form>`);
      $('rideForm').onsubmit=e=>{
        e.preventDefault();
        const data=Object.fromEntries(new FormData(e.target));
        data.contact=data.contact.replace(/[ ()-]/g,'');
        if(!/^\+?[0-9]{10,15}$/.test(data.contact)) {
          e.target.querySelector('[role=alert]').textContent=tr('Check the ride details.');
          return;
        }
        showRides(s,{...data,share:true});
      };
    } catch(e) { if(token===request) open('Carpool',escapeHTML(tr(e.message))); }
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('button[data-day]');
    if(!b)return;
    const s=sessions.find(game=>game.id===b.dataset.game);
    switch(b.dataset.day){
      case 'venues': open('Venues & gear',directory()); break;
      case 'entrance': $('entranceGuide').showModal(); break;
      case 'gear': if(s)open('What to bring','<strong>'+escapeHTML(s.location)+'</strong>'+gear(type(s)));break;
      case 'first': open('First-time player guide',`<h3>${tr('Before kickoff')}</h3>
        <p>${tr('Reserve a spot and sign the waiver. If you are on the waitlist, check your status before traveling.')}</p>
        <a href="${document.querySelector('#policyAgreement a:last-child').href}" target="_blank" rel="noopener">${tr('Sign the player waiver ↗')}</a>
        <h3>${tr('Teams & substitutions')}</h3>
        <p>${tr('Introduce yourself to the organizer. Ask which team and shirt color to join. Agree on a rotation with your teammates and let someone know when you need a break.')}</p>
        ${gear(s ? type(s) : '')}`);break;
      case 'rides': if(s)showRides(s);break;
      case 'removeRide': if(s)showRides(s,null);break;
    }
  });

  // Share one Frisco forecast across cards and roll over at Mountain midnight.
  const localDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Denver'});
  // Open-Meteo WMO codes for the hour containing kickoff.
  function condition(code, day) {
    if(code===0 || code===1) return day ? ['☀️','Sunny'] : ['🌙','Clear'];
    if(code===2) return [day?'⛅':'☁️','Partly cloudy'];
    if(code===3) return ['☁️','Cloudy'];
    if([45,48].includes(code)) return ['🌫️','Fog'];
    if([56,57,66,67].includes(code)) return ['🌧️','Freezing rain'];
    if([51,53,55].includes(code)) return ['🌦️','Drizzle'];
    if([61,63,80,81].includes(code)) return ['🌧️','Rain'];
    if([65,82].includes(code)) return ['🌧️','Heavy rain'];
    if([71,77,85].includes(code)) return ['🌨️','Light snow'];
    if(code===73) return ['❄️','Snow'];
    if([75,86].includes(code)) return ['🌨️','Heavy snow'];
    if([95,96,99].includes(code)) return ['⛈️','Thunderstorms'];
    return ['','Forecast'];
  }
  let forecast, expires=0, forecastDay;
  async function weather(){
    const boxes=document.querySelectorAll('.forecast');
    if(!boxes.length || $('games').classList.contains('hide'))return;
    const today = localDay.format(new Date());
    if(Date.now()>=expires || forecastDay!==today){
      forecastDay=today;
      expires=Date.now()+900000;
      forecast=fetch('https://api.open-meteo.com/v1/forecast?latitude=39.57&longitude=-106.1&hourly=temperature_2m,weather_code,is_day&temperature_unit=fahrenheit&timezone=America%2FDenver&forecast_days=7',{cache:'no-store',signal:AbortSignal.timeout?.(9000)})
        .then(r=>r.ok?r.json():null).catch(()=>null);
    }
    const data=await forecast;
    const hours=data?.hourly;
    if(!hours) expires=Date.now()+60000;
    for(const el of boxes){
      const i=hours?.time?.indexOf(el.dataset.hour)??-1;
      const temp=hours?.temperature_2m?.[i];
      const available=Number.isFinite(temp);
      const [icon,label]=condition(hours?.weather_code?.[i],hours?.is_day?.[i]);
      const degrees=available ? Math.round(temp)+'°F' : '';
      const summary=available ? tr(label) : tr(hours?.time && i<0?'Forecast available within 7 days':'Forecast unavailable');
      el.title=[tr('Frisco forecast'),formatGameTime(el.dataset.hour.slice(11)),degrees,summary,tr('View forecast ↗')].filter(Boolean).join(' · ');
      el.setAttribute('aria-label',el.title);
      el.innerHTML=`<span class="sky" aria-hidden="true">${icon}</span><strong>${degrees}</strong><span>${tr(available?label:'Forecast')}</span><small aria-hidden="true">↗</small>`;
    }
  }
  function refresh(games){
    const notices=games.filter(s=>!s.ended).map(s=>alertBox(s,true)).join('');
    if($('gameAlerts').innerHTML!==notices)$('gameAlerts').innerHTML=notices;
    if(rideId&&!games.some(s=>s.id===rideId&&s.status==='open'&&!s.ended&&s.myStatus==='confirmed'))dialog.close();
    weather();
  }
  document.addEventListener('pagechange',e=>{if(e.detail==='games')weather()});
  return {tools, refresh, school, alertBox, entrance, forecastLink};
})();
