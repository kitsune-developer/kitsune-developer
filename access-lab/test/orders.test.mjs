import {test, before, beforeEach, after} from 'node:test';
import assert from 'node:assert/strict';
import {start} from '../server.mjs';

let app;
before(async()=>{ app=await start() });
after(async()=>{ if (app) await app.close() });

async function request(path,method='POST',status=200) {
  const response=await fetch(app.url+'/api/'+path, {method,headers:{'X-Demo':'access-lab'}});
  const data=await response.json();
  assert.equal(response.status,status,path+' returned '+response.status+' '+JSON.stringify(data.error));
  return data;
}
const read=()=>request('orders','GET');
const getOrder=(d,id)=>d.orders.find(o=>o.id===id);
const events=(d,id)=>d.events.filter(e=>e.order===id).map(e=>e.kind);
beforeEach(async()=>{ await request('reset') });

test('Repeated payment notice leaves one queued job and no access until the worker runs',async()=>{
  const d=await read();
  assert.deepEqual(d.queue,['A108']);
  assert.deepEqual(events(d,'A108'),['paid','repeat']);
  assert.equal(getOrder(d,'A108').active,false);
  assert.equal(getOrder(d,'A108').notices,2);
});

test('Six concurrent callbacks for A110 create one job and five repeats',async()=>{
  const responses=await Promise.all(Array.from({length:6},()=>fetch(app.url+'/api/orders/A110/pay',
    {method:'POST',headers:{'X-Demo':'access-lab'}})));
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,200,200,200,200,201]);
  await Promise.all(responses.map(r=>r.json()));
  const d=await read();
  assert.deepEqual(d.queue,['A108','A110']);
  assert.equal(getOrder(d,'A110').notices,6);
  assert.equal(events(d,'A110').filter(k=>k==='paid').length,1);
});

test('The worker processes the oldest job first and cannot grant twice',async()=>{
  await request('orders/A110/pay','POST',201);
  assert.equal((await request('next')).result.order,'A108');
  assert.equal((await request('next')).result.order,'A110');
  assert.equal((await request('next','POST',409)).error,'empty_queue');
  const d=await request('orders/A108/pay');
  assert.equal(getOrder(d,'A108').grants,1);
  assert.equal(getOrder(d,'A108').active,true);
  assert.deepEqual(d.queue,[]);
});

test('Refund before the worker runs cancels a queued order',async()=>{
  const d=await request('orders/A108/refund');
  assert.deepEqual(d.queue,[]);
  assert.equal(getOrder(d,'A108').state,'cancelled');
  assert.equal((await request('next','POST',409)).error,'empty_queue');
  assert.equal(getOrder(await read(),'A108').grants,0);
});

test('A refund after a grant revokes access, even if payment is delivered again',async()=>{
  await request('next');
  await request('orders/A108/refund');
  await request('orders/A108/refund');
  const d=await request('orders/A108/pay');
  assert.deepEqual(events(d,'A108'),['paid','repeat','grant','refund','refund-repeat','stale']);
  assert.equal(getOrder(d,'A108').active,false);
  assert.equal(getOrder(d,'A108').grants,1);
  assert.deepEqual(d.queue,[]);
});

test('Unpaid and unknown orders do not change recorded events',async()=>{
  const before=await read();
  assert.equal((await request('orders/A110/refund','POST',409)).error,'no_payment');
  assert.equal((await request('orders/A999/pay','POST',404)).error,'unknown_order');
  assert.deepEqual(await read(),before);
});

test('Read requests cannot change a subscription',async()=>{
  const before=await read();
  assert.equal((await request('orders/A108/pay','GET',405)).error,'method_not_allowed');
  assert.deepEqual(await read(),before);
});

test('An unmarked POST never simulates a payment',async()=>{
  const before=await read();
  const response=await fetch(app.url+'/api/orders/A110/pay', {method:'POST'});
  assert.equal(response.status,400);
  assert.equal((await response.json()).error,'demo_header_required');
  assert.deepEqual(await read(),before);
});

test('Returning the first order leaves the second job in the queue',async()=>{
  await request('orders/A110/pay','POST',201);
  await request('orders/A108/refund');
  const late=await request('orders/A108/pay');
  assert.deepEqual(late.queue,['A110']);
  assert.equal(late.result.kind,'stale');
  const processed=await request('next');
  assert.equal(processed.result.order,'A110');
  assert.equal(getOrder(processed,'A110').active,true);
  assert.equal(getOrder(processed,'A108').active,false);
  assert.deepEqual(processed.queue,[]);
});

test('Reset restores the original timeline, grants and queue',async()=>{
  const before=await read();
  await request('next');
  await request('orders/A110/pay','POST',201);
  await request('orders/A108/refund');
  await request('reset');
  assert.deepEqual(await read(),before);
});
