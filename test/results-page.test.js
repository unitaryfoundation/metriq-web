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

async function resultsPage(t, feed) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'metriq-results-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeSearchPages(directory, feed, config);
  return readFile(path.join(directory, 'results', 'index.html'), 'utf8');
}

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
  assert.match(html, /<data value="0">0<\/data> fidelity/);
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

test('the results guide expands the benchmarks shown and preserves the original run links', async (t) => {
  const names = new Map([
    ['BSEQ', 'Bell State Effective Qubits (BSEQ)'],
    ['CLOPS', 'Circuit Layer Operations per Second (CLOPS)'],
    ['EPLG', 'Error per Layered Gate (EPLG)'],
    ['Linear Ramp QAOA', 'Linear-Ramp Quantum Approximate Optimization Algorithm (LR-QAOA)'],
    ['Mirror Circuits', 'Mirror Circuits'],
    ['QML Kernel', 'Quantum Machine Learning (QML) Kernel'],
    ['Quantum Fourier Transform', 'Quantum Fourier Transform (QFT)'],
    ['WIT', 'Wormhole-Inspired Teleportation (WIT)'],
  ]);
  const rows = [...names.keys()].map(benchmark_name => ({ ...run, params: { benchmark_name } }));
  const html = await resultsPage(t, rows);
  assert.match(html, /href="#benchmark-guide"/);
  assert.match(html, /<h2 id="benchmark-guide">What each benchmark measures<\/h2>/);
  for (const benchmark of names.keys()) {
    const filter = new URLSearchParams({ results_benchmark: benchmark });
    assert.ok(html.includes(`${filter}&amp;`), benchmark);
  }
  const entries = [...html.matchAll(/<dt>([^<]+)<\/dt>\s*<dd>[^<]+<\/dd>/g)];
  assert.deepEqual(entries.map(match => match[1]), [...names.values()]);
  const partial = await resultsPage(t, [run]);
  assert.match(partial, /<dt>Mirror Circuits<\/dt>/);
  assert.doesNotMatch(partial, /Bell State Effective Qubits/);
});

test('an unfamiliar benchmark still links to its run without an empty guide', async (t) => {
  const html = await resultsPage(t, [{ ...run, job_type: 'New benchmark' }]);
  assert.match(html, /results_benchmark=New\+benchmark/);
  assert.doesNotMatch(html, /benchmark-guide|What each benchmark measures/);
});

test('offline page links to the interactive results without publishing a snapshot', async (t) => {
  const html = await resultsPage(t, null);
  assert.match(html, /interactive results table<\/a>/);
  assert.doesNotMatch(html, /<tbody>|public\.json|DataDownload/);
});
