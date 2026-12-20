const gameTools = (() => {
  const el = id => document.getElementById(id);
  const dialog = el('gameTools');
  let selected, fileUrl, link, last;
  const linkedId = () => new URLSearchParams(location.hash.slice(1)).get('game');
  let requested = linkedId();
  const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/, 'Z');
  const escape = text => text.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/[,;]/g,'\\$&');
  // Fold iCalendar lines at 75 bytes without splitting Unicode characters.
  function fold(line) {
    const encoder = new TextEncoder();
    let result='', bytes=0;
    for(const ch of line){
      const size=encoder.encode(ch).length;
      if(bytes+size>75){result+='\r\n ';bytes=1}
      result+=ch;bytes+=size;
    }
    return result;
  }
  function download(game,title,description){
    const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Summit Pickup Footy//Games//EN',
      'BEGIN:VEVENT','UID:'+game.id+'@'+location.hostname,'DTSTAMP:'+stamp(Date.now()),
      'DTSTART:'+stamp(game.startsAt),'DTEND:'+stamp(game.endsAt),'SUMMARY:'+escape(title),
      'LOCATION:'+escape(game.location),'DESCRIPTION:'+escape(description),'URL:'+link,
      'END:VEVENT','END:VCALENDAR',''];
    if(fileUrl)URL.revokeObjectURL(fileUrl);
    fileUrl=URL.createObjectURL(new Blob([lines.map(fold).join('\r\n')],{type:'text/calendar;charset=utf-8'}));
    el('appleCalendar').href=fileUrl;
    el('appleCalendar').download='summit-footy-'+game.date+'.ics';
  }
  function populate(game){
    const status=game.mySubstitute?'substitute':game.myStatus;
    const key=[game.id,game.date,game.start,game.end,game.location,status,siteLanguage.locale];
    if(last===JSON.stringify(key))return;
    last=JSON.stringify(key);
    link=location.origin+location.pathname+'#game='+encodeURIComponent(game.id);
    const date=new Date(game.date+'T12:00:00').toLocaleDateString(siteLanguage.locale,
      {weekday:'short',month:'short',day:'numeric',year:'numeric'});
    const details=date+' · '+formatGameTime(game.start)+' – '+formatGameTime(game.end)+' MT · '+game.location;
    el('gameToolsTitle').textContent=tr(status==='waitlist'?'You joined the waitlist.':status==='substitute'?'You’re registered as a substitute.':'You’re registered!');
    el('toolDetails').textContent=details;
    el('waitReminder').hidden=status!=='waitlist';
    const title='Summit Pickup Footy'+(status==='confirmed'?'':' · '+tr(status));
    const description=tr('Check your RSVP and game updates before leaving.')+'\n'+link;
    const dates=stamp(game.startsAt)+'/'+stamp(game.endsAt);
    el('googleCalendar').href='https://calendar.google.com/calendar/render?'+new URLSearchParams({
      action:'TEMPLATE',text:title,dates,ctz:'America/Denver',location:game.location,details:description});
    el('outlookCalendar').href='https://outlook.live.com/calendar/0/deeplink/compose?'+new URLSearchParams({
      path:'/calendar/action/compose',rru:'addevent',subject:title,location:game.location,body:description,
      startdt:new Date(game.startsAt).toISOString(),enddt:new Date(game.endsAt).toISOString()});
    download(game,title,description);
    const invite=tr('Join me at Summit Pickup Footy!')+'\n'+details+'\n'+link;
    el('whatsappGame').href='https://wa.me/?text='+encodeURIComponent(invite);
    const apple=/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
    el('textGame').href='sms:'+(apple?'&':'?')+'body='+encodeURIComponent(invite);
    el('manualLink').hidden=true;el('copyStatus').textContent='';
  }
  function open(id){
    const game=sessions.find(s=>s.id===id);
    if(!game?.myStatus||game.status!=='open'||game.ended)return;
    selected=id;populate(game);dialog.showModal();
  }
  function sync(){
    if(requested){
      const id=requested;
      requested=null;
      if(el('games').classList.contains('hide'))return;
      const game=sessions.find(g=>g.id===id);
      if(!game||game.ended||game.status!=='open')message(tr('This game is no longer available.'));
      else if(game.myStatus)open(id);
      else openRegistration(id);
    }
    if(!dialog.open)return;
    const game=sessions.find(g=>g.id===selected);
    if(!game?.myStatus||game.status!=='open'||game.ended){dialog.close();return}
    populate(game);
  }
  el('copyGame').onclick=async()=>{
    try{
      await navigator.clipboard.writeText(link);
      el('copyStatus').textContent=tr('Link copied.');
    }catch{
      const field=el('manualLink');
      field.value=link;field.hidden=false;field.focus();field.select();
    }
  };
  dialog.addEventListener('close',()=>{
    if(fileUrl)URL.revokeObjectURL(fileUrl);
    fileUrl=last=selected=null;
  });
  window.addEventListener('hashchange',()=>{
    requested=linkedId();
    if(requested){dialog.close();el('registerDialog').close();tab('games')}
  });
  return {open,sync,linkedId};
})();