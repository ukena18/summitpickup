const reviews=(()=>{
  const dialog=$('reviewDialog'),form=$('reviewForm'),select=$('reviewGame');
  let published=[],queue=[],choices=[],limit=3,adminVersion=0,feedVersion=0,formVersion=0;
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
    item.append(stars,element('p',comment),element('strong',name));
    if(privateView){
      const controls=element('div','','admin-actions');
      item.append(element('p',review.date+' · '+formatGameTime(review.start)+' · '+review.location+' · '+tr(review.status),'small muted'));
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
    $('ratingSummary').textContent=count?'★ '+average.toLocaleString(siteLanguage.locale,{minimumFractionDigits:1,maximumFractionDigits:1})+' / 5 · '+tr('Reviews')+' · '+count:tr('Played with us? Share your experience after Josh confirms attendance.');
    $('reviewCards').replaceChildren(...published.slice(0,limit).map(r=>card(r)));
    $('moreReviews').classList.toggle('hide',count<=limit);
  }
  async function refresh(){
    const token=++feedVersion;
    try{
      const result=await api({action:'publicReviews'});
      if(token!==feedVersion)return;
      published=result.reviews;draw();
    }catch{if(token===feedVersion)$('ratingSummary').textContent=tr('Reviews unavailable. Please try again later.')}
  }
  $('moreReviews').onclick=()=>{limit+=6;draw()};
  function drawAdmin(){
    const pending=queue.filter(r=>r.status==='pending').length;
    $('reviewAdminStatus').textContent=tr('Pending approval')+' · '+pending+' / '+queue.length;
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
      queue=result.reviews.sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending'));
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
    const selected=choices.find(g=>g.id===select.value);
    $('publicReviewer').textContent=selected?tr('Public name')+' · '+selected.name:'';
  }
  select.onchange=preview;
  $('writeReview').onclick=()=>open();
  $('reviewClose').onclick=()=>dialog.close();
  async function open(id){
    const token=++formVersion;
    form.reset();form.classList.add('hide');dialog.showModal();
    $('reviewStatus').textContent=tr('Loading…');
    try{
      const result=await player('reviewGames');
      if(token!==formVersion)return;
      choices=result.games;
      if(!choices.length || (id&&!choices.some(g=>g.id===id))){
        $('reviewStatus').textContent=tr('No games available to review. Use your signup browser after Josh marks you present. One review per game.');
        return;
      }
      select.replaceChildren(...choices.map(g=>new Option(g.date+' · '+formatGameTime(g.start)+' · '+g.location,g.id)));
      if(id)select.value=id;
      preview();form.classList.remove('hide');$('reviewStatus').textContent='';
    }catch(err){if(token===formVersion)$('reviewStatus').textContent=tr(err.message)}
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    const token=formVersion;
    $('sendReview').disabled=true;
    try{
      await player('submitReview',{sessionId:select.value,rating:Number(form.elements.rating.value),comment:$('reviewText').value});
      if(token===formVersion){
        form.classList.add('hide');
        $('reviewStatus').textContent=tr('Thank you! Josh will check your review before publishing it.');
      }
      load(true);
    }catch(err){if(token===formVersion)$('reviewStatus').textContent=tr(err.message)}
    finally{$('sendReview').disabled=false}
  };
  document.addEventListener('pagechange',e=>{if(e.detail==='home')refresh()});
  document.addEventListener('languagechange',()=>{draw();preview();if(organizerSecret&&queue.length)drawAdmin()});
  refresh();
  return {open};
})();
