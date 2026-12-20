function showMisses(entries) {
  const list=$('missedList');
  list.replaceChildren();
  if(!entries.length) list.textContent=tr('No recorded no-shows.');
  for(const {name,games} of entries) {
    const row=document.createElement('div');
    row.className='attendance-player';
    const title=document.createElement('strong');
    title.textContent=name+' · '+games.length+(games.length>=2?' · '+tr('Repeated no-shows'):'');
    if(games.length>=2) title.className='pill';
    const dates=document.createElement('span');
    dates.className='small muted';
    dates.textContent=games.map(id=>adminSessions.find(s=>s.id===id)).filter(Boolean)
      .map(s=>s.date+' '+formatGameTime(s.start)).reverse().join(' · ');
    row.append(title,dates);
    list.append(row);
  }
}

(()=>{
  const form=$('venueForm'), select=$('savedVenue'), cards=$('venueCards');
  let venues=[], media, editId, revision=0, request=0;
  const call=(action,data={})=>api({action,adminSecret:organizerSecret,...data});
  function button(label,run){
    const b=document.createElement('button');
    b.type='button';b.className='secondary';b.textContent=tr(label);b.onclick=run;
    return b;
  }
  function images(box,data,editing=false){
    box.replaceChildren();
    function image(src,index){
      const item=document.createElement('div'),img=document.createElement('img');
      img.src=src;
      img.alt=tr(index<0?'Parking map image':'Entrance photo');
      item.append(img);
      if(editing)item.append(button('Remove',()=>{
        if(index<0)data.map='';else data.photos.splice(index,1);
        images(box,data,true);
      }));
      box.append(item);
    }
    if(data.map)image(data.map,-1);
    data.photos.forEach(image);
  }
  function close(){
    revision++;
    editId=null;media={photos:[],map:''};
    form.reset();form.classList.add('hide');
    $('vPreview').replaceChildren();$('vError').textContent='';
    $('vSave').disabled=$('vPhotos').disabled=$('vMap').disabled=false;
    $('newVenue').disabled=false;
    cards.classList.remove('hide');
  }
  function open(v={},data={photos:[],map:''}){
    close();
    media=data;editId=v.id;
    $('newVenue').disabled=true;
    cards.classList.add('hide');
    form.classList.remove('hide');
    $('vName').value=v.name||'';$('vAddress').value=v.address||'';
    $('vParking').value=v.parking||'';$('vField').value=v.field||'auto';$('vUrl').value=v.url||'';
    images($('vPreview'),media,true);
    $('vName').focus();
  }
  function use(v){
    if(!v)return;
    select.value=v.id;
    $('location').value=v.name;
    $('venue').value=v.field;
  }
  function draw(){
    const selected=select.value;
    select.replaceChildren(new Option(tr('Choose a location'),''));
    cards.replaceChildren();
    if(!venues.length)cards.textContent=tr('No saved locations yet.');
    for(const v of venues){
      select.add(new Option(v.name+(v.address?' · '+v.address:''),v.id));
      const card=document.createElement('article');
      card.className='admin-card';
      const name=document.createElement('strong');
      name.textContent=v.name;
      card.append(name);
      for(const value of [v.address,v.parking]){
        if(!value)continue;
        const p=document.createElement('p');p.className='small muted';p.textContent=value;card.append(p);
      }
      const actions=document.createElement('div'),gallery=document.createElement('div');
      gallery.className='venue-media';actions.className='admin-actions';
      if(v.url||v.address){
        const link=document.createElement('a');
        link.href=v.url||'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(v.address);
        link.target='_blank';link.rel='noopener noreferrer';link.textContent=tr('Map')+' ↗';
        actions.append(link);
      }
      async function fetchImages(editing){
        if(!editing && gallery.childElementCount){gallery.replaceChildren();return}
        const token=revision;
        try{
          const data=await call('adminVenueImages',{id:v.id});
          if(token!==revision||!organizerSecret)return;
          if(editing)open(v,data);else images(gallery,data);
        }catch(e){if(token===revision)$('libraryStatus').textContent=tr(e.message)}
      }
      if(v.photoCount||v.hasMap)actions.append(button('View images',()=>fetchImages(false)));
      actions.append(button('Schedule a game',()=>{
        resetEditor();use(v);$('scheduleButton').click();$('date').focus();
      }),button('Edit',()=>fetchImages(true)),button('Remove',async()=>{
        if(!confirm(tr('Remove this saved location? Existing games will stay unchanged.')))return;
        const token=revision;
        try{
          await call('adminVenueRemove',{id:v.id});
          if(token===revision)refresh();
        }catch(e){if(token===revision)$('libraryStatus').textContent=tr(e.message)}
      }));
      card.append(actions,gallery);cards.append(card);
    }
    if(venues.some(v=>v.id===selected))select.value=selected;
  }
  async function refresh(){
    if(!organizerSecret)return;
    const token=++request;
    $('libraryStatus').textContent=tr('Loading…');
    try{
      const result=await call('adminVenues');
      if(token!==request)return;
      venues=result.venues;draw();$('libraryStatus').textContent='';
    }catch(e){if(token===request)$('libraryStatus').textContent=tr(e.message)}
  }
  async function resize(file){
    const img=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    const ratio=Math.min(1,1500/Math.max(img.width,img.height));
    canvas.width=Math.max(1,Math.round(img.width*ratio));canvas.height=Math.max(1,Math.round(img.height*ratio));
    const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);img.close();
    for(const quality of [.88,.75,.6,.42]){
      const value=canvas.toDataURL('image/jpeg',quality);
      if(value.length<=550000)return value;
    }
    throw Error();
  }
  for(const input of [$('vPhotos'),$('vMap')])input.onchange=async()=>{
    const files=[...input.files],isMap=input.id==='vMap',token=revision;
    input.value='';
    if(!files.length)return;
    $('vError').textContent='';
    if(!isMap && files.length+media.photos.length>3){$('vError').textContent=tr('Entrance photos (up to 3)');return}
    $('vSave').disabled=$('vPhotos').disabled=$('vMap').disabled=true;
    try{
      const results=[];
      for(const file of files)results.push(await resize(file));
      if(token!==revision)return;
      if(isMap)media.map=results[0];else media.photos.push(...results);
      images($('vPreview'),media,true);
    }catch{if(token===revision)$('vError').textContent=tr('Try a smaller JPEG, PNG or WebP image.')}
    finally{if(token===revision)$('vSave').disabled=$('vPhotos').disabled=$('vMap').disabled=false}
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if($('vSave').disabled)return;
    const token=revision;
    $('vSave').disabled=true;
    try{
      await call('adminVenueSave',{id:editId,name:$('vName').value,field:$('vField').value,
        address:$('vAddress').value,parking:$('vParking').value,url:$('vUrl').value,...media});
      if(token===revision){close();refresh()}
    }catch(e){if(token===revision){$('vError').textContent=tr(e.message);$('vSave').disabled=false}}
  };
  $('newVenue').onclick=()=>open();
  $('vCancel').onclick=close;
  select.onchange=()=>use(venues.find(v=>v.id===select.value));
  for(const id of ['location','venue'])$(id).addEventListener('input',()=>select.value='');
  $('libraryButton').addEventListener('click',refresh);
  $('scheduleButton').addEventListener('click',refresh);
  document.addEventListener('languagechange',draw);
  document.addEventListener('adminlogout',()=>{
    request++;close();venues=[];draw();$('libraryStatus').textContent='';$('missedList').replaceChildren();$('missedGames').open=false;
  });
})();
