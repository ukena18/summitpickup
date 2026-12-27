const gameSplit=(()=>{
  const dialog=$('splitDialog'),preview=$('splitPreview'),status=$('splitStatus'),confirm=$('splitConfirm');
  let plan=null,busy=false,version=0;
  function button(game){
    if(game.status!=='open'||game.startsAt<=Date.now()||game.endsAt-game.startsAt!==7200000)return '';
    return `<button type="button" class="secondary split-action" onclick="gameSplit.open('${game.id}')">${tr('Split game')}</button> `;
  }
  function section(group,capacity){
    const playing=group.players.filter(p=>p.role!=='waitlist').length;
    const list=group.players.map(p=>{
      const role=p.role;
      const label=(p.fromWaitlist && role!=='waitlist'?tr('waitlist')+' → ':'')+tr(role);
      return `<li><strong>${escapeHTML(p.name)}</strong><span>${escapeHTML(label)}</span></li>`;
    });
    return `<section><h3>${formatGameTime(group.start)} – ${formatGameTime(group.end)}</h3>
      <p>${playing}/${capacity} ${tr('players')} · ${capacity-playing} ${tr('spots left')}</p>
      <ol>${list.join('')}</ol></section>`;
  }
  async function open(sessionId){
    if(busy||!organizerSecret)return;
    const request=++version;
    plan=null;
    preview.classList.add('hide');
    status.textContent=tr('Loading…');
    dialog.showModal();
    try{
      const data=await api({action:'adminSplitPreview',sessionId,adminSecret:organizerSecret});
      if(request!==version||!dialog.open)return;
      $('splitVenue').textContent=data.date+' · '+data.location;
      $('splitGroups').innerHTML=data.groups.map(g=>section(g,data.capacity)).join('');
      status.textContent=data.duplicates?tr('Duplicate signups excluded. Only the first signup per phone number counts.')+' ('+data.duplicates+')':'';
      plan={sessionId,version:data.version};
      preview.classList.remove('hide');
    }catch(e){if(request===version)status.textContent=e.message}
  }
  function saving(value){
    busy=value;
    confirm.disabled=$('splitCancel').disabled=$('splitClose').disabled=value;
  }
  confirm.onclick=async()=>{
    if(!plan||busy||!organizerSecret)return;
    const request=version;
    saving(true);
    try{
      await api({action:'adminSplitGame',...plan,adminSecret:organizerSecret});
      if(version!==request)return;
      dialog.close();
      await load(true);
      if(organizerSecret)message(tr('Game split. Check Roster changes for players to contact.'));
    }catch(e){
      if(version!==request)return;
      preview.classList.add('hide');
      status.textContent=e.message;
      load(true);
    }finally{saving(false)}
  };
  $('splitClose').onclick=$('splitCancel').onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  dialog.onclose=()=>{version++;plan=null;$('splitGroups').replaceChildren()};
  document.addEventListener('adminlogout',()=>dialog.close());
  const moveDialog=$('moveDialog'),swap=$('swapPlayer'),apply=$('moveConfirm');
  let moving=null;
  function partner(id){
    const source=adminSessions.find(g=>g.id===id);
    const other=adminSessions.find(g=>g.secondHourId===id||g.id===source?.secondHourId);
    if(source?.status==='open'&&!source.ended&&other?.status==='open'&&!other.ended)return other;
  }
  function moveButton(id,p){
    const other=partner(id);
    if(!other || (p.status==='waitlist'&&other.confirmedCount>=other.capacity))return '';
    if(other.supervisorIds?.includes(p.playerId))return `<span class="pill hour-seen">${tr('Supervisor · Both hours')}</span>`;
    const args=`'${id}',${escapeHTML(JSON.stringify(p.playerId))}`;
    const move=`<button class="secondary move-player" onclick="gameSplit.move(${args})">${tr('Move to')} ${formatGameTime(other.start)}</button>`;
    if(p.status!=='confirmed')return move;
    const full=other.confirmedCount>=other.capacity || other.waitlistCount;
    return move+`<button class="secondary supervisor-button" onclick="gameSplit.supervise(${args})" ${full?'disabled':''}>${tr(full?'Both hours · No open spot':'Supervise both hours')}</button>`;
  }
  async function supervise(id,playerId){
    const player=playerRosters[id]?.find(p=>p.playerId===playerId);
    const other=partner(id);
    if(!player||!other||!organizerSecret)return;
    if(!window.confirm(player.displayName+' · '+other.date+' · '+formatGameTime(other.start)+' MT\n'+tr('Keep the current spot and add this player to the other hour as supervisor?')))return;
    try{
      await api({action:'adminAddSupervisor',adminSecret:organizerSecret,sessionId:id,toId:other.id,playerId});
      await load(true);
      if(!organizerSecret)return;
      await Promise.all([id,other.id].map(hour=>managePlayers(hour)));
      message(tr('Supervisor added'));
    }catch(e){message(e.message);await load(true)}
  }
  async function move(id,playerId){
    const player=playerRosters[id]?.find(p=>p.playerId===playerId);
    const other=partner(id);
    if(!player||!other||!organizerSecret)return;
    const change={sessionId:id,toId:other.id,playerId};
    moving=change;
    $('moveDetails').textContent=player.displayName+' → '+formatGameTime(other.start)+' · '+other.date;
    $('moveNote').textContent=tr('Loading…');
    $('swapLabel').classList.add('hide');
    swap.replaceChildren();
    apply.disabled=true;
    moveDialog.showModal();
    try{
      const {players}=await api({action:'adminRoster',adminSecret:organizerSecret,sessionId:other.id});
      if(change!==moving)return;
      const confirmed=players.filter(p=>p.status==='confirmed');
      const full=confirmed.length>=other.capacity;
      if(full){
        swap.add(new Option(tr('Select a player'),''));
        for(const p of confirmed)if(!other.supervisorIds?.includes(p.playerId))swap.add(new Option(p.displayName+' · '+(p.phone||tr('No phone on file')),p.playerId));
        $('swapLabel').classList.remove('hide');
      }
      $('moveNote').textContent=tr(full?'This hour is full. Choose a player to swap hours.':'The next waitlisted player fills the open spot.');
      apply.disabled=full;
    }catch(e){$('moveNote').textContent=e.message}
  }
  swap.onchange=()=>{apply.disabled=!swap.value};
  apply.onclick=async()=>{
    if(!moving||apply.disabled)return;
    const change=moving;
    apply.disabled=swap.disabled=$('moveCancel').disabled=true;
    try{
      await api({action:'adminMoveHour',adminSecret:organizerSecret,...change,swapId:swap.value});
      if(change!==moving)return;
      moveDialog.close();
      await load(true);
      await Promise.all([change.sessionId,change.toId].map(id=>managePlayers(id)));
      if(organizerSecret)message(tr('Hour changed. Contact the affected players.'));
    }catch(e){$('moveNote').textContent=e.message}
    finally{swap.disabled=$('moveCancel').disabled=false}
  };
  $('moveCancel').onclick=()=>moveDialog.close();
  moveDialog.oncancel=e=>{if(swap.disabled)e.preventDefault()};
  moveDialog.onclose=()=>{moving=null;swap.replaceChildren();$('moveDetails').textContent=''};
  document.addEventListener('adminlogout',()=>moveDialog.close());
  return {open,button,move,moveButton,supervise};
})();
