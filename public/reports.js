const downloadCSV = (() => {
  const form=$('attendanceReport');
  let session=0, status, revision=0;
  const call=(action,fields={})=>api({action,adminSecret:organizerSecret,...fields});
  function format(iso) {
    return new Date(iso).toLocaleString(siteLanguage.locale,{
      timeZone:'America/Denver',dateStyle:'medium',timeStyle:'short'
    })+' MT';
  }
  function draw(){
    if(!status)return;
    $('nightlyStatus').textContent = status.daily
      ? tr('Last nightly backup')+' · '+format(status.daily)
      : tr('Waiting for the first nightly backup.');
    if(status.daily && Date.now()-Date.parse(status.daily)>36*3600000)
      $('nightlyStatus').textContent+=' · '+tr('Backup overdue');
    $('backupStatus').textContent=tr('Saved backups')+' · '+status.count+
      (status.latest?' · '+tr('Latest')+' '+format(status.latest):'');
  }
  async function backup(manual){
    if(!organizerSecret || $('backupNow').disabled)return;
    const token=++revision;
    $('backupNow').disabled=manual;
    $('backupMessage').textContent=manual?tr('Saving backup…'):tr('Loading…');
    try{
      const result=await call(manual?'adminBackupNow':'adminBackupStatus');
      if(token!==revision)return;
      status=result;
      draw();
      $('backupMessage').textContent=manual?tr('Backup verified.'):'';
    }catch{
      if(token===revision)$('backupMessage').textContent=tr('Could not verify backups. Please retry.');
    }finally{if(token===revision)$('backupNow').disabled=false}
  }
  function cell(value){
    let text=String(value??'').replace(/[\r\n\t]/g,' ');
    // Names and venues are untrusted spreadsheet input.
    if(/^\s*[=+@\-＝＋＠－]/u.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }
  function downloadCSV(lines,filename){
      const csv=lines.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
      const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');
      link.href=url;
      link.download=filename;
      document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    const token=session,from=$('reportFrom').value,to=$('reportTo').value;
    const message=$('reportMessage');
    if(from && to && from>to){message.textContent=tr('Check the date range.');return}
    $('reportDownload').disabled=true;
    message.textContent=tr('Loading…');
    try{
      const {rows}=await call('adminAttendanceReport',{from,to});
      if(token!==session)return;
      if(!rows.length){message.textContent=tr('No attendance records in this period.');return}
      const header=['Date','Start time','End time','Location','Player','Role','Attendance'].map(tr);
      header[1]+=' (MT)';header[2]+=' (MT)';
      const lines=[header,...rows.map(([date,start,end,place,name,role,mark])=>
        [date,start,end,place,name,tr(role),tr(mark)])];
      downloadCSV(lines,'summit-attendance-'+(from||'start')+'-'+(to||'latest')+'.csv');
      message.textContent=tr('Rows exported')+' · '+rows.length;
    }catch(err){if(token===session)message.textContent=tr(err.message)}
    finally{if(token===session)$('reportDownload').disabled=false}
  };
  $('reportsButton').addEventListener('click',()=>backup(false));
  $('backupNow').onclick=()=>backup(true);
  document.addEventListener('languagechange',draw);
  document.addEventListener('adminlogout',()=>{
    session++;revision++;status=null;form.reset();
    $('backupNow').disabled=$('reportDownload').disabled=false;
    for(const id of ['reportMessage','backupMessage','backupStatus','nightlyStatus'])$(id).textContent='';
  });
  return downloadCSV;
})();
