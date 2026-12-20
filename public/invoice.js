(() => {
  const dialog = document.createElement('dialog');
  dialog.id = 'invoiceDialog';
  dialog.setAttribute('aria-labelledby', 'invoiceTitle');
  dialog.innerHTML = `
    <form autocomplete="off">
      <div class="invoice-heading">
        <img class="footer-logo" src="/branding/summit-footy.png" alt="Summit Pickup Footy">
        <h2 id="invoiceTitle">Create invoice</h2>
        <button type="button" class="secondary" id="closeInvoice" aria-label="Close invoice">×</button>
      </div>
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
    </form>`;
  document.body.append(dialog);
  siteLanguage.bind(dialog);
  const form = dialog.querySelector('form');
  const fields = form.elements;
  const rows = dialog.querySelector('#invoiceItems');
  const submit = form.querySelector('[type=submit]');
  const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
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
