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
  function tools(s) {
    const field=type(s);
    return alertBox(s)+`<div class="day-tools">
      ${field?'<b>'+tr(field)+'</b>':''}
      ${button('gear','What to bring',s.id)}
      ${s.status==='open'&&!s.ended ? button('rides','Carpool',s.id) : ''}
    </div>` + (field==='Outdoor' && !s.ended && s.status==='open' ? `<div class="forecast" data-hour="${s.date}T${s.start.slice(0,2)}:00"></div>` : '');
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
        ${gear('')}`);break;
      case 'rides': if(s)showRides(s);break;
      case 'removeRide': if(s)showRides(s,null);break;
    }
  });

  // One Frisco-area forecast for all outdoor games. Never send roster or location text.
  let forecast, expires=0;
  async function weather(){
    const boxes=document.querySelectorAll('.forecast');
    if(!boxes.length || $('games').classList.contains('hide'))return;
    for(const el of boxes) el.textContent=tr('Loading…');
    if(Date.now()>=expires){
      expires=Date.now()+900000;
      forecast=fetch('https://api.open-meteo.com/v1/forecast?latitude=39.57&longitude=-106.1&hourly=temperature_2m,precipitation_probability,snowfall&temperature_unit=fahrenheit&timezone=America%2FDenver&forecast_days=7',{signal:AbortSignal.timeout?.(9000)})
        .then(r=>r.json()).then(data=>data.hourly).catch(()=>{expires=Date.now()+60000;return null});
    }
    const hours=await forecast;
    for(const el of boxes){
      const i=hours?.time?.indexOf(el.dataset.hour)??-1;
      const temp=hours?.temperature_2m?.[i], rain=hours?.precipitation_probability?.[i], snow=hours?.snowfall?.[i];
      const fields=[tr('Frisco forecast')];
      if(!Number.isFinite(temp))fields.push(tr(hours?.time && i<0?'Forecast available within 7 days':'Forecast unavailable'));
      else {
        fields.push(formatGameTime(el.dataset.hour.slice(11)),Math.round(temp)+'°F / '+Math.round((temp-32)*5/9)+'°C');
        if(Number.isFinite(rain))fields.push(tr('Precipitation')+' '+rain+'%');
        if(snow>0)fields.push(tr('Snow'));
      }
      el.innerHTML=escapeHTML(fields.join(' · '))+' · <a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo</a> · <a target="_blank" rel="noopener" href="https://forecast.weather.gov/MapClick.php?lat=39.57&lon=-106.1">'+tr('View forecast ↗')+'</a>';
    }
  }
  function refresh(games){
    const notices=games.filter(s=>!s.ended).map(s=>alertBox(s,true)).join('');
    if($('gameAlerts').innerHTML!==notices)$('gameAlerts').innerHTML=notices;
    if(rideId&&!games.some(s=>s.id===rideId&&s.status==='open'&&!s.ended&&s.myStatus==='confirmed'))dialog.close();
    weather();
  }
  document.addEventListener('pagechange',e=>{if(e.detail==='games')weather()});
  return {tools, refresh, school, alertBox};
})();
