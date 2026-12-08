import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeSearchPages } from '../scripts/generate-search-pages.mjs';

test('every sitemap page has a distinct search listing and is reachable by HTML links under a preview prefix', async t => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'metriq-search-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  await writeSearchPages(output, [], { benchmarksUrl: 'https://data.example.org/runs.json' });

  const sitemap = await readFile(path.join(output, 'sitemap.xml'), 'utf8');
  const pagePaths = ['/', '/results/'];
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual(urls.sort(), pagePaths.map(route => 'https://metriq.info' + route).sort());
  const robots = await readFile(new URL('../robots.txt', import.meta.url), 'utf8');
  assert.match(robots, /^Sitemap: https:\/\/metriq\.info\/sitemap\.xml$/m);

  const preview = new URL('https://example.org/pr-preview/pr-42/');
  const pending = new Set(['/']);
  const titles = new Set();
  const descriptions = new Set();
  for (const route of pending) {
    const html = await readFile(route === '/' ? new URL('../index.html', import.meta.url) : path.join(output, route, 'index.html'), 'utf8');
    assert.equal(html.match(/<h1\b/g)?.length, 1, route);
    assert.ok(html.includes(`<link rel="canonical" href="https://metriq.info${route}"`), route);
    titles.add(html.match(/<title>([^<]+)<\/title>/)[1]);
    descriptions.add(html.match(/<meta\s+name="description"\s+content="([^"]+)"/)[1]);
    const location = new URL(route.slice(1), preview);
    for (const [, href] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
      const link = new URL(href, location);
      if (link.origin !== preview.origin) continue;
      assert.ok(link.pathname.startsWith(preview.pathname), `${route} links outside the preview: ${href}`);
      if (link.pathname.endsWith('/')) pending.add('/' + link.pathname.slice(preview.pathname.length));
    }
  }
  assert.deepEqual(pending, new Set(pagePaths));
  assert.equal(titles.size, pagePaths.length);
  assert.equal(descriptions.size, pagePaths.length);
});
