const reviews=(()=>{
  const dialog=$('reviewDialog'),form=$('reviewForm'),picker=$('gamePicker'),track=$('reviewCards');
  const prev=$('reviewPrev'),next=$('reviewNext');
  const measure=new ResizeObserver(entries=>{
    for(const {target} of entries){
      if(target===track){updateNav();continue}
      if(target.classList.contains('short'))target.nextElementSibling.hidden=target.scrollHeight<=target.clientHeight+1;
    }
  });
  let published=[],queue=[],choices=[],selectedId,adminVersion=0,feedVersion=0,formVersion=0;
  const admin=(action,data={})=>api({action,adminSecret:organizerSecret,...data});
  const player=(action,data={})=>api({action,playerId:identity.id,playerSecret:identity.secret,...data});
  function element(tag,text,cls=''){
    const node=document.createElement(tag);
    node.textContent=text;
    node.className=cls;
    return node;
  }
  function card(review,privateView=false){
    const {name,rating,comment}=review;
    const item=element('article','','review-card');
    const stars=element('span','★'.repeat(rating)+'☆'.repeat(5-rating),'review-score');
    stars.setAttribute('role','img');
    stars.setAttribute('aria-label',rating+' / 5');
    const text=element('p',comment);
    item.append(stars,element('strong',name),text);
    if(!privateView){
      text.className='short';
      const toggle=element('button',tr('Read more'),'review-expand');
      toggle.type='button';
      toggle.hidden=true;
      toggle.setAttribute('aria-expanded','false');
      toggle.onclick=()=>{
        const short=text.classList.toggle('short');
        toggle.textContent=tr(short?'Read more':'Show less');
        toggle.setAttribute('aria-expanded',String(!short));
      };
      item.append(toggle);
      measure.observe(text);
    }
    if(privateView){
      const controls=element('div','','admin-actions');
      item.append(element('p',(review.date?review.date+' · '+formatGameTime(review.start)+' · '+review.location:tr('General review'))+' · '+tr(review.status),'small muted'));
      for(const [status,label] of [['published','Publish review'],['hidden','Hide review']]){
        if(status===review.status)continue;
        const button=element('button',tr(label),status==='hidden'?'secondary':'');
        button.type='button';
        button.onclick=async()=>{
          const token=adminVersion;
          for(const b of controls.children)b.disabled=true;
          try{
            await admin('adminReviewStatus',{id:review.id,status});
            if(token!==adminVersion)return;
            review.status=status;
            drawAdmin();refresh();
          }catch(err){
            if(token===adminVersion)$('reviewAdminStatus').textContent=tr(err.message);
          }finally{for(const b of controls.children)b.disabled=false}
        };
        controls.append(button);
      }
      item.append(controls);
    }
    return item;
  }
  function draw(){
    const count=published.length;
    const average=count?published.reduce((sum,r)=>sum+r.rating,0)/count:0;
    $('ratingSummary').textContent=count?'★ '+average.toLocaleString(siteLanguage.locale,{minimumFractionDigits:1,maximumFractionDigits:1})+' / 5 · '+tr('Reviews')+' · '+count:tr('Sign in to leave a review.');
    measure.disconnect();
    track.replaceChildren(...published.map(r=>card(r)));
    track.scrollLeft=0;
    measure.observe(track);
    updateNav();
  }
  async function refresh(){
    const token=++feedVersion;
    try{
      const result=await api({action:'publicReviews'});
      if(token!==feedVersion)return;
      published=result.reviews;draw();
    }catch{if(token===feedVersion)$('ratingSummary').textContent=tr('Reviews unavailable. Please try again later.')}
  }
  function step(){
    return track.firstElementChild.getBoundingClientRect().width+parseFloat(getComputedStyle(track).columnGap);
  }
  function updateNav(){
    const overflow=track.scrollWidth>track.clientWidth+1 && track.clientWidth>0;
    $('reviewNav').classList.toggle('hide',!overflow);
    if(!overflow)return;
    const first=Math.round(track.scrollLeft/step())+1;
    const last=Math.min(published.length,first+Math.round(track.clientWidth/step())-1);
    $('reviewRange').textContent=(first===last?first:first+'–'+last)+' / '+published.length;
    prev.disabled=first<=1;
    next.disabled=last>=published.length;
  }
  track.addEventListener('scroll',updateNav,{passive:true});
  for(const [button,dir] of [[prev,-1],[next,1]]){
    button.onclick=()=>track.scrollBy({left:dir*step(),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  function drawAdmin(){
    const live=queue.filter(r=>r.status==='published').length;
    $('reviewAdminStatus').textContent=tr('published')+' · '+live+' / '+queue.length;
    $('reviewExport').disabled=!queue.length;
    $('adminReviews').replaceChildren(...queue.map(r=>card(r,true)));
  }
  async function inbox(){
    const token=++adminVersion;
    $('reviewExport').disabled=true;
    $('reviewAdminStatus').textContent=tr('Loading…');
    $('adminReviews').replaceChildren();
    queue=[];
    try{
      const result=await admin('adminReviews');
      if(token!==adminVersion)return;
      queue=result.reviews;
      drawAdmin();
    }catch(err){if(token===adminVersion)$('reviewAdminStatus').textContent=tr(err.message)}
  }
  $('reportsButton').addEventListener('click',inbox);
  $('reviewExport').onclick=()=>{
    if(!organizerSecret||!queue.length)return;
    const header=['Date','Start time','Location','Player','Phone number','Rating','Comment','Status','Submitted (UTC)'].map(tr);
    header[1]+=' (MT)';
    downloadCSV([header,...queue.map(r=>[r.date,r.start,r.location,r.name,r.phone,r.rating,r.comment,tr(r.status),r.created])],'summit-player-reviews.csv');
  };
  document.addEventListener('adminlogout',()=>{
    adminVersion++;queue=[];$('adminReviews').replaceChildren();$('reviewAdminStatus').textContent='';
    $('reviewInbox').open=false;$('reviewExport').disabled=true;
  });
  function preview(){
    const selected=choices.find(g=>g.id===selectedId);
    if(!selected)return;
    const label=g=>{
      if(g.reviewId)return [element('strong',tr('Edit review')+' · '+'★'.repeat(g.rating)),element('span',g.comment.slice(0,54)+(g.comment.length>54?'…':''))];
      if(!g.id)return [element('strong',tr('General review'))];
      const date=new Date(g.date+'T12:00:00').toLocaleDateString(siteLanguage.locale,{weekday:'short',month:'short',day:'numeric',year:'numeric'});
      return [element('strong',date+' · '+formatGameTime(g.start)),element('span',g.location)];
    };
    $('reviewHint').textContent=tr(choices[0].reviewId?'Select a review to edit.':choices.length===1?'Share your experience':'Write a new review or select one to edit.');
    $('reviewTitle').textContent=tr(selected.reviewId?'Edit review':'Leave a review');
    $('sendReview').textContent=tr(selected.reviewId?'Save changes':'Submit review');
    $('reviewGame').replaceChildren(...label(selected));
    $('gameOptions').replaceChildren(...choices.map(g=>{
      const option=element('button','');
      option.type='button';
      option.append(...label(g));
      option.setAttribute('aria-pressed',String(g.id===selectedId));
      option.onclick=()=>{
        if(selectedId!==g.id)select(g);
        picker.open=false;
        preview();
        picker.querySelector('summary').focus();
      };
      return option;
    }));
    $('publicReviewer').textContent=selected?tr('Public name')+' · '+selected.name:'';
  }
  dialog.addEventListener('click',e=>{if(!picker.contains(e.target))picker.open=false});
  dialog.addEventListener('cancel',e=>{
    if(picker.open){e.preventDefault();picker.open=false;picker.querySelector('summary').focus()}
  });
  $('pastReviews').onclick=()=>{$('profileDialog').close();open()};
  $('writeReview').onclick=()=>open();
  $('reviewClose').onclick=()=>dialog.close();
  function select(choice){
    selectedId=choice.id;
    form.reset();
    $('reviewText').value=choice.comment||'';
    if(choice.rating)form.elements.rating.value=String(choice.rating);
    $('reviewStatus').textContent='';
  }
  async function open(id){
    if(!identity.profile){playerProfiles.open({review:true,id});return}
    const token=++formVersion;
    picker.open=false;
    form.reset();form.classList.add('hide');dialog.showModal();
    $('reviewStatus').textContent=tr('Loading…');
    try{
      const result=await player('reviewGames');
      if(token!==formVersion)return;
      choices=[
        ...(result.canCreate?[{id:'',name:result.name},...result.games.map(g=>({...g,name:result.name}))]:[]),
        ...result.mine.map(r=>({...r,reviewId:r.id,name:result.name}))
      ];
      select(choices.find(g=>g.id===id)||choices[0]);

      preview();form.classList.remove('hide');$('reviewStatus').textContent='';
    }catch(err){if(token===formVersion)$('reviewStatus').textContent=tr(err.message)}
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    const token=formVersion;
    $('sendReview').disabled=true;
    try{
      const choice=choices.find(g=>g.id===selectedId);
      const result=await player('submitReview',{...(choice.reviewId?{reviewId:choice.reviewId}:{sessionId:selectedId}),rating:Number(form.elements.rating.value),comment:$('reviewText').value});
      if(token===formVersion){
        form.classList.add('hide');
        $('reviewStatus').textContent=tr(result.status==='hidden'?'Review saved.':choice.reviewId?'Review updated.':'Thank you! Your review is live.');
      }
      refresh();
      load(true);
    }catch(err){if(token===formVersion)$('reviewStatus').textContent=tr(err.message)}
    finally{$('sendReview').disabled=false}
  };
  document.addEventListener('pagechange',e=>{if(e.detail==='home')refresh()});
  document.addEventListener('languagechange',()=>{draw();preview();if(organizerSecret&&queue.length)drawAdmin()});
  refresh();
  return {open};
})();
