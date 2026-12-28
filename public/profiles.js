const playerProfiles=(()=>{
  const dialog=$('profileDialog'),form=$('profileForm'),reset=$('resetPinDialog');
  const changeForm=$('changePinForm');
  const nameForm=$('editNameForm');
  function changeMode(show,editingName=false){
    changeForm.reset();
    nameForm.reset();
    nameForm.classList.toggle('hide',!editingName);
    $('profileError').textContent=$('pinSaved').textContent='';
    $('playerActions').classList.toggle('hide',show||editingName);
    changeForm.classList.toggle('hide',!show);
    if(show)$('currentPin').focus();
  }
  function syncName(name,phone=identity.phone){setIdentity({...identity,name,phone})}
  $('editProfileName').onclick=()=>{
    changeMode(false,true);
    $('editedName').value=identity.name;
    $('editedName').select();
  };
  $('cancelName').onclick=()=>{changeMode(false);$('editProfileName').focus()};
  nameForm.onsubmit=async e=>{
    e.preventDefault();
    if(!identity.profile||nameForm.inert)return;
    const current=identity;
    nameForm.inert=true;
    try{
      const {name}=await api({action:'playerRename',playerId:current.id,playerSecret:current.secret,name:$('editedName').value});
      if(identity.secret!==current.secret)return;
      syncName(name);
      changeMode(false);
      $('pinSaved').textContent=tr('Name saved.');
      $('editProfileName').focus();
      await load(true);
    }catch(err){$('profileError').textContent=err.message}
    finally{nameForm.inert=false}
  };
  $('changePin').onclick=()=>changeMode(true);
  $('backToProfile').onclick=()=>changeMode(false);
  changeForm.onsubmit=async e=>{
    e.preventDefault();
    if(!identity.profile)return;
    const newPin=$('personalPin').value, pin=$('currentPin').value;
    if(newPin!==$('confirmPersonalPin').value){$('profileError').textContent=tr('PINs do not match.');return}
    if(newPin===pin){$('profileError').textContent=tr('Choose a different PIN.');return}
    $('profileError').textContent='';
    changeForm.inert=true;
    try{
      await api({action:'playerChangePin',playerId:identity.id,playerSecret:identity.secret,pin,newPin});
      changeMode(false);
      $('pinSaved').textContent=tr('Your PIN has been changed.');
      $('changePin').focus();
    }catch(err){
      $('profileError').textContent=err.message;
      $('currentPin').value='';
    }finally{changeForm.inert=false}
  };
  let creating=false,target=null,people=[],selected=null,version=0;
  function draw(){
    const signed=!!identity.profile;
    const label=tr(signed?'Your player profile':'Sign in');
    $('profileButton').setAttribute('aria-label',label);
    $('profileButton').title=label;
    $('profileButton').classList.toggle('signed',signed);
    $('profileButton').querySelector('span').textContent=signed?identity.name.split(' ')[0]:label;
    $('profileSigned').classList.toggle('hide',!signed);
    $('profileGuest').classList.toggle('hide',signed);
    $('signedName').textContent=signed?identity.name:'';
    $('signedPhone').textContent=signed?identity.phone:'';
    $('profileInitials').textContent=signed?identity.name.split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase():'';
    $('profileSubmit').textContent=tr(creating?'Create profile':'Sign in');
  }
  function mode(create){
    creating=create;
    $('profileNameLabel').classList.toggle('hide',!create);
    $('profileName').disabled=!create;
    $('profilePin').autocomplete=create?'new-password':'current-password';
    $('signInMode').setAttribute('aria-pressed',String(!create));
    $('signUpMode').setAttribute('aria-pressed',String(create));
    $('profileError').textContent='';
    draw();
  }
  function open(gameId=null){
    target=gameId;
    mode(false);
    $('profileName').value=identity.name||'';
    dialog.showModal();
    if(!identity.profile)$('profilePhone').focus();
  }
  function setIdentity(next){
    identity=next;
    localStorage.setItem(key,JSON.stringify(next));
    draw();
  }
  function expire(){
    if(!identity.profile)return;
    changeMode(false);
    setIdentity({id:crypto.randomUUID(),secret:crypto.randomUUID()+crypto.randomUUID(),name:''});
    $('registerDialog').close();
    $('registerPhone').value=$('registerName').value='';
    $('reviewDialog').close();
    for(const g of sessions){
      g.myStatus=null;
      delete g.myMove;delete g.myHourId;delete g.myHourSeen;delete g.mySubstitute;delete g.reviewed;
    }
    render();
    message(tr('Sign in again to access your games.'));
    load(true);
  }
  async function logout(){
    const current=identity;
    try{
      await api({action:'playerLogout',playerId:current.id,playerSecret:current.secret});
    }catch(e){console.warn('Could not end remote session')}
    if(localStorage.getItem(key) && JSON.parse(localStorage.getItem(key)).id===current.id)localStorage.removeItem(key);
    location.reload();
  }
  $('profileButton').onclick=()=>open();
  $('playerLogout').onclick=logout;
  $('myGames').onclick=()=>{dialog.close();tab('games')};
  $('signInMode').onclick=()=>mode(false);
  $('signUpMode').onclick=()=>mode(true);
  $('closeProfile').onclick=()=>dialog.close();
  dialog.onclose=()=>{form.reset();changeMode(false);target=null};
  form.onsubmit=async e=>{
    e.preventDefault();
    const game=target;
    $('profileSubmit').disabled=true;
    $('profileError').textContent='';
    try{
      const data=await api({action:creating?'playerSignup':'playerLogin',phone:$('profilePhone').value,
        pin:$('profilePin').value,name:$('profileName').value,playerId:identity.id,playerSecret:identity.secret});
      setIdentity(data.identity);
      dialog.close();
      if(await load(true) && game && identity.profile){
        if(game.review){reviews.open(game.id);return}
        const info=signupInfo(game);
        if(info && !info.blocked)openRegistration(game);
      }
    }catch(err){$('profileError').textContent=err.message}
    finally{$('profileSubmit').disabled=false}
  };
  window.addEventListener('storage',e=>{
    if(e.key===key && e.newValue!==JSON.stringify(identity))location.reload();
  });
  const editor=$('editPlayerDialog'),editForm=$('adminProfileForm');
  let editing=null;
  $('cancelPlayerEdit').onclick=$('closePlayerEdit').onclick=()=>editor.close();
  editor.onclose=()=>{editing=null;editForm.reset();$('playerEditError').textContent=''};
  editForm.onsubmit=async e=>{
    e.preventDefault();
    if(!organizerSecret||!editing||editForm.inert)return;
    const original=editing;
    editForm.inert=true;
    try{
      const {player}=await api({action:'adminEditProfile',adminSecret:organizerSecret,originalPhone:original.phone,
        name:$('adminProfileName').value,phone:$('adminProfilePhone').value});
      if(!organizerSecret)return;
      if(editing===original)editor.close();
      $('profileSearch').value='';
      await fetchPlayers();
      if(!organizerSecret)return;
      $('profileAdminStatus').textContent=player.name+' · '+tr('Profile updated.');
      await load(true);
      if(organizerSecret)for(const id of Object.keys(playerRosters)){
        if($('players-'+id)?.previousElementSibling?.getAttribute('aria-expanded')==='true')
          managePlayers(id,adminSessions.some(g=>g.id===id&&g.archived));
      }
    }catch(err){if(editing===original)$('playerEditError').textContent=err.message}
    finally{editForm.inert=false}
  };
  function showPlayers(){
    const list=$('profileList'),q=$('profileSearch').value.trim().toLowerCase();
    const digits=q.replace(/\D/g,'');
    list.replaceChildren();
    for(const p of people){
      if(q && !p.name.toLowerCase().includes(q) && !(digits && p.phone.includes(digits)))continue;
      const row=document.createElement('div'),name=document.createElement('strong'),button=document.createElement('button');
      row.className='gift-entry';
      name.textContent=p.name+' · '+p.phone;
      button.className='secondary';
      button.textContent=tr(p.active?'Reset PIN':'Set PIN');
      button.onclick=()=>{
        selected=p;
        $('resetPerson').textContent=name.textContent;
        $('pinError').textContent='';
        reset.showModal();$('newPin').focus();
      };
      const actions=document.createElement('div'),edit=document.createElement('button');
      edit.textContent=tr('Edit profile');
      edit.onclick=()=>{
        editing=p;
        $('adminProfileName').value=p.name;
        $('adminProfilePhone').value=p.phone;
        editor.showModal();
        $('adminProfileName').focus();
      };
      actions.className='admin-actions';
      actions.append(edit,button);
      row.append(name,actions);list.append(row);
    }
    if(!list.childElementCount)list.textContent=tr('No matching players.');
  }
  async function fetchPlayers(){
    const request=++version;
    $('profileAdminStatus').textContent=tr('Loading…');
    try{
      const data=await api({action:'adminProfiles',adminSecret:organizerSecret});
      if(request!==version||!organizerSecret)return;
      people=data.players;
      $('profileAdminStatus').textContent='';
      showPlayers();
    }catch(err){if(request===version)$('profileAdminStatus').textContent=err.message}
  }
  $('profilesButton').addEventListener('click',fetchPlayers);
  $('profileSearch').oninput=showPlayers;
  $('closeResetPin').onclick=()=>reset.close();
  reset.onclose=()=>{selected=null;$('resetPinForm').reset();$('resetPerson').textContent=''};
  $('resetPinForm').onsubmit=async e=>{
    e.preventDefault();
    if(!selected||!organizerSecret)return;
    if($('newPin').value!==$('repeatPin').value){$('pinError').textContent=tr('PINs do not match.');return}
    const person=selected,button=e.target.querySelector('button');
    button.disabled=true;
    try{
      await api({action:'adminResetPin',adminSecret:organizerSecret,phone:person.phone,pin:$('newPin').value});
      if(!organizerSecret)return;
      person.active=true;reset.close();showPlayers();
      $('profileAdminStatus').textContent=person.name+' · '+tr('PIN saved. Share it privately.');
      if(identity.phone===person.phone)expire();
    }catch(err){$('pinError').textContent=err.message}
    finally{button.disabled=false}
  };
  document.addEventListener('adminlogout',()=>{
    version++;people=[];reset.close();editor.close();$('profileList').replaceChildren();
    $('profileSearch').value=$('profileAdminStatus').textContent='';
  });
  document.addEventListener('languagechange',()=>{draw();if(organizerSecret)showPlayers()});
  draw();
  return {open,expire,syncName};
})();
