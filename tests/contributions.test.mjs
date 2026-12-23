import test from "node:test";
import assert from "node:assert/strict";
import {createAPI} from "../netlify/lib/api-core.mjs";
import {receiptPDF} from "../netlify/functions/invoice.mjs";
import {PDFDocument} from "pdf-lib";

test("itemized receipts stay private and only outstanding expenses can be marked paid",async t=>{
  const old=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET="test-only";
  t.after(()=>{if(old===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=old});
  const data=new Map();
  const handler=createAPI({
    now:()=>Date.parse("2026-12-20T15:00:00Z"),
    read:async k=>data.get(k),save:async(k,v)=>data.set(k,v),
    all:async prefix=>[...data].filter(([k])=>k.startsWith(prefix)).map(([,v])=>v)
  });
  const call=async body=>{
    const result=await handler({httpMethod:"POST",body:JSON.stringify({adminSecret,...body})});
    return {status:result.statusCode,...JSON.parse(result.body)};
  };
  const expense={action:"adminSaveReceipt",kind:"expense",person:"Sample Name",date:"2026-12-15",
    items:[{description:"Balls",qty:2,price:1525},{description:"Cones",qty:1,price:500}]};
  const list={action:"adminReceipts"};
  const pay={action:"adminPayReceipt",paidOn:"2026-12-17",method:"Check"};
  for(const req of [expense,list,pay])assert.equal((await call({...req,adminSecret:""})).status,403);
  for(const change of [{items:[]},{kind:"invalid"},{date:"2026-12-25"},{items:[{description:"X",qty:1,price:-1}]}])
    assert.equal((await call({...expense,...change})).status,400);
  const {record}=await call({...expense,total:1,paidOn:pay.paidOn});
  assert.equal(record.total,3550);
  assert.equal(record.paidOn,undefined);
  pay.id=record.id;
  assert.equal((await call({...pay,paidOn:"2026-12-14"})).status,400);
  const paid=(await call(pay)).record;
  assert.equal(paid.paidOn,pay.paidOn);
  assert.equal((await call(pay)).status,409);
  const donation=(await call({...expense,kind:"donation"})).record;
  assert.equal((await call({...pay,id:donation.id})).status,409);
  const gift=(await call({...expense,kind:"gift",items:Array(100).fill(expense.items[0])})).record;
  assert.equal(gift.total,null);
  assert.equal(gift.items[0].price,null);
  assert.equal((await call(list)).records.length,3);
  assert.ok(!JSON.stringify(await call({action:"list"})).includes(expense.person));
  for(const [r,title] of [[record,"Reimbursement due"],[paid,"Reimbursement receipt"],[donation,"Donation receipt"],[gift,"In-kind acknowledgment"]]){
    const pdf=await PDFDocument.load(await (await receiptPDF(r)).arrayBuffer());
    assert.ok(pdf.getTitle().includes(title));
    if(r===gift)assert.ok(pdf.getPageCount()>1);
  }
});

test("private contribution history separates volunteer hours and estimates from invoices",async t=>{
  const old=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET="test-only";
  t.after(()=>{if(old===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=old});
  const data=new Map();
  const handler=createAPI({
    now:()=>Date.parse("2026-12-20T15:00:00Z"),
    save:async(k,v)=>data.set(k,v),
    all:async prefix=>[...data].filter(([k])=>k.startsWith(prefix)).map(([,v])=>v)
  });
  const call=async body=>{
    const result=await handler({httpMethod:"POST",body:JSON.stringify(body)});
    return {status:result.statusCode,...JSON.parse(result.body)};
  };
  const work={action:"adminContributionSave",adminSecret,kind:"services",donor:"Test contributor",
    start:"2026-12-15",end:"2026-12-16",description:"Website development",units:1200,rate:null,basis:"",evidence:"Time log"};
  const history={action:"adminContributions",adminSecret};
  for(const req of [work,history])assert.equal((await call({...req,adminSecret:""})).status,403);
  const saved=await call({...work,total:5000});
  assert.equal(saved.record.total,null);
  assert.equal(saved.record.units,1200);
  assert.equal(saved.record.adminSecret,undefined);
  assert.equal((await call({...work,rate:2500,basis:"Example quote"})).record.total,30000);
  assert.equal((await call({...work,kind:"goods",units:300,rate:1200,basis:"Receipt"})).record.total,3600);
  assert.equal((await call({...work,kind:"volunteer",units:125})).record.total,null);
  for(const change of [{rate:4500},{kind:"volunteer",rate:1,basis:"Test"},{kind:"goods",units:125},
    {donor:" "},{units:0},{end:"2027-01-01"},{start:"2026-12-18"},{start:"2026-02-31"}]){
    assert.equal((await call({...work,...change})).status,400);
  }
  assert.equal((await call(history)).records.length,4);
  assert.ok(!JSON.stringify(await call({action:"list"})).includes(work.donor));
});
