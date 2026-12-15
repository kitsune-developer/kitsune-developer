const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {JSDOM, VirtualConsole} = require('jsdom');

// Run only the HTML generated from this repository's template and demo fixture.
// A fresh build avoids sharing state with the user's dist/ directory.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'access-check-ui-'));
const errors = [];
let html, win, doc;

beforeAll(() => {
  execFileSync('python3', ['report.py', '--at', '10:05:00', '--limit', '30', '--out', temp],
    {cwd: __dirname});
  html = fs.readFileSync(path.join(temp, 'index.html'), 'utf8');
});
afterAll(() => fs.rmSync(temp, {recursive: true, force: true}));

beforeEach(() => {
  const virtualConsole = new VirtualConsole();
  errors.length = 0;
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    virtualConsole,
    beforeParse(window) {
      window.matchMedia = () => ({matches: false});
    }
  });
  win = dom.window;
  doc = win.document;
});
afterEach(() => {
  win.close();
  expect(errors).toEqual([]);
});

const byId = id => doc.getElementById(id);
const order = id => doc.querySelector(`button[data-key="${id}"]`);
const selected = () => [...doc.querySelectorAll('#list [aria-pressed=true]')].map(el => el.dataset.key);
const visible = () => [...doc.querySelectorAll('#list button')].map(el => el.dataset.key);

function changeLimit(n) {
  byId('limit').value = String(n);
  byId('limit').dispatchEvent(new win.Event('change', {bubbles: true}));
}

test('12 payment notifications turn into 10 rows and highlight the missing grant', () => {
  expect(visible()).toHaveLength(10);
  expect(byId('counts').textContent).toMatch(/12.*Повторных — 2/);
  expect(selected()).toEqual(['A108']);
  expect(byId('detail').querySelector('h2').textContent).toBe('A108');
  expect(byId('detail').textContent).toContain('Повтор уведомления об оплате');
  expect(order('A108').textContent).toContain('53 с');
});

test('exact deadline is on time, and the selected order survives a threshold change', () => {
  order('A104').click();
  expect(selected()).toEqual(['A104']);
  expect(order('A104').textContent).toContain('Вовремя');
  expect(byId('detail').textContent).toContain('точно на границе');
  changeLimit(10);
  expect(selected()).toEqual(['A104']);
  expect(order('A104').textContent).toContain('С задержкой');
  expect(byId('detail').textContent).toMatch(/опоздала на 20\sс/);
});

test('filtering hides the selected order and synchronizes the timeline', () => {
  order('A110').click();
  expect(byId('detail').textContent).toMatch(/осталось 18\sс/);
  byId('issues').click();
  expect(visible()).toEqual(['A102', 'A108']);
  expect(selected()).toEqual(['A108']);
  expect(byId('detail').textContent).not.toContain('A110');
  order('A102').click();
  expect(selected()).toEqual(['A102']);
  expect(byId('detail').textContent).toContain('10:01:07');
});

test('empty results clear the previous detail and prevent an empty download', () => {
  byId('issues').click();
  changeLimit(60);
  expect(visible()).toEqual([]);
  expect(selected()).toEqual([]);
  expect(byId('detail').textContent).toContain('Нет просрочек');
  expect(byId('detail').textContent).not.toContain('A108');
  expect(byId('export').hidden).toBe(true);
  expect(byId('export').disabled).toBe(true);
  changeLimit(30);
  expect(byId('export').hidden).toBe(false);
  expect(byId('export').disabled).toBe(false);
  expect(selected()).toEqual(['A108']);
});

test('the downloadable CSV contains only overdue rows at the current threshold', async () => {
  // Capture the file just before the synthetic click, without a real download.
  let blob, filename;
  win.URL.createObjectURL = value => { blob = value; return 'blob:demo'; };
  win.URL.revokeObjectURL = jest.fn();
  win.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
  changeLimit(60);
  byId('issues').click();
  changeLimit(30);
  byId('export').click();
  expect(filename).toBe('orders-30s.csv');
  const text = await new Promise((resolve, reject) => {
    const reader = new win.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  expect(text.trimEnd().split('\r\n')).toEqual([
    'ref,paid,granted,repeats,seconds,state,as_of,limit_s',
    'A102,10:00:30,10:01:07,0,37,С задержкой,10:05:00,30',
    'A108,10:04:07,,1,53,Нет отметки,10:05:00,30'
  ]);
});
