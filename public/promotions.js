function subAvailable(game) {
  return game.confirmedCount < game.capacity && game.confirmedCount >= game.capacity-(game.subSpots||0);
}
function seatCount(game) {
  if(!game.subSpots)return game.confirmedCount+'/'+game.capacity+' '+tr('players');
  const regular=game.capacity-game.subSpots;
  return Math.min(regular,game.confirmedCount)+'/'+regular+' '+tr('regular')+' · '+
    Math.max(0,game.confirmedCount-regular)+'/'+game.subSpots+' '+tr('subs');
}
function moveLabel(from,substitute,status) {
  if(from==='Game split')return tr(from)+' · '+tr(status==='waitlist'?'waitlist':substitute?'substitute':'confirmed');
  return tr(from)+' → '+tr(substitute?'substitute':'confirmed');
}
function renderMyMoves(games){
  const text=games.filter(g=>g.myStatus && g.myMove && g.status==='open' && !g.ended)
    .map(g=>{
      const day=new Date(g.date+'T12:00:00').toLocaleDateString(siteLanguage.locale,{month:'short',day:'numeric'});
      const role=g.mySubstitute?'substitute':g.myStatus;
      if(g.myMove==='Hour changed' && g.myStatus==='confirmed'){
        return tr('Your game time changed')+' · '+day+' · '+formatGameTime(g.start)+' – '+formatGameTime(g.end)+' MT';
      }
      return tr('Your RSVP:')+' '+day+' · '+formatGameTime(g.start)+' · '+tr(role);
    }).join('   /   ');
  if($('myMoves').textContent!==text)$('myMoves').textContent=text;
}
const callQueue=(()=>{
  const box=document.getElementById('callQueue'),list=document.getElementById('calls');
  let last='',version=0;
  function clear(){
    version++;last='';box.classList.add('hide');list.replaceChildren();
  }
  function unavailable(){
    clear();
    if(!organizerSecret)return;
    box.classList.remove('hide');
    list.textContent=tr('Could not check roster changes. Retrying…');
  }
  function addPhone(actions,p){
    if(/^\+[1-9]\d{7,14}$/.test(p.phone)){
      const phone=document.createElement('a');
      phone.href='tel:'+p.phone;
      phone.textContent=tr('Call')+' '+p.phone;
      actions.append(phone);
    }else actions.textContent=tr('No phone on file');
  }
  function vacancyCard(first,second,players){
    const card=document.createElement('section');
    card.className='vacancy-card';
    const heading=document.createElement('strong');
    heading.textContent=tr('First hour')+' · '+first.date+' · '+formatGameTime(first.start)+' · '+first.location+' · '+first.confirmedCount+'/'+first.capacity+' '+tr('players');
    const note=document.createElement('p');
    note.textContent=tr('Waitlist empty. Ask a second-hour player to play earlier.');
    const contacts=document.createElement('details');
    const summary=document.createElement('summary');
    summary.textContent=tr('Contact second-hour players')+' · '+formatGameTime(second.start);
    contacts.append(summary);
    for(const p of players){
      if(p.status!=='confirmed'||!first.vacancy.candidates.includes(p.playerId))continue;
      const row=document.createElement('div'),name=document.createElement('strong'),actions=document.createElement('div');
      row.className='call-row';
      name.textContent=p.displayName;
      addPhone(actions,p);
      row.append(name,actions);
      contacts.append(row);
    }
    card.append(heading,note,contacts);
    return card;
  }
  async function refresh(games){
    const pending=games.filter(g=>g.pending?.length);
    const vacancies=games.filter(g=>g.vacancy);
    if(!pending.length && !vacancies.length){clear();return}
    const key=JSON.stringify([siteLanguage.locale,pending,vacancies]);
    if(last===key)return;
    last=key;
    const token=++version;
    box.classList.remove('hide');
    list.textContent=tr('Loading…');
    try{
      const rows=document.createDocumentFragment();
      const rosters=new Map();
      async function getRoster(sessionId){
        if(!rosters.has(sessionId))rosters.set(sessionId,await api({action:'adminRoster',adminSecret:organizerSecret,sessionId}));
        return rosters.get(sessionId);
      }
      for(const first of vacancies){
        const second=games.find(g=>g.id===first.vacancy.secondId);
        const result=await getRoster(second.id);
        if(token!==version || !organizerSecret)return;
        rows.append(vacancyCard(first,second,result.players));
      }
      for(const game of pending){
        const result=await getRoster(game.id);
        if(token!==version || !organizerSecret)return;
        for(const p of result.players){
          if(!p.promotion || !game.pending.includes(p.promotion.id))continue;
          const row=document.createElement('div');
          row.className='call-row';
          const info=document.createElement('div');
          const name=document.createElement('strong');
          name.textContent=p.displayName+' · '+moveLabel(p.promotion.from,p.substitute,p.status);
          const details=document.createElement('div');
          details.className='small muted';
          details.textContent=game.date+' · '+formatGameTime(game.start)+' MT · '+game.location;
          info.append(name,details);
          const actions=document.createElement('div');
          actions.className='admin-actions';
          addPhone(actions,p);
          const done=document.createElement('button');
          done.className='secondary';
          done.textContent=tr('Mark contacted');
          done.onclick=async()=>{
            done.disabled=true;
            try{
              await api({action:'adminContacted',adminSecret:organizerSecret,sessionId:game.id,promotionId:p.promotion.id});
              if(token!==version)return;
              row.remove();
              if(!list.childElementCount)clear();
              await load(true);
            }catch(err){
              if(token===version){done.disabled=false;last='';message(err.message)}
            }
          };
          actions.append(done);row.append(info,actions);rows.append(row);
        }
      }
      if(!rows.childElementCount){clear();return}
      list.replaceChildren(rows);
    }catch{if(token===version)unavailable()}
  }
  document.addEventListener('adminlogout',clear);
  return {refresh,unavailable};
})();
