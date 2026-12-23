(() => {
  const dialog = document.createElement('dialog');
  dialog.id = 'invoiceDialog';
  dialog.setAttribute('aria-labelledby', 'invoiceTitle');
  dialog.innerHTML = `
      <div class="invoice-heading">
        <img class="footer-logo" src="/branding/summit-footy.png" alt="Summit Pickup Footy">
        <h2 id="invoiceTitle">Invoices & contributions</h2>
        <button type="button" class="secondary" id="closeInvoice" aria-label="Close invoice">×</button>
      </div>
      <div class="record-switch">
        <button type="button" id="billMode" aria-pressed="true">Invoice</button>
        <button type="button" id="receiptMode" aria-pressed="false">Receipts</button>
        <button type="button" id="giftMode" aria-pressed="false">In-kind & volunteer</button>
      </div>
    <form autocomplete="off" id="billForm">
      <label>Bill to<input name="recipient" required maxlength="100" placeholder="Person or organization"></label>
      <div class="invoice-meta">
        <label>Invoice number<input name="number" required maxlength="32" pattern="[A-Za-z0-9_\\-]+" title="Use letters, numbers, underscores or hyphens"></label>
        <label>Issue date<input type="date" name="date" required></label>
      </div>
      <div id="invoiceItems"></div>
      <button type="button" class="secondary" id="addItem">+ Add item</button>
      <div class="invoice-total">Total due <output id="invoiceTotal">$0.00</output></div>
      <p role="alert" id="invoiceError"></p>
      <div class="invoice-buttons">
        <button type="button" class="secondary" id="resetInvoice">New invoice</button>
        <button type="submit">Download PDF</button>
      </div>
    </form>
    <section id="receiptPanel" class="hide">
      <form id="receiptForm" autocomplete="off">
        <label>Record type<select name="kind">
          <option value="expense">Reimbursement</option>
          <option value="donation">Money donated</option>
          <option value="gift">Donated goods or services</option>
        </select></label>
        <p class="small muted" id="receiptHint"></p>
        <div class="invoice-meta">
          <label><span id="receiptPerson"></span><input name="person" required maxlength="100" placeholder="Person or organization"></label>
          <label><span id="receiptDate"></span><input name="date" type="date" required></label>
        </div>
        <label>Store or reference (optional)<input name="reference" maxlength="100"></label>
        <div id="receiptLines"></div>
        <button type="button" id="receiptAdd" class="secondary">+ Add item</button>
        <div class="invoice-total"><span id="receiptLabel"></span><output id="receiptTotal"></output></div>
        <div class="invoice-buttons"><button type="reset" class="secondary">Clear form</button>
        <button id="receiptSave">Save record & download PDF</button></div>
      </form>
      <p role="status" id="receiptStatus"></p>
      <h3>Saved receipts</h3>
      <div id="receiptHistory"></div>
    </section>
    <section id="giftPanel" class="hide">
      <form autocomplete="off" id="giftForm">
        <button type="button" class="secondary" id="websiteHours">Website development · 12 hours</button>
        <label>Contribution type<select name="kind">
          <option value="services">In-kind services</option>
          <option value="goods">In-kind goods</option>
          <option value="volunteer">General volunteer hours</option>
        </select></label>
        <label>Contributor<input name="donor" required maxlength="100" placeholder="Person or organization"></label>
        <div class="invoice-meta">
          <label><span id="giftStart">Start date</span><input type="date" name="start" required></label>
          <label id="giftEnd">End date<input type="date" name="end" required></label>
        </div>
        <label>Description<input name="description" required maxlength="320"></label>
        <div class="invoice-meta">
          <label><span id="giftUnits">Hours</span><input name="units" type="number" inputmode="decimal" required min="0.01" step="0.01" max="100000"></label>
          <label id="giftPrice"><span id="giftRate">Hourly rate (USD, optional)</span><input name="rate" type="number" inputmode="decimal" min="0.01" max="999999.99" step="0.01"></label>
        </div>
        <label id="giftBasis">Estimate source<input name="basis" maxlength="160" placeholder="Rate sheet, quote or comparable price"></label>
        <label>Supporting reference (optional)<input name="evidence" maxlength="220" placeholder="Timesheet, project link or receipt number"></label>
        <div class="invoice-total"><span>Amount due</span><strong>$0.00</strong></div>
        <p id="giftEstimate" class="small muted"></p>
        <p class="small muted">Save only donated work or goods. Use an invoice if payment is still expected.</p>
        <div class="invoice-buttons">
          <button type="reset" class="secondary">Clear form</button>
          <button id="saveGift">Save record & download PDF</button>
        </div>
      </form>
      <p id="giftStatus" role="status"></p>
      <h3>Saved contributions</h3>
      <div id="giftList"></div>
    </section>`;
  document.body.append(dialog);
  siteLanguage.bind(dialog);
  const form = $('billForm');
  const fields = form.elements;
  const rows = dialog.querySelector('#invoiceItems');
  const submit = form.querySelector('[type=submit]');
  const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
  const gift=$('giftForm'), f=gift.elements;
  const types={services:'In-kind services', goods:'In-kind goods', volunteer:'General volunteer hours'};
  let records=[], generation=0, busy=false;
  function giftTotals(){
    const goods=f.kind.value==='goods', volunteer=f.kind.value==='volunteer';
    $('giftUnits').textContent=tr(goods?'Quantity':'Hours');
    $('giftStart').textContent=tr(goods?'Date received':'Start date');
    f.end.disabled=goods;
    $('giftEnd').classList.toggle('hide',goods);
    f.end.min=f.start.value;
    f.units.min=f.units.step=goods?'1':'0.01';
    $('giftPrice').classList.toggle('hide',volunteer);
    f.rate.disabled=volunteer;
    $('giftRate').textContent=tr(goods?'Unit value (USD, optional)':'Hourly rate (USD, optional)');
    const estimate=!volunteer && f.rate.value!=='';
    f.basis.required=estimate;
    $('giftBasis').classList.toggle('hide',!estimate);
    const cents=Math.round(Math.round(f.units.value*100)*Math.round(f.rate.value*100)/100);
    $('giftEstimate').textContent=estimate && f.units.value ? tr('Estimated value')+' · '+money.format(cents/100):'';
  }
  function drawRecords(){
    const list=$('giftList');
    list.replaceChildren();
    if(!records.length)list.textContent=tr('No saved contributions yet.');
    for(const r of records){
      const row=document.createElement('div');
      row.className='gift-entry';
      const info=document.createElement('div'), title=document.createElement('strong'), details=document.createElement('div');
      title.textContent=r.donor+' · '+r.description;
      details.className='small muted';
      details.textContent=r.start+(r.start===r.end?'':' – '+r.end)+' · '+tr(types[r.kind])+' · '+r.units/100+' '+tr(r.kind==='goods'?'Items':'Hours')+(r.total===null?'':' · '+money.format(r.total/100));
      const button=document.createElement('button');
      button.type='button';button.className='secondary';button.textContent=tr('Download PDF');
      button.onclick=()=>downloadRecord(r,button);
      info.append(title,details);row.append(info,button);list.append(row);
    }
  }
  async function downloadRecord(record,button){
    const token=generation;
    button.disabled=true;
    try{
      const response=await fetch('/.netlify/functions/invoice',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({contributionId:record.id,adminSecret:organizerSecret})});
      if(!response.ok || !response.headers.get('content-type')?.includes('application/pdf'))throw Error();
      const blob=await response.blob();
      if(token!==generation)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);
      link.download='Contribution-'+record.start+'-'+record.id.slice(0,8)+'.pdf';
      document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    }catch{
      if(token===generation)$('giftStatus').textContent=tr('Record saved. Retry the PDF from Saved contributions.');
    }finally{button.disabled=false}
  }
  function mode(inKind,receipts=false){
    $('billMode').setAttribute('aria-pressed',String(!inKind&&!receipts));
    $('receiptMode').setAttribute('aria-pressed',String(receipts));
    $('receiptPanel').classList.toggle('hide',!receipts);
    $('giftMode').setAttribute('aria-pressed',String(inKind));
    form.classList.toggle('hide',inKind||receipts);
    $('giftPanel').classList.toggle('hide',!inKind);
  }
  $('billMode').onclick=()=>mode(false);
  const receipt=$('receiptForm'), rf=receipt.elements, lines=$('receiptLines'), history=$('receiptHistory');
  const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Denver'}).format(new Date());
  const notice=value=>$('receiptStatus').textContent=tr(value);
  let saved=[],epoch=0,working=false;
  function lineItems(){
    return Array.from(lines.children,row=>({
      description:row.querySelector('[name=description]').value.trim(),
      qty:Number(row.querySelector('[name=qty]').value),
      price:rf.kind.value==='gift'?null:Math.round(Number(row.querySelector('[name=price]').value)*100)
    }));
  }
  function refreshReceipt(){
    const expense=rf.kind.value==='expense',gift=rf.kind.value==='gift';
    $('receiptHint').textContent=tr(expense?'Save the expense first. After paying, mark it paid below to get a receipt.':
      gift?'List what you received without assigning a dollar value.':'Record only money already received.');
    $('receiptPerson').textContent=tr(expense?'Reimburse':'Donor');
    $('receiptDate').textContent=tr(expense?'Expense date':'Date received');
    $('receiptLabel').textContent=tr(expense?'Amount owed':gift?'Items':'Total received');
    lines.classList.toggle('unpriced',gift);
    for(const input of lines.querySelectorAll('[name=price]'))input.disabled=gift;
    for(const button of lines.querySelectorAll('button'))button.disabled=lines.children.length===1;
    $('receiptAdd').disabled=lines.children.length>=100;
    const total=lineItems().reduce((sum,i)=>sum+i.qty*(gift?1:i.price),0);
    $('receiptTotal').value=gift?String(total):money.format(total/100);
  }
  function addLine(){
    const row=document.createElement('div');
    row.className='invoice-row receipt-line';
    row.innerHTML='<label>Description<input name="description" required maxlength="150"></label>'+
      '<label>Quantity<input name="qty" type="number" min="1" max="9999" value="1" required></label>'+
      '<label>Unit price (USD)<input name="price" type="number" inputmode="decimal" min="0.01" step="0.01" max="999999.99" required></label>'+
      '<button type="button" class="secondary" aria-label="Remove item">×</button>';
    row.querySelector('button').onclick=()=>{row.remove();refreshReceipt()};
    lines.append(row);siteLanguage.bind(row);refreshReceipt();
  }
  function startReceipt(){
    rf.date.max=rf.date.value=today();
    lines.replaceChildren();addLine();
  }
  async function receiptDownload(r){
    const version=epoch;
    try{
      const res=await fetch('/.netlify/functions/invoice',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({adminSecret:organizerSecret,receiptId:r.id})});
      if(!res.ok || !res.headers.get('content-type')?.includes('application/pdf'))throw Error();
      const blob=await res.blob();
      if(version!==epoch)return;
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);
      a.download=(r.kind==='expense'&&!r.paidOn?'Amount-owed-':'Receipt-')+r.date+'-'+r.id.slice(0,8)+'.pdf';
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    }catch{if(version===epoch)notice('PDF unavailable. Retry from Saved receipts.')}
  }
  function showReceipts(){
    history.replaceChildren();
    if(!saved.length)history.textContent=tr('No saved receipts yet.');
    for(const r of saved){
      const due=r.kind==='expense'&&!r.paidOn;
      const entry=document.createElement('article');
      entry.className='receipt-entry';
      entry.innerHTML='<div class="gift-entry"><div><strong></strong><div class="small muted"></div><b></b></div><button type="button" class="secondary"></button></div>';
      entry.querySelector('strong').textContent=r.person+' · '+r.date;
      entry.querySelector('.small').textContent=[r.id.slice(0,8).toUpperCase(),r.reference,r.items[0].description,r.items.length>1?'+'+(r.items.length-1):''].filter(Boolean).join(' · ');
      const status=entry.querySelector('b');
      status.className=due?'owed':'hour-seen';
      status.textContent=tr(due?'Amount owed':r.paidOn?'Paid':r.kind==='gift'?'Donated goods or services':'Money donated')+
        (r.total===null?'':' · '+money.format(r.total/100))+(r.paidOn?' · '+r.paidOn+' · '+r.method:'');
      const pdf=entry.querySelector('button');
      pdf.textContent=tr('Download PDF');pdf.onclick=()=>receiptDownload(r);
      if(due){
        const details=document.createElement('details');
        details.innerHTML='<summary></summary><form class="invoice-meta"><label><span></span><input type="date" name="paidOn" required></label>'+
          '<label><span></span><input name="method" maxlength="60" required></label><button></button></form>';
        details.querySelector('summary').textContent=tr('Mark paid');
        const payment=details.querySelector('form');
        payment.querySelector('span').textContent=tr('Payment date');
        payment.querySelectorAll('span')[1].textContent=tr('Payment method');
        payment.elements.paidOn.min=r.date;
        payment.elements.paidOn.max=payment.elements.paidOn.value=today();
        payment.querySelector('button').textContent=tr('Record full payment');
        payment.onsubmit=e=>{
          e.preventDefault();
          if(window.confirm(tr('Confirm you already paid the full amount.')+'\n'+r.person+' · '+money.format(r.total/100)))
            saveReceipt({action:'adminPayReceipt',id:r.id,paidOn:payment.elements.paidOn.value,method:payment.elements.method.value});
        };
        entry.append(details);
      }
      history.append(entry);
    }
  }
  async function saveReceipt(data){
    if(working||!organizerSecret)return;
    const version=++epoch;
    working=true;receipt.inert=history.inert=true;notice('Creating PDF…');
    try{
      const {record}=await api({...data,adminSecret:organizerSecret});
      if(version!==epoch)return;
      saved=[record,...saved.filter(r=>r.id!==record.id)];
      if(!data.id)receipt.reset();
      showReceipts();notice('Record saved.');
      await receiptDownload(record);
    }catch(e){if(version===epoch)notice(e.message)}
    finally{if(version===epoch)working=receipt.inert=history.inert=false}
  }
  receipt.onsubmit=e=>{
    e.preventDefault();
    saveReceipt({action:'adminSaveReceipt',kind:rf.kind.value,person:rf.person.value,date:rf.date.value,
      reference:rf.reference.value,items:lineItems()});
  };
  receipt.oninput=refreshReceipt;
  receipt.onreset=()=>queueMicrotask(startReceipt);
  $('receiptAdd').onclick=()=>{addLine();lines.lastChild.querySelector('input').focus()};
  $('receiptMode').onclick=async()=>{
    mode(false,true);
    if(!lines.children.length)startReceipt();
    if(working)return;
    const version=++epoch;
    notice('Loading…');
    try{
      const result=await api({action:'adminReceipts',adminSecret:organizerSecret});
      if(version!==epoch)return;
      saved=result.records;showReceipts();notice('');
    }catch(e){if(version===epoch)notice(e.message)}
  };
  document.addEventListener('adminlogout',()=>{
    epoch++;working=receipt.inert=history.inert=false;saved=[];history.replaceChildren();receipt.reset();notice('');
  });
  document.addEventListener('languagechange',()=>{refreshReceipt();showReceipts()});
  $('giftMode').onclick=async()=>{
    mode(true);giftTotals();
    if(busy)return;
    const token=++generation;
    $('giftStatus').textContent=tr('Loading…');
    try{
      const result=await api({action:'adminContributions',adminSecret:organizerSecret});
      if(token!==generation)return;
      records=result.records;drawRecords();$('giftStatus').textContent='';
    }catch(err){if(token===generation)$('giftStatus').textContent=tr(err.message)}
  };
  function clearEstimate(){f.rate.value='';f.basis.value='';giftTotals()}
  f.kind.onchange=clearEstimate;
  f.start.onchange=()=>{if(!f.end.value || f.end.value<f.start.value)f.end.value=f.start.value;giftTotals()};
  gift.oninput=giftTotals;
  gift.onreset=()=>queueMicrotask(giftTotals);
  $('websiteHours').onclick=()=>{
    f.kind.value='services';f.units.value='12';
    f.description.value=tr('Website development for Summit Pickup Footy');
    clearEstimate();f.donor.focus();
  };
  gift.onsubmit=async event=>{
    event.preventDefault();
    if(busy||!organizerSecret)return;
    busy=true;
    const token=++generation;
    const input={action:'adminContributionSave',adminSecret:organizerSecret,kind:f.kind.value,donor:f.donor.value,
      description:f.description.value,start:f.start.value,end:f.end.disabled?f.start.value:f.end.value,
      units:Math.round(f.units.value*100),rate:f.rate.disabled||!f.rate.value?null:Math.round(f.rate.value*100),
      basis:f.basis.value,evidence:f.evidence.value};
    $('giftStatus').textContent=tr('Creating PDF…');
    for(const control of gift.querySelectorAll('input,select,button'))control.disabled=true;
    try{
      const {record}=await api(input);
      if(token!==generation)return;
      records.unshift(record);drawRecords();gift.reset();
      $('giftStatus').textContent=tr('Record saved.');
      await downloadRecord(record,$('saveGift'));
    }catch(err){if(token===generation)$('giftStatus').textContent=tr(err.message)}
    finally{
      busy=false;
      for(const control of gift.querySelectorAll('input,select,button'))control.disabled=false;
      giftTotals();
    }
  };
  document.addEventListener('languagechange',()=>{giftTotals();drawRecords()});
  document.addEventListener('adminlogout',()=>{
    generation++;records=[];gift.reset();mode(false);$('giftList').replaceChildren();$('giftStatus').textContent='';
  });
  let controller;
  function getItems() {
    return Array.from(rows.children, row => ({
      description: row.querySelector('[name=description]').value.trim(),
      cents: Math.round(Number(row.querySelector('[name=cost]').value) * 100)
    }));
  }
  function update() {
    const total = getItems().reduce((sum,item) => sum + item.cents, 0);
    $('invoiceTotal').value = money.format(total / 100);
    $('addItem').disabled = rows.children.length >= 100;
    for (const button of rows.querySelectorAll('button')) button.disabled = rows.children.length === 1;
    $('invoiceError').textContent = '';
  }
  function addRow() {
    const row = document.createElement('div');
    row.className = 'invoice-row';
    row.innerHTML = `
      <label>Description<input name="description" required maxlength="150"></label>
      <label>Cost (USD)<input name="cost" type="number" inputmode="decimal" min="0" max="999999.99" step="0.01" required placeholder="0.00"></label>
      <button type="button" class="secondary" aria-label="Remove item">×</button>`;
    row.querySelector('button').onclick = () => { row.remove(); update(); };
    rows.append(row);
    siteLanguage.bind(row);
    update();
    row.querySelector('input').focus();
  }
  function reset() {
    form.reset();
    rows.replaceChildren();
    const date = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Denver'}).format(new Date());
    fields.date.value = date;
    fields.number.value = 'SPF-' + date.replaceAll('-', '') + '-' + crypto.randomUUID().slice(0,8).toUpperCase();
    addRow();
    fields.recipient.focus();
  }
  $('makeInvoice').onclick = () => {
    if (!organizerSecret || $('admin').classList.contains('hide')) return;
    dialog.showModal();
    if (form.classList.contains('hide')) return;
    if (!rows.children.length) reset();
  };
  $('closeInvoice').onclick = () => dialog.close();
  $('resetInvoice').onclick = () => {
    if (confirm(tr('Clear this invoice and start a new one?'))) reset();
  };
  $('addItem').onclick = addRow;
  rows.oninput = update;
  document.addEventListener('adminlogout', () => {
    controller?.abort();
    dialog.close();
    form.reset();
    rows.replaceChildren();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (!organizerSecret || controller) return;
    const number = fields.number.value;
    const body = JSON.stringify({adminSecret:organizerSecret, recipient:fields.recipient.value.trim(),
      number, date:fields.date.value, items:getItems()});
    controller = new AbortController();
    $('invoiceError').textContent = '';
    submit.disabled = true;
    $('resetInvoice').disabled = true;
    submit.textContent = tr('Creating PDF…');
    try {
      const response = await fetch('/.netlify/functions/invoice', {
        method:'POST', headers:{'Content-Type':'application/json'}, body, signal:controller.signal
      });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
        const result = await response.json().catch(() => ({}));
        throw Error(result.error || tr('PDF unavailable. Check the connection and try again.'));
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'Invoice-' + number + '.pdf';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch (error) {
      if (!controller.signal.aborted) $('invoiceError').textContent = tr(error.message);
    } finally {
      submit.disabled = false;
      $('resetInvoice').disabled = false;
      submit.textContent = tr('Download PDF');
      controller = null;
    }
  };
})();
