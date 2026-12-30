(() => {
  const options = {once:'Give once',monthly:'Give monthly',game:'Sponsor a pickup game',equipment:'Sponsor equipment',rental:'Sponsor indoor field rental'};
  const roles = {games:'Game setup',equipment:'Equipment',outreach:'Community outreach'};
  const editor = $('supportEditor');
  const show = (id,yes) => $(id).classList.toggle('hide',!yes);
  const esc = escapeHTML;
  const text = (id,value) => $(id).textContent = value;
  let ready=false, generation=0, published=false, live=null, sponsors=[], savedReport=null;
  const amount = cents => new Intl.NumberFormat(siteLanguage.locale,{style:'currency',currency:'USD',minimumFractionDigits:0}).format(cents/100);
  const cents = id => Math.round(Number($(id).value)*100)||0;
  const admin = (action,data={}) => api({action,adminSecret:organizerSecret,...data});
  function fields(){
    $('supportLinks').innerHTML=Object.entries(options).map(([key,label])=>
      `<label>${tr(label)}<input type="url" id="link-${key}" placeholder="https://" maxlength="2048" pattern="https://.+" autocomplete="off"></label>`).join('');
  }
  function years(selected=$('supportYear').value){
    const list=Object.keys(impactData||{}).filter(key=>/^\d{4}$/.test(key));
    if(selected && !list.includes(selected)) list.push(selected);
    const select=$('supportYear');
    select.replaceChildren(new Option(tr('No public report'),''),...list.sort().reverse().map(year=>new Option(year,year)));
    select.value=selected;
  }
  function pageData(){
    const year=$('supportYear').value;
    const totals=impactData?.[year] || (savedReport?.year===year ? savedReport : null);
    return {goal:cents('fundGoal'),raised:cents('fundRaised'),year,sponsors,
      report:totals && {year,...totals},
      links:Object.fromEntries(Object.keys(options).map(k=>[k,$('link-'+k).value.trim()]))};
  }
  function report(r){
    if(!r)return '';
    const stats={'Games offered':r.games,'Hours offered':+(r.minutes/60).toFixed(2),'Player visits':r.tracked?r.visits:'—','Estimated players':r.tracked?r.unique:'—'};
    return `<section class="panel annual-report"><span class="home-eyebrow">SUMMIT PICKUP FOOTY · ${esc(r.year)}</span>
      <h3>${tr('Annual impact report')}</h3><dl class="impact-stats">${Object.entries(stats).map(([label,n])=>`<div><dt>${tr(label)}</dt><dd>${n.toLocaleString(siteLanguage.locale)}</dd></div>`).join('')}</dl>
      <p>${tr('Games with attendance recorded')} · ${r.tracked} / ${r.games}</p>
      <button class="secondary" type="button" data-print>${tr('Print or save PDF')}</button></section>`;
  }
  function donationCard(){
    return `<section class="panel donation-card">
      <div class="gift-intro">
        <span class="home-eyebrow">${tr('Support Us')}</span>
        <h1>${tr('Help us keep soccer free in Summit County.')}</h1>
        <p>${tr('Every contribution helps cover field rentals, equipment and community programs.')}</p>
      </div>
      <div class="gift-code">
        <a href="/branding/summit-zelle.jpeg" target="_blank" rel="noopener" aria-label="${tr('Open Zelle QR code')}">
          <img src="/branding/summit-zelle.jpeg" alt="Zelle · SUMMIT PICKUP FOOTY">
        </a>
        <span>${tr('Open Zelle QR code')} ↗</span>
      </div>
      <div class="gift-steps">
        <h2>${tr('Donate with Zelle')}</h2>
        <p>${tr('Scan the code in your banking app or use this email address.')}</p>
        <div class="gift-address"><strong>ukena18@gmail.com</strong><button type="button" data-copy-zelle>${tr('Copy email')}</button></div>
        <p class="gift-check">${tr('Before sending, confirm the amount and check that the recipient is')} <strong>SUMMIT PICKUP FOOTY</strong>.</p>
      </div>
      <div class="gift-tax">
        <h2>${tr('Tax-deductible donations')}</h2>
        <p>${tr('Summit Pickup Footy is an IRS-recognized 501(c)(3) public charity. Contributions are tax-deductible to the extent permitted by U.S. law.')}</p>
        <dl>
          <div><dt>${tr('Legal name')}</dt><dd>Summit Pickup Footy</dd></div>
          <div><dt>${tr('Federal EIN')}</dt><dd>43-3219744</dd></div>
          <div><dt>${tr('Public charity classification')}</dt><dd>170(b)(1)(A)(vi)</dd></div>
          <div><dt>${tr('Exempt since')}</dt><dd><time datetime="2026-11-30">${tr('November 30, 2026')}</time></dd></div>
        </dl>
        <p>${tr('Contact Josh for a donation receipt or a copy of our IRS determination letter.')} <a href="tel:+18142411950">(814) 241-1950</a></p>
        <a href="https://www.irs.gov/charities-non-profits/search-for-tax-exempt-organizations" target="_blank" rel="noopener">${tr('Search IRS records by EIN')} ↗</a>
        <p><em>${tr('Thank you for helping people in Summit County stay active, make friends and feel less alone. These connections support mental well-being.')}</em></p>
      </div>
    </section>`;
  }
  function draw(target,page,preview){
    if(page.zelleOnly){target.innerHTML=donationCard();return}
    const buttons = keys => keys.map(key=>{
      const url=page.links[key],label=tr(options[key]);
      if(!url)return preview?`<button disabled>${label}</button>`:'';
      if(!/^https:\/\//i.test(url))return '';
      return `<a class="home-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
    }).join('');
    const sponsorButtons=buttons(['game','equipment','rental']);
    const percent=page.goal?Math.min(100,page.raised/page.goal*100):0;
    target.innerHTML=`<section class="panel support-hero">
      <span class="home-eyebrow">SUMMIT PICKUP FOOTY</span>
      <h2>${tr('Help us keep soccer free in Summit County.')}</h2>
      <p>${tr('Every contribution helps cover field rentals, equipment and community programs.')}</p>
      <div class="support-actions">${buttons(['once','monthly'])}</div>
      ${page.goal || preview ? `<div class="fund-meter"><div class="row"><strong>${amount(page.raised)} · ${tr('Raised')}</strong>
        <span>${tr('Goal')} · ${amount(page.goal)}</span></div>
        <progress aria-label="${tr('Fundraising progress')}" max="100" value="${percent}"></progress></div>`:''}
    </section>
    ${sponsorButtons?`<section class="panel"><h3>${tr('Sponsorships')}</h3><div class="support-actions sponsor-actions">${sponsorButtons}</div></section>`:''}
    ${page.sponsors.length?`<section class="panel"><h3>${tr('Local sponsors')}</h3><div class="sponsor-logos">
      ${page.sponsors.map(s=>`<div>${s.logo?`<img alt="" src="${esc(s.logo)}">`:''}${esc(s.name)}</div>`).join('')}</div></section>`:''}
    <section class="panel"><h3>${tr('Volunteer with us')}</h3>
      <form class="volunteer-form">
        <label>${tr('Name')}<input name="name" autocomplete="name" maxlength="80" required></label>
        <label>${tr('Email')}<input name="email" type="email" autocomplete="email" maxlength="200" required></label>
        <label>${tr('How would you like to help?')}<select name="role">${Object.entries(roles).map(([k,v])=>`<option value="${k}">${tr(v)}</option>`).join('')}</select></label>
        <p class="small">${tr('Josh will use your email to contact you about volunteering.')}</p>
        <button ${preview?'disabled':''}>${tr('Sign up to volunteer')}</button><p role="status"></p>
      </form></section>${report(page.report)}`;
    const print=target.querySelector('[data-print]');
    if(print)print.onclick=()=>{
      const copy=print.parentElement.cloneNode(true);
      copy.id='supportPrint';
      document.body.append(copy);
      window.print();
      copy.remove();
    };
    const form=target.querySelector('form');
    form.onsubmit=async e=>{
      e.preventDefault();
      if(preview)return;
      const submit=form.querySelector('button'),status=form.querySelector('[role=status]');
      submit.disabled=true;
      try{
        await api({action:'supportVolunteer',...Object.fromEntries(new FormData(form))});
        form.reset();
        status.textContent=tr('Thank you for volunteering!');
      }catch(err){status.textContent=tr(err.message)}
      finally{submit.disabled=false}
    };
  }
  function preview(){if(ready)draw($('supportPreview'),pageData(),true)}
  editor.oninput=preview;
  editor.onchange=preview;
  function sponsorRows(){
    const rows=$('sponsorRows');
    rows.replaceChildren();
    $('addSponsor').disabled=sponsors.length>=8;
    for(const item of sponsors){
      const row=document.createElement('div');
      row.className='sponsor-entry';
      row.innerHTML=`<label>${tr('Business name')}<input required maxlength="80" value="${esc(item.name)}"></label>
        <label>${tr('Logo')}<input type="file" accept="image/png,image/jpeg,image/webp"></label>
        <button type="button" class="secondary">${tr('Remove')}</button>`;
      row.querySelector('input').oninput=e=>{item.name=e.target.value};
      row.querySelector('[type=file]').onchange=e=>{
        const input=e.target,file=input.files[0];
        if(!file)return;
        if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>204800){
          input.value='';text('supportFeedback',tr('Check amounts, secure links and sponsor logos.'));return;
        }
        const reader=new FileReader();
        reader.onload=()=>{item.logo=reader.result;preview()};
        reader.readAsDataURL(file);
      };
      row.querySelector('button').onclick=()=>{sponsors=sponsors.filter(s=>s!==item);sponsorRows();preview()};
      rows.append(row);
    }
  }
  $('addSponsor').onclick=()=>{sponsors.push({name:'',logo:''});sponsorRows();preview()};
  let contacts=[];
  function inbox(entries){
    contacts=entries;
    const box=$('volunteerInbox');
    box.textContent=entries.length?'':tr('No signups yet.');
    for(const v of entries){
      const row=document.createElement('div');
      row.className='sponsor-entry';
      row.innerHTML=`<strong>${esc(v.name)}</strong> · ${tr(roles[v.role])}<br>${esc(v.email)}<br><button type="button" class="secondary">${tr('Remove')}</button>`;
      row.querySelector('button').onclick=async()=>{
        if(!confirm(tr('Remove this signup?')))return;
        try{await admin('supportRemove',{id:v.id});inbox(contacts.filter(c=>c.id!==v.id))}
        catch(err){text('supportMessage',tr(err.message))}
      };
      box.append(row);
    }
  }
  function visibility(){
    text('supportVisibility',tr(published?'Public':'Private draft'));
    show('hideSupport',published);
    show('supportShare',published);
    text('publishSupport',tr(published?'Publish changes':'Publish page'));
    text('supportMessage',tr('Saving a draft never changes the public page. Preview buttons without links are disabled.'));
  }
  async function loadSupport(refreshOnly=false){
    const token=++generation;
    text('supportMessage',tr('Loading…'));
    show('supportRetry',false);
    try{
      const result=await admin('supportAdmin');
      if(token!==generation || !organizerSecret)return;
      published=result.published;
      inbox(result.volunteers);
      visibility();
      if(refreshOnly)return;
      const draft=result.draft;
      fields();
      savedReport=draft?.report;
      years(savedReport?.year||'');
      $('fundGoal').value=(draft?.goal||0)/100;
      $('fundRaised').value=(draft?.raised||0)/100;
      for(const key in options)$('link-'+key).value=draft?.links[key]||'';
      sponsors=draft?.sponsors||[];
      sponsorRows();
      ready=true;
      show('supportWorkspace',true);
      preview();
    }catch(err){if(token===generation){text('supportMessage',tr(err.message));show('supportRetry',true)}}
  }
  $('supportButton').addEventListener('click',()=>{
    if(!ready && organizerSecret)loadSupport();
  });
  $('refreshVolunteers').onclick=()=>loadSupport(true);
  $('supportRetry').onclick=()=>loadSupport(ready);
  async function save(action){
    if(!ready || !organizerSecret)return;
    if(action==='supportPublish'&&!confirm(tr('Publish this preview for everyone, including the selected annual totals?')))return;
    if(action==='supportHide'&&!confirm(tr('Remove the public page but keep your draft?')))return;
    const secret=organizerSecret;
    const {report,...page}=pageData();
    editor.inert=true;
    text('supportFeedback',tr('Loading…'));
    try{
      const result=await admin(action,{page});
      if(secret!==organizerSecret)return;
      published=result.published;
      visibility();
      text('supportFeedback',tr(action==='supportSave'?'Draft saved.':published?'Page published.':'Page is private.'));
      if(action!=='supportSave')publicPage();
    }catch(err){if(secret===organizerSecret)text('supportFeedback',tr(err.message))}
    finally{editor.inert=false}
  }
  editor.onsubmit=e=>{e.preventDefault();save(e.submitter===$('publishSupport')?'supportPublish':'supportSave')};
  $('hideSupport').onclick=()=>save('supportHide');
  document.addEventListener('impactchange',()=>{if(ready){years();preview()}});
  document.addEventListener('languagechange',()=>{
    if(ready){
      const links=pageData().links;
      fields();
      for(const k in links)$('link-'+k).value=links[k];
      sponsorRows();years();visibility();inbox(contacts);preview();
    }
    if(live)draw($('support'),live,false);
  });
  document.addEventListener('adminlogout',()=>{
    generation++;ready=false;sponsors=[];contacts=[];savedReport=null;
    editor.reset();show('supportWorkspace',false);
    for(const id of ['supportMessage','supportVisibility','supportLinks','sponsorRows','supportPreview','volunteerInbox','supportFeedback','supportYear'])$(id).replaceChildren();
    show('supportShare',false);
  });
  $('support').addEventListener('click',async e=>{
    const button=e.target.closest('[data-copy-zelle]');
    if(!button)return;
    const email=button.previousElementSibling;
    try{
      await navigator.clipboard.writeText(email.textContent);
      button.textContent=tr('Copied');
    }catch{
      const range=document.createRange();
      range.selectNodeContents(email);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent=tr('Copy email');
    }
  });
  let publicRequest=0;
  async function publicPage(){
    const request=++publicRequest;
    let next;
    try{next=(await api({action:'supportPublic'})).page}catch{return}
    if(request!==publicRequest)return;
    if(JSON.stringify(next)===JSON.stringify(live))return;
    live=next;
    show('visitSupport',!!live);
    show('supportTab',!!live);
    if(live)draw($('support'),live,false);
    else { $('support').replaceChildren(); if(!$('support').classList.contains('hide'))tab('home'); }
  }
  document.addEventListener('pagechange',e=>{
    if(e.detail==='about'||e.detail==='support')publicPage();
  });
  publicPage().then(()=>{if(live && location.hash==='#support')tab('support')});
})();
