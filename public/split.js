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
      if(organizerSecret)message(tr('Game split. Check both rosters and contact players.'));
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
  return {open,button};
})();
