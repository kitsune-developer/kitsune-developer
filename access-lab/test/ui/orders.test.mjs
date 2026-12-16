import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {start} from '../../server.mjs';

let browser;
before(async () => { browser = await chromium.launch() });
after(async () => { await browser?.close() });

// A clean context, private local database and a free port for every scenario.
async function setup(t, width = 1100) {
  const page = await browser.newPage({viewport: {width, height: 820}});
  t.after(() => page.close());
  const server = await start();
  t.after(() => server.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(5000);
  const button = name => page.getByRole('button', {name, exact: true});
  const detail = page.getByRole('region', {name: 'Проверка выдачи'});
  const state = name => detail.getByText(name, {exact: true}).waitFor();
  const notice = text => page.getByRole('status').filter({hasText: text}).waitFor();
  async function snapshot() {
    const res = await page.request.get(server.url + '/api/orders');
    assert.equal(res.status(), 200);
    const data = await res.json();
    return {...data, order: data.orders.find(o => o.id === 'A108')};
  }
  await page.goto(server.url);
  await state('В очереди');
  return {page, button, detail, state, notice, snapshot};
}

test('A delayed payment notification cannot undo a refund', async t => {
  const {button, state, notice, snapshot} = await setup(t);
  await button('Повторить уведомление').click();
  await notice('Вторая задача не создана');
  assert.deepEqual((await snapshot()).queue, ['A108']);
  await button('Обработать A108').click();
  await state('Доступ открыт');
  await button('Оформить возврат').click();
  await state('Возврат');
  await button('Повторить уведомление').click();
  await notice('отклонено после возврата');
  await state('Возврат');
  const {order, queue} = await snapshot();
  assert.equal(order.grants, 1);
  assert.equal(order.active, false);
  assert.deepEqual(queue, []);
});

test('Processing the last filtered order preserves selection at 390px', async t => {
  const {page, button, detail, state} = await setup(t, 390);
  const filter = page.getByRole('combobox', {name: 'Статус заказа'});
  await filter.selectOption({label: 'В очереди'});
  await button('Обработать A108').click();
  await state('Доступ открыт');
  assert.equal(await filter.inputValue(), 'all');
  await detail.getByRole('heading', {name: 'Заказ A108'}).waitFor();
  await filter.selectOption({label: 'В очереди'});
  await detail.getByText('Подходящих заказов нет').waitFor();
  await button('Снять фильтр').click();
  await state('Доступ открыт');
  assert.equal(await button('Очередь пуста').isDisabled(), true);
});

test('A lost refund response must not leave a misleading active status', async t => {
  const {page, button, detail, state, snapshot} = await setup(t);
  await button('Обработать A108').click();
  await state('Доступ открыт');
  await page.getByRole('combobox').selectOption({label: 'Доступ открыт'});
  let refundRequests = 0;
  await page.route('**/api/orders/A108/refund', async route => {
    refundRequests++;
    // The real local server commits the refund. Only its reply is lost.
    await route.fetch();
    await route.abort('failed');
  });
  await button('Оформить возврат').click();
  await page.getByRole('alert').filter({hasText: 'Не удалось получить ответ сервера'}).waitFor();
  const {order} = await snapshot();
  assert.equal(order.state, 'cancelled');
  assert.equal(order.active, false);
  assert.equal(await detail.getByText('Доступ открыт', {exact: true}).isVisible(), false);
  await page.route('**/api/orders', route => route.abort('failed'), {times: 1});
  const readFailure = page.waitForEvent('requestfailed', {
    predicate: req => req.method() === 'GET' && req.url().endsWith('/api/orders')
  });
  await button('Обновить').click();
  await readFailure;
  await button('Обновить').waitFor();
  assert.equal(await detail.isVisible(), false);
  await button('Обновить').click();
  await state('Возврат');
  await detail.getByRole('heading', {name: 'Заказ A108'}).waitFor();
  assert.equal(await page.getByRole('combobox').inputValue(), 'all');
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(refundRequests, 1);
  assert.equal((await snapshot()).events.filter(e => e.order === 'A108' && e.kind === 'refund').length, 1);
});

test('A request that never reached the server is not replayed by refresh', async t => {
  const {page, button, detail, state, snapshot} = await setup(t, 390);
  await page.getByRole('combobox').selectOption({label: 'Ждём оплату'});
  await detail.getByRole('heading', {name: 'Заказ A110'}).waitFor();
  await page.route('**/api/orders/A110/pay', route => route.abort('failed'), {times: 1});
  await button('Сообщить об оплате').click();
  await page.getByRole('alert').waitFor();
  await button('Обновить').click();
  await state('Ждём оплату');
  assert.equal(await page.getByRole('combobox').inputValue(), 'unpaid');
  assert.equal((await snapshot()).orders.find(o => o.id === 'A110').notices, 0);
});
