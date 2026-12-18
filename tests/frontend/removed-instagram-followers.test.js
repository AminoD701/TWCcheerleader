import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';

const retiredFiles = [
  'src/app/instagram-followers.js',
  'data/instagram-followers.json',
  'tools/fetch_instagram_followers.py',
  '.github/workflows/update-instagram-followers.yml'
];

const retiredReferences = /instagram[-_]?followers|ig[-_]?followers|ig[-_]?ranking|ig[-_]?sort|follower_count|followers_count|IG 追蹤排序|IG 人氣榜/i;

async function textSources(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const paths = await Promise.all(entries.map(entry => {
    const path = dir + '/' + entry.name;
    if (entry.isDirectory()) return textSources(path);
    return /\.(?:js|css|html|py|ya?ml|json)$/.test(entry.name) ? [path] : [];
  }));
  return paths.flat();
}

test('retired follower UI, snapshot, crawler and workflow are absent', async () => {
  for (const path of retiredFiles) {
    await assert.rejects(access(path), { code: 'ENOENT' });
  }
  const paths = ['index.html', 'pwa.js', 'sw.js', 'package.json',
    ...await textSources('src'), ...await textSources('tools'), ...await textSources('.github/workflows')];
  for (const path of paths) {
    assert.doesNotMatch(await readFile(path, 'utf8'), retiredReferences, path);
  }
});

test('girls retain the IG links, favorites and default roster sort', async () => {
  const html = await readFile('index.html', 'utf8');
  const pwa = await readFile('pwa.js', 'utf8');
  const roster = await readFile('src/app/girls-default-sort.js', 'utf8');
  assert.match(html, /c\.ig \? `<a href="\$\{c\.ig\}"[^>]+class="ig-link"/);
  assert.match(html, /class="modal-ig-btn"/);
  assert.match(html, /localStorage\.setItem\('cheer_favorites'/);
  assert.match(html, /CheerGirlsDefaultSort\.categoryRank/);
  assert.match(pwa, /girls-default-sort\.js/);
  const window = { addEventListener() {} };
  vm.runInNewContext(roster, { window, setInterval() {}, clearInterval() {} });
  const { sortGirls } = window.CheerGirlsDefaultSort;
  const girls = [
    { nat: '臺灣' }, { note: '吉祥物' }, { nat: '日本' },
    { note: '練習生' }, { nat: '韓國' }, { nat: '美國' },
    { note: '應援團長' }, { note: 'MC' }
  ];
  assert.equal(sortGirls(girls), true);
  assert.deepEqual(girls.map(g => g.nat ?? g.note),
    ['韓國', '日本', '美國', '臺灣', '練習生', '應援團長', '吉祥物', 'MC']);
});

test('PWA upgrades its cache without keeping retired resources or deleting unrelated caches', async () => {
  const html = await readFile('index.html', 'utf8');
  const sw = await readFile('sw.js', 'utf8');
  const paths = [];
  const deleted = [];
  const handlers = {};
  const existingCaches = ['tw-cheerleader-pwa-v105', 'unrelated-cache'];
  const scope = {
    caches: {
      async open() { return { async put(path) { paths.push(path); } }; },
      async keys() { return existingCaches; },
      async delete(key) { deleted.push(key); return true; }
    },
    fetch: async () => ({ ok: true }),
    self: {
      addEventListener(type, handler) { handlers[type] = handler; },
      skipWaiting() {},
      clients: { claim() {} }
    }
  };
  const activeCache = vm.runInNewContext(sw + '\nCACHE_NAME;', scope);
  assert.ok(Number(activeCache.split('-v').at(-1)) > 105);
  existingCaches.push(activeCache);
  const runEvent = async type => {
    let pending;
    handlers[type]({ waitUntil(promise) { pending = promise; } });
    await pending;
  };
  await runEvent('install');
  await runEvent('activate');
  assert.deepEqual(deleted, ['tw-cheerleader-pwa-v105']);
  const pwaVersion = html.match(/src="(?:\.\/)?(pwa\.js\?v=\d+)"/)?.[1];
  assert.ok(pwaVersion);
  assert.ok(Number(pwaVersion.split('=')[1]) > 50);
  assert.ok(paths.includes('./' + pwaVersion));
  assert.ok(paths.some(path => path.includes('girls-default-sort.js')));
  assert.ok(paths.every(path => !retiredReferences.test(path)));
});

test('loading Girls and switching routes never injects the retired script', async () => {
  const pwa = await readFile('pwa.js', 'utf8');
  const scripts = [];
  const body = { dataset: { appMode: 'girls' } };
  let routeChanged;
  const window = {
    matchMedia: () => ({ matches: false }),
    navigator: {},
    addEventListener() {}
  };
  const document = {
    body,
    querySelector(selector) {
      return scripts.find(script => selector === 'script[data-' + script.dataName + ']');
    },
    createElement() {
      const script = { dataset: {} };
      return script;
    },
    head: {
      appendChild(script) {
        script.dataName = Object.keys(script.dataset)[0].replace(/[A-Z]/g, c => '-' + c.toLowerCase());
        scripts.push(script);
      }
    }
  };
  class Observer {
    constructor(callback) { routeChanged = callback; }
    observe() {}
  }
  vm.runInNewContext(pwa, { window, document, navigator: {}, MutationObserver: Observer, URL });
  const girlScripts = ['girls-default-sort', 'girls-roster-polish', 'team-logo-overrides', 'girl-career'];
  for (const name of girlScripts) assert.ok(scripts.some(s => s.dataName === name));
  for (const mode of ['home', 'news', 'events', 'matches', 'archive', 'girls']) {
    body.dataset.appMode = mode;
    routeChanged();
  }
  for (const name of ['home-overview', 'news-freshness', 'events-archive', 'former-archive']) {
    assert.ok(scripts.some(s => s.dataName === name));
  }
  assert.ok(scripts.every(s => !retiredReferences.test(s.src)));
  assert.equal(scripts.filter(s => s.dataName === 'girls-default-sort').length, 1);
});

test('other data update workflows and published resources remain available', async () => {
  for (const path of [
    '.github/workflows/update-auto-news.yml',
    '.github/workflows/update-auto-events.yml',
    'data/auto-news.json', 'data/auto-events.json', 'data/matches-snapshot.json'
  ]) {
    await access(path);
  }
});
