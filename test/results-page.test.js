import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeSearchPages } from '../scripts/generate-search-pages.mjs';

const config = { hiddenProviders: ['local', 'hidden'], benchmarksUrl: 'https://example.com/public.json' };
const run = {
  timestamp: '2026-03-10T08:30:00+00:00',
  job_type: 'Mirror Circuits',
  params: { width: 8, num_layers: 4 },
  provider: 'provider', device: 'device & A',
  results: { polarization: 0.25 }, metriq_score: 80.5,
};

async function resultsPage(t, feed, lastModified) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'metriq-results-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeSearchPages(directory, feed, config, { lastModified });
  return readFile(path.join(directory, 'results', 'index.html'), 'utf8');
}

function datasetFrom(html) {
  const script = html.match(/<script type="application\/ld\+json">(.+?)<\/script>/s);
  assert.ok(script, 'The public results page should describe its dataset');
  return JSON.parse(script[1]);
}

test('Dataset metadata covers the full download and distinguishes source updates from run dates', async t => {
  const rows = [
    run,
    { ...run, provider: 'local', timestamp: '2025-01-01T00:15:00+01:00' },
    { ...run, timestamp: '2026-03-15T23:59:00', outcome: 'error', results: null },
    { ...run, timestamp: 'invalid' },
    { ...run, job_type: 'Bad date', timestamp: '2026-02-29T10:00:00Z' },
    { ...run, job_type: 'EPLG', params: { num_qubits_in_chain: 20 }, results: { eplg_20: 0 } },
  ];
  const html = await resultsPage(t, rows, 'Mon, 16 Mar 2026 10:00:00 GMT');
  const dataset = datasetFrom(html);
  assert.equal(dataset['@type'], 'Dataset');
  assert.equal(dataset.distribution.contentUrl, config.benchmarksUrl);
  assert.equal(dataset.temporalCoverage, '2024-12-31/2026-03-15');
  assert.equal(dataset.dateModified, '2026-03-16');
  assert.doesNotMatch(html, /Bad date/);
  assert.match(html, /2024-12-31 through 2026-03-15 \(UTC\)/);
  assert.match(html, /last updated on 2026-03-16/);
  assert.equal(dataset.isAccessibleForFree, true);
  assert.equal(dataset.citation, 'https://arxiv.org/abs/2603.08680');
  assert.ok(html.includes(`href="${dataset.citation}"`));
  assert.ok(dataset.keywords.includes('Mirror Circuits'));
  assert.ok(dataset.keywords.includes('EPLG'));
  assert.deepEqual(dataset.variableMeasured, [
    { '@type': 'PropertyValue', name: 'eplg_20', measurementTechnique: 'EPLG' },
    { '@type': 'PropertyValue', name: 'polarization', measurementTechnique: 'Mirror Circuits' },
  ]);
  assert.match(html, /through <time datetime="2026-03-10"/);
  assert.deepEqual(datasetFrom(await resultsPage(t, rows.reverse(), 'Mon, 16 Mar 2026 10:00:00 GMT')), dataset);
});

test('Dataset dates and variables are omitted when absent and a single day uses one date', async t => {
  const empty = datasetFrom(await resultsPage(t, [], 'invalid'));
  assert.equal(empty.temporalCoverage, undefined);
  assert.equal(empty.dateModified, undefined);
  assert.equal(empty.variableMeasured, undefined);
  const oneDay = datasetFrom(await resultsPage(t, [
    run,
    { ...run, job_type: 'CLOPS', results: { clops_score: null } },
    { ...run, job_type: 'WIT', outcome: 'error', results: null },
  ]));
  assert.equal(oneDay.temporalCoverage, '2026-03-10');
  assert.equal(oneDay.dateModified, undefined);
  assert.deepEqual(oneDay.variableMeasured.map(variable => variable.name), ['polarization']);
});

test('snapshot selects measured records by time and links to the original run', async (t) => {
  const newest = { ...run, timestamp: '2026-03-10T07:40:00.001030-01:00', metriq_score: 0 };
  const later = { ...run, timestamp: '2026-04-01T10:00:00' };
  const rows = [
    newest, run,
    { ...newest, timestamp: '2026-03-10T08:40:00.001010Z', results: { polarization: 0.5 } },
    { ...later, outcome: 'error' },
    { ...later, provider: ' HIDDEN ' },
    { ...later, device_metadata: { simulator: true } },
    { ...later, results: { polarization: null } },
    { ...later, job_type: 'Quantum Fourier Transform', results: { accuracy_score: 0 }, metriq_score: null },
    { ...run, device: 'earlier-device', timestamp: '2025-03-10T07:40:00', provider: 'earlier-access' },
  ];
  const html = await resultsPage(t, rows);
  assert.equal(await resultsPage(t, rows.reverse()), html);
  assert.match(html, /device &amp; A/);
  assert.match(html, /8 qubits · 4 layers/);
  assert.match(html, /<data value="0.25">0.25<\/data> polarization/);
  assert.match(html, /<data value="0">0<\/data> accuracy_score/);
  assert.match(html, /<td>0\.00<\/td>/);
  assert.doesNotMatch(html, /80\.50/);
  const links = [...html.matchAll(/href="\.\.\/#([^"]*results_timestamp[^"]*)"/g)]
    .map(match => new URLSearchParams(match[1].replaceAll('&amp;', '&')));
  assert.equal(links.length, 2);
  assert.equal(links[0].get('results_timestamp'), newest.timestamp);
  assert.equal(links[0].get('results_provider'), run.provider);
  assert.equal(links[0].get('results_device'), run.device);
  assert.equal(links[0].get('results_benchmark'), run.job_type);
  assert.equal(links[1].get('results_benchmark'), 'Quantum Fourier Transform');
  assert.match(html, /<td>Unavailable<\/td>/);
  assert.match(html, /through <time datetime="2026-04-01"/);
  assert.match(html, /href="https:\/\/example\.com\/public\.json"/);
  assert.match(html, /results_provider=earlier-access&amp;results_device=earlier-device">earlier-device<\/a>/);
});

test('new protocols appear in the table and Dataset metadata from uploads alone', async t => {
  const params = { benchmark_name: 'New benchmark', width: 5 };
  const html = await resultsPage(t, [
    { ...run, params, results: { auxiliary: 12, score: 0 } },
    { ...run, params, timestamp: '2025-01-01T10:00:00Z', results: { score: 1, older_metric: 2 } },
  ]);
  assert.match(html, /results_benchmark=New\+benchmark/);
  assert.match(html, /5 qubits/);
  assert.match(html, /<data value="0">0<\/data>/);
  assert.doesNotMatch(html, /<data value="12">/);
  assert.match(html, /<td>80\.50<\/td>/);
  const dataset = datasetFrom(html);
  assert.ok(dataset.keywords.includes('New benchmark'));
  assert.deepEqual(dataset.variableMeasured, ['auxiliary', 'older_metric', 'score'].map(name => ({
    '@type': 'PropertyValue', name, measurementTechnique: 'New benchmark',
  })));
});

test('without a headline score the table labels each scalar result and escapes uploaded fields', async t => {
  const html = await resultsPage(t, [{
    ...run, job_type: 'New benchmark', results: { 'a</script>': 12, probability: 0.9, missing: null },
  }]);
  assert.match(html, /results_benchmark=New\+benchmark/);
  assert.match(html, /<data value="12">12<\/data> a&lt;\/script&gt;/);
  assert.match(html, /<data value="0.9">0.9<\/data> probability/);
  assert.deepEqual(datasetFrom(html).variableMeasured.map(v => v.name), ['a</script>', 'probability']);
});

test('array results stay discoverable without picking an arbitrary value to display', async t => {
  const html = await resultsPage(t, [{
    ...run, job_type: 'Sweep', results: { samples: [null, 0, 0.1] },
  }]);
  assert.match(html, /results_benchmark=Sweep/);
  assert.match(html, /See run details/);
  const dataset = datasetFrom(html);
  assert.ok(dataset.keywords.includes('Sweep'));
  assert.deepEqual(dataset.variableMeasured, [
    { '@type': 'PropertyValue', name: 'samples', measurementTechnique: 'Sweep' },
  ]);
});

test('offline page links to the interactive results without publishing a snapshot', async (t) => {
  const html = await resultsPage(t, null);
  assert.match(html, /interactive results table<\/a>/);
  assert.doesNotMatch(html, /<tbody>|public\.json|DataDownload/);
});
