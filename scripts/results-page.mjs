import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeDatasetGeneratedDate } from '../dataset-metadata.js';
import { benchmarkWidthFromParams, graphConfigurations, withoutHiddenProviders } from '../records.js';
import { renderLeaderboard } from './leaderboard.mjs';
import { escapeHtml, renderSearchPage, siteOrigin } from './search-page.mjs';

const interactiveResults = '../#view=results&results_tab=table&records=latest';
const paperUrl = 'https://arxiv.org/abs/2603.08680';
const description = 'Explore quantum computer benchmark results from Metriq. Find device measurements, benchmark configurations, normalized scores and the public dataset.';
const rawNumber = new Intl.NumberFormat('en', { maximumSignificantDigits: 5 });

function hasMeasurement(value) {
  return Array.isArray(value) ? value.some(hasMeasurement) : Number.isFinite(value);
}

function measuredBenchmark(row) {
  const name = row?.params?.benchmark_name ?? row?.job_type;
  if (typeof name !== 'string' || !name.trim()) return null;
  if (row.outcome != null && row.outcome !== 'completed') return null;
  const fields = Object.keys(row.results ?? {}).filter(field => hasMeasurement(row.results[field]));
  return fields.length ? { name, fields } : null;
}

function recentFirst(a, b) {
  return b.time - a.time
    || b.subMillisecond.localeCompare(a.subMillisecond)
    || a.row.provider.localeCompare(b.row.provider, 'en')
    || a.row.device.localeCompare(b.row.device, 'en')
    || JSON.stringify(a.row).localeCompare(JSON.stringify(b.row), 'en');
}

// Match metriq-data's UTC interpretation of older timestamps without an offset.
function timestampWithZone(timestamp) {
  return /(?:Z|[+-]\d\d:\d\d)$/i.test(timestamp) ? timestamp : timestamp + 'Z';
}

// The download includes historical runs, simulators and recorded attempts
// that do not appear in the table of recent hardware measurements.
function datasetMetadata(feed, lastModified) {
  let firstDate;
  let lastDate;
  const fieldsByBenchmark = new Map();
  for (const row of feed) {
    if (typeof row?.timestamp !== 'string') continue;
    const date = normalizeDatasetGeneratedDate(timestampWithZone(row.timestamp.trim()));
    if (!date) continue;
    if (!firstDate || date < firstDate) firstDate = date;
    if (!lastDate || date > lastDate) lastDate = date;

    const benchmark = measuredBenchmark(row);
    if (!benchmark) continue;
    if (!fieldsByBenchmark.has(benchmark.name)) fieldsByBenchmark.set(benchmark.name, new Set());
    const fields = fieldsByBenchmark.get(benchmark.name);
    for (const field of benchmark.fields) fields.add(field);
  }
  const updated = new Date(Date.parse(lastModified));
  const names = [...fieldsByBenchmark.keys()].sort();
  const variableMeasured = names.flatMap(benchmark =>
    [...fieldsByBenchmark.get(benchmark)].sort().map(name => ({
      '@type': 'PropertyValue', name, measurementTechnique: benchmark,
    })));
  return {
    dateModified: Number.isFinite(updated.getTime()) ? updated.toISOString().slice(0, 10) : undefined,
    temporalCoverage: firstDate === lastDate ? firstDate : `${firstDate}/${lastDate}`,
    keywords: ['quantum computer benchmarks', 'quantum hardware', 'Metriq', ...names],
    variableMeasured: variableMeasured.length ? variableMeasured : undefined,
  };
}

export function summarizeRuns(feed, config, lastModified) {
  const latestByBenchmark = new Map();
  const devices = new Map();
  for (const row of withoutHiddenProviders(feed, config)) {
    const benchmark = measuredBenchmark(row)?.name;
    if (!benchmark || ![row.provider, row.device, row.timestamp].every(value => typeof value === 'string' && value.trim())) continue;
    if (row.provider.trim().toLowerCase() === 'local' || row.device_metadata?.simulator === true) continue;

    const timestamp = timestampWithZone(row.timestamp.trim());
    if (!normalizeDatasetGeneratedDate(timestamp)) continue;
    const time = Date.parse(timestamp);
    // The exported timestamps can distinguish runs within the same millisecond.
    const subMillisecond = (timestamp.match(/\.\d{3}(\d+)/)?.[1] ?? '').padEnd(6, '0');
    const run = { benchmark, row, time, subMillisecond };
    const previous = latestByBenchmark.get(benchmark);
    if (!previous || recentFirst(run, previous) < 0) latestByBenchmark.set(benchmark, run);
    if (!devices.has(row.provider)) devices.set(row.provider, new Set());
    devices.get(row.provider).add(row.device);
  }
  const runs = [...latestByBenchmark.keys()].sort().map(benchmark => latestByBenchmark.get(benchmark));
  return { runs, devices, dataset: datasetMetadata(feed, lastModified) };
}

function tableLink(filters) {
  const route = new URLSearchParams({
    view: 'results', results_tab: 'table', records: 'latest', results_anchor: 'table',
    ...filters,
  });
  return '../#' + escapeHtml(route.toString());
}

function measurementCell(results) {
  const format = value => `<data value="${value}">${rawNumber.format(value)}</data>`;
  // Gym's optional scalar score is distinct from the normalized metriq_score.
  if (Number.isFinite(results.score)) return format(results.score);
  return Object.entries(results)
    .filter(([, value]) => Number.isFinite(value))
    .map(([field, value]) => `${format(value)} ${escapeHtml(field)}`)
    .join('<br>') || 'See run details';
}

function renderRow({ benchmark, row, time }) {
  const link = tableLink({
    results_provider: row.provider, results_device: row.device,
    results_benchmark: benchmark, results_timestamp: row.timestamp,
  });
  const [workload] = graphConfigurations([{
    benchmark, rawParams: row.params, num_qubits: benchmarkWidthFromParams(row.params),
  }]);
  const score = row.metriq_score?.value ?? row.metriq_score;
  const date = new Date(time).toISOString().slice(0, 10);
  return `<tr>
    <th scope="row"><a href="${link}">${escapeHtml(benchmark)}</a></th>
    <td>${escapeHtml(row.device)}</td>
    <td>${escapeHtml(row.provider)}</td>
    <td>${escapeHtml(workload.label)}</td>
    <td class="raw-result">${measurementCell(row.results)}</td>
    <td>${Number.isFinite(score) ? score.toFixed(2) : 'Unavailable'}</td>
    <td><time datetime="${date}">${date}</time></td>
  </tr>`;
}

function measurementsTable(runs) {
  const headings = [
    'Benchmark', 'Device', 'Access provider', 'Workload size', 'Raw result',
    'Normalized run score', 'Run date (UTC)',
  ];
  return `<div class="reading-table" role="region" aria-label="Recent measurements" tabindex="0">
    <table>
      <thead><tr>${headings.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
      <tbody>${runs.map(renderRow).join('\n')}</tbody>
    </table>
  </div>`;
}

function renderDevices(devices) {
  return [...devices.keys()].sort().map(provider => {
    const links = [...devices.get(provider)].sort().map(device =>
      `<a href="${tableLink({ results_provider: provider, results_device: device })}">${escapeHtml(device)}</a>`);
    return `<dt>${escapeHtml(provider)}</dt><dd>${links.join(', ')}</dd>`;
  }).join('\n');
}

export async function writeResultsPage(outputDirectory, snapshot, config) {
  const runs = snapshot?.runs ?? [];
  const { temporalCoverage, dateModified } = snapshot?.dataset ?? {};
  const coverage = temporalCoverage ? ` The download covers runs dated ${temporalCoverage.replace('/', ' through ')} (UTC).` : '';
  const modified = dateModified ? ` The data file was last updated on ${dateModified}.` : '';
  const source = '<a href="https://github.com/unitaryfoundation/metriq-data">metriq-data</a>';
  const download = snapshot ? ` <a href="${escapeHtml(config.benchmarksUrl)}">Download the benchmark dataset (JSON)</a>.` : '';
  const documentation = config.gymDocsUrl
    ? ` See the <a href="${escapeHtml(config.gymDocsUrl)}">metriq-gym documentation</a> for benchmark definitions.`
    : '';
  let summary = snapshot ? '<p>This dataset contains no completed hardware runs with measurements.</p>' : '';
  if (runs.length) {
    const latestDate = new Date(Math.max(...runs.map(run => run.time))).toISOString().slice(0, 10);
    summary = `<section aria-labelledby="sample-heading">
      <h2 id="sample-heading">Recent measurements by benchmark</h2>
      <p>This snapshot shows the most recent completed hardware run with measurements for each benchmark, through <time datetime="${latestDate}">${latestDate}</time>. Select a benchmark to open its matching run in the interactive table.</p>
      ${measurementsTable(runs)}
      <p>The raw result is the benchmark’s own score or its individual values, labeled as in the dataset. A normalized run score of 100 matches the benchmark’s reference. Compare scores within the same benchmark, configuration and data series.</p>
    </section>
    <section aria-labelledby="devices-heading">
      <h2 id="devices-heading">Browse by device</h2>
      <p>Choose a device to see its results. Devices are grouped by the provider used to access them.</p>
      <dl>${renderDevices(snapshot.devices)}</dl>
    </section>`;
  }
  const body = `<h1>Quantum computer benchmark results</h1>
    <p>Explore ${runs.length ? '<a href="#sample-heading">recent measurements</a>' : 'measurements'} submitted by the Metriq community. The <a href="${escapeHtml(interactiveResults)}">interactive results table</a> lets you filter by benchmark, device and access provider.</p>
    ${snapshot?.leaderboard ? renderLeaderboard(snapshot.leaderboard) : ''}
    ${summary}
    <h2>About the data</h2>
    <p>The public dataset is maintained in ${source} and released under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> except where otherwise noted.${coverage}${modified}${download}</p>
    <p>The <a href="${paperUrl}">Metriq paper (arXiv:2603.08680)</a> explains how the benchmarks are scored.${documentation}</p>`;
  const structuredData = snapshot && URL.canParse(config.benchmarksUrl) ? {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'Metriq quantum computer benchmark results',
    description: 'Community-contributed quantum computer benchmark runs with device and provider identifiers, timestamps, workload parameters and benchmark measurements.',
    url: siteOrigin + '/results/',
    ...snapshot.dataset,
    isAccessibleForFree: true,
    citation: paperUrl,
    license: 'https://creativecommons.org/licenses/by/4.0/',
    publisher: { '@type': 'Organization', name: 'Unitary Foundation', url: 'https://unitary.foundation/' },
    distribution: { '@type': 'DataDownload', contentUrl: config.benchmarksUrl, encodingFormat: 'application/json' },
  } : undefined;
  const html = renderSearchPage({ pagePath: '/results/', title: 'Quantum Computer Benchmark Results | Metriq', description, body, structuredData });
  const directory = path.join(outputDirectory, 'results');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'index.html'), html);
}
