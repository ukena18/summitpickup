(() => {
  const rail=$('adminRail'), toggle=$('railToggle'), menu=$('adminMenu');
  const drawer=$('adminDrawer'), trigger=$('drawerToggle');
  const mobile=matchMedia('(max-width: 900px)');
  const paths={
    railToggle:'M4 4h16v16H4z M10 4v16 M16 9l-3 3 3 3',
    drawerToggle:'M3 6h18M3 12h18M3 18h18',
    archiveButton:'M3 4h18v5H3z M5 9v11h14V9 M10 13h4',
    overviewButton:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    scheduleButton:'M3 5h18v16H3z M3 10h18 M7 3v4 M17 3v4 M12 13v5 M9.5 15.5h5',
    profilesButton:'M16 21v-2a6 6 0 0 0-12 0v2 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M18 8v6 M15 11h6',
    policiesButton:'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
    libraryButton:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
    impactButton:'M3 20h18 M6 16v-4 M12 16V4 M18 16V8',
    reportsButton:'M6 3h12v18H6z M9 8h6 M9 12h6 M9 16h4',
    activityButton:'M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l3 2',
    supportButton:'M12 21 4 13C-2 6 6 0 12 7c6-7 14-1 8 6Z',
    makeInvoice:'M5 3h14v18l-3.5-2L12 21l-3.5-2L5 21Z M9 8h6 M9 12h6 M9 16h3',
    adminLogout:'M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5'
  };
  for(const [id,path] of Object.entries(paths)){
    const button=$(id);
    if(menu.contains(button)){
      const label=document.createElement('span');
      label.append(...button.childNodes);
      button.append(label);
    }
    button.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>');
  }
  function labels(){
    const collapsed=$('admin').classList.contains('compact-menu');
    toggle.setAttribute('aria-expanded',String(!collapsed));
    toggle.title=toggle.querySelector('span').textContent=tr(collapsed?'Expand menu':'Collapse menu');
    for(const button of menu.querySelectorAll('button'))button.title=button.textContent.trim();
  }
  toggle.onclick=()=>{
    const compact=$('admin').classList.toggle('compact-menu');
    try{localStorage.setItem('compact-admin-menu',String(compact))}catch{}
    labels();
  };
  try{$('admin').classList.toggle('compact-menu',localStorage.getItem('compact-admin-menu')==='true')}catch{}
  labels();
  document.addEventListener('languagechange',labels);
  function close(){
    drawer.close();
    trigger.setAttribute('aria-expanded','false');
  }
  function layout(){
    close();
    (mobile.matches?drawer:rail).append(menu);
  }
  layout();
  mobile.addEventListener('change',layout);
  trigger.onclick=()=>{
    drawer.showModal();
    trigger.setAttribute('aria-expanded','true');
    menu.querySelector('[aria-pressed=true]').focus();
  };
  $('drawerClose').onclick=close;
  drawer.addEventListener('close',()=>trigger.setAttribute('aria-expanded','false'));
  drawer.addEventListener('click',e=>{
    if(e.target===drawer && e.clientX>=drawer.getBoundingClientRect().right)close();
  });
  menu.addEventListener('click',e=>{
    if(!e.target.closest('button'))return;
    if(drawer.open)close();
    if(e.isTrusted && e.target.closest('.support-tabs') && $('admin').getBoundingClientRect().top<0)
      $('admin').scrollIntoView({block:'start'});
  },true);
  document.addEventListener('adminlogout',close);
  document.addEventListener('pagechange',close);
})();
