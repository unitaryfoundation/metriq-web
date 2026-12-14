import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { writeSearchPages } from '../scripts/generate-search-pages.mjs';

const config = { hiddenProviders: ['local', 'hidden'], benchmarksUrl: 'https://example.com/data.json' };
const generated_at = '2026-03-10T00:15:00+01:00';
const latest = '2026-03-08T11:00:00Z';
const platform = { provider: 'cloud', device: 'sample & A' };

async function fixture(t, details) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'metriq-leaderboard-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const platforms = details.map(({ provider, device, lifecycle }) => ({ provider, device, lifecycle }));
  platforms.push({ provider: ' HIDDEN ', device: 'excluded' });
  for (const detail of details) {
    const dir = path.join(root, 'platforms', detail.provider);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, detail.device + '.json'), JSON.stringify({ generated_at, ...detail }));
  }
  const index = path.join(root, 'platforms', 'index.json');
  await writeFile(index, JSON.stringify({ generated_at, platforms, baseline: { provider: 'CLOUD', device: 'other' } }));
  return async feed => {
    await writeSearchPages(root, feed, config, { platformsIndexUrl: pathToFileURL(index) });
    return readFile(path.join(root, 'results', 'index.html'), 'utf8');
  };
}

function run(timestamp, value, width = 8) {
  return {
    ...platform, timestamp, params: { benchmark_name: 'New protocol', width },
    results: { score: value }, normalization_baselines: { score: 0.5 },
    normalized_scores: { score: 100 * value / 0.5 },
  };
}

test('the static leaderboard uses the best matching configuration, with platform identity and coverage', async t => {
  const component = {
    group: 'New protocol', metric: 'score', aggregation: 'arithmetic',
    weight: 1, group_weight: 1, sub_weight: 1, timestamp: latest,
    normalized: 100, raw: 0.5, baseline: 0.5, direction: 'higher',
  };
  const page = await fixture(t, [
    { provider: 'cloud', device: 'other', metriq_score: { value: 120 } },
    { ...platform, current: { device_metadata: { hardware_manufacturer: 'Maker <A>', num_qubits: 8 } },
      metriq_score: { value: 100, components: { small: component,
        large: { ...component, weight: 0, sub_weight: 0, raw: null, normalized: null, timestamp: null, required_num_qubits: 16 },
      } } },
  ]);
  const feed = [run(latest, 0.5), run('2026-03-07T10:00:00Z', 0.75), run('2026-03-06T10:00:00Z', 1, 16)];
  const html = await page(feed);
  assert.equal(await page(feed.reverse()), html);
  const section = html.match(/<section aria-labelledby="leaderboard">([\s\S]*?)<\/section>/)?.[1];
  assert.ok(section);
  assert.match(section, /Metriq Score leaderboard/);
  assert.match(section, /<time datetime="2026-03-09">/);
  assert.match(section, /sample &amp; A/);
  assert.match(section, /Maker &lt;A&gt;/);
  assert.match(section, /\.\.\/#view=platforms&amp;provider=cloud&amp;device=sample\+%26\+A&amp;records=all-time/);
  assert.match(section, /<td>100%<\/td>/);
  assert.match(section, /Baseline/);
  assert.doesNotMatch(section, /excluded/);
  // 100 × 0.75 / 0.5 = 150 outranks the other device. The wider run is ineligible.
  assert.deepEqual([...section.matchAll(/class="scorecell__value">([^<]+)/g)].map(m => m[1]), ['150.00', '120.00']);
  assert.match(html, /<data value="0.5">/);
});

test('scores sort before rounding, ties use provider and device, and a missing score stays distinct from zero', async t => {
  const page = await fixture(t, [
    { provider: 'z', device: 'shared', metriq_score: { value: 2 } },
    { provider: 'a', device: 'missing', metriq_score: { value: null } },
    { provider: 'z', device: 'first', metriq_score: { value: 2.001 } },
    { provider: 'a', device: 'shared', metriq_score: { value: 2 }, lifecycle: { status: 'retired' } },
    { provider: 'a', device: 'zero', metriq_score: { value: 0 } },
  ]);
  const html = await page([run(latest, 0.5)]);
  const links = [...html.matchAll(/href="\.\.\/#view=platforms&amp;provider=([^&]+)&amp;device=([^&"]+)/g)];
  assert.deepEqual(links.map(m => m.slice(1)), [
    ['z', 'first'], ['a', 'shared'], ['z', 'shared'], ['a', 'zero'], ['a', 'missing'],
  ]);
  assert.match(html, /Retired/);
  assert.match(html, /scorecell__value">0\.00</);
  assert.match(html, /scorecell__value">–</);
});

test('a mismatched local platform file omits the entire ranking and keeps the measurement snapshot', async t => {
  const page = await fixture(t, [
    { ...platform, metriq_score: { value: 100 } },
    { ...platform, device: 'stale', generated_at: '2025-01-01T00:00:00Z', metriq_score: { value: 120 } },
  ]);
  const warn = t.mock.method(console, 'warn', () => {});
  const html = await page([run(latest, 0.5)]);
  assert.doesNotMatch(html, /id="leaderboard"|scorecell__value/);
  assert.match(html, /<data value="0.5">/);
  assert.match(warn.mock.calls[0].arguments[0], /do not match the index/);
});
