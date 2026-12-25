(()=>{
  const el=id=>document.getElementById(id);
  const language=()=>document.documentElement.lang;
  function showRules(box,rules,lang){
    box.replaceChildren();
    for(const rule of rules){
      const content=rule[lang]||rule.en;
      const title=document.createElement('h2'),text=document.createElement('p');
      title.textContent=content.title;
      text.textContent=content.body;
      title.lang=text.lang=rule[lang]?lang:'en';
      text.style.whiteSpace='pre-line';
      box.append(title,text);
    }
  }
  const published=el('publishedRules');
  if(published){
    const version=new URLSearchParams(location.search).get('version');
    fetch('/.netlify/functions/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'getPolicies',version})})
      .then(async response=>{
        if(!response.ok)throw Error();
        const {rules}=await response.json();
        const draw=()=>showRules(published,rules,language());
        draw();
        document.addEventListener('languagechange',draw);
      }).catch(()=>{published.textContent=tr('Unable to load policies. Please refresh.')});
    return;
  }
  const form=el('policiesForm'),rows=el('policyRows'),preview=el('policyPreview'),locale=el('policyLocale');
  const status=el('policiesStatus'),error=el('policyError');
  let draft=null,snapshot='',previewing=false,request=0;
  const dirty=()=>draft && JSON.stringify(draft.rules)!==snapshot;
  function render(expand=-1){
    const lang=locale.value;
    rows.replaceChildren();
    rows.classList.toggle('hide',previewing);
    preview.classList.toggle('hide',!previewing);
    el('policyPreviewButton').textContent=tr(previewing?'Edit':'Preview');
    el('addPolicy').classList.toggle('hide',previewing||lang!=='en');
    el('addPolicy').disabled=draft.rules.length>=40;
    el('publishPolicy').disabled=!dirty();
    if(previewing){
      showRules(preview,draft.rules,lang);
      const waiver=document.querySelector('#policyAgreement a:last-child').cloneNode(false);
      waiver.textContent=tr('Sign the player waiver ↗');
      preview.append(waiver);
      return;
    }
    draft.rules.forEach((rule,index)=>{
      const row=document.createElement('details');
      const summary=document.createElement('summary');
      const heading=()=>summary.textContent=(index+1)+' · '+(rule[lang]?.title||rule.en.title||tr('New rule'));
      heading();row.append(summary);
      const title=document.createElement('input'),body=document.createElement('textarea');
      for(const [input,key,label,max] of [[title,'title','Rule title',120],[body,'body','Description',2000]]){
        const field=document.createElement('label');
        field.textContent=tr(label);
        input.maxLength=max;
        input.value=rule[lang]?.[key]||'';
        if(lang!=='en')input.placeholder=rule.en[key];
        field.append(input);row.append(field);
        input.oninput=()=>{
          if(lang==='en' && rule.en[key]!==input.value){
            delete rule.es;delete rule.de;
          }
          if(lang!=='en' && !title.value&&!body.value)delete rule[lang];
          else rule[lang]={title:title.value,body:body.value};
          heading();
          error.textContent='';
          el('publishPolicy').disabled=!dirty();
        };
      }
      if(lang==='en'){
        const remove=document.createElement('button');
        remove.type='button';remove.className='danger';remove.textContent=tr('Remove');
        remove.disabled=draft.rules.length===1;
        remove.onclick=()=>{
          if(window.confirm(tr('Remove this rule from the draft?'))){
            draft.rules.splice(index,1);render();
          }
        };
        row.append(remove);
      }
      rows.append(row);
      if(index===expand){row.open=true;title.focus()}
    });
  }
  el('policiesButton').addEventListener('click',async()=>{
    if(dirty()||!organizerSecret)return;
    const token=++request;
    form.classList.add('hide');
    status.textContent=tr('Loading…');
    try{
      const data=await api({action:'getPolicies'});
      if(token!==request||!organizerSecret)return;
      draft=data;snapshot=JSON.stringify(data.rules);
      locale.value=language();previewing=false;
      status.textContent=error.textContent='';
      form.classList.remove('hide');render();
    }catch(e){if(token===request)status.textContent=e.message}
  });
  locale.onchange=()=>render();
  el('addPolicy').onclick=()=>{
    draft.rules.push({en:{title:'',body:''}});render(draft.rules.length-1);
  };
  el('policyPreviewButton').onclick=()=>{previewing=!previewing;render()};
  el('discardPolicy').onclick=()=>{
    if(dirty()&&!window.confirm(tr('Discard changes?')))return;
    draft=null;el('policiesButton').click();
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!dirty()||!organizerSecret||form.inert)return;
    for(const [i,rule] of draft.rules.entries()){
      for(const [lang,value] of Object.entries(rule)){
        if(!value.title.trim()||!value.body.trim()){
          locale.value=lang;previewing=false;render(i);
          error.textContent=tr('Enter a title and description for each rule.');return;
        }
      }
    }
    if(!window.confirm(tr('Publish these rules for new signups?')))return;
    const token=++request;
    form.inert=true;
    try{
      const data=await api({action:'adminPublishPolicies',adminSecret:organizerSecret,version:draft.version,rules:draft.rules});
      if(token!==request)return;
      draft=data;snapshot=JSON.stringify(data.rules);
      latestPolicyVersion=data.version;
      error.textContent='';
      status.textContent=tr('Policies published.');
      render();status.scrollIntoView({block:'center'});
    }catch(err){if(token===request)error.textContent=err.message}
    finally{form.inert=false}
  };
  document.addEventListener('adminlogout',()=>{
    request++;draft=null;snapshot='';rows.replaceChildren();preview.replaceChildren();
    status.textContent=error.textContent='';form.classList.add('hide');
  });
})();
