import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { graphConfigurations, withoutHiddenProviders } from '../records.js';
import { escapeHtml, renderSearchPage, siteOrigin } from './search-page.mjs';

const interactiveResults = '../#view=results&results_tab=table&records=latest';
const description = 'Explore quantum computer benchmark results from Metriq. Find device measurements, benchmark configurations, normalized scores and the public dataset.';
const measurements = new Map([
  ['BSEQ', ['largest_connected_size', 'qubits in the largest connected group']],
  ['CLOPS', ['clops_score', 'circuit layer operations per second']],
  ['Linear Ramp QAOA', ['score', 'mean effective approximation ratio']],
  ['Mirror Circuits', ['polarization', 'polarization']],
  ['QML Kernel', ['accuracy_score', 'accuracy']],
  ['Quantum Fourier Transform', ['accuracy_score', 'fidelity']],
  ['WIT', ['expectation_value', 'output-one probability']],
]);
const rawNumber = new Intl.NumberFormat('en', { maximumSignificantDigits: 5 });

function hasMeasurement(value) {
  return Array.isArray(value) ? value.some(hasMeasurement) : Number.isFinite(value);
}

function recentFirst(a, b) {
  return b.time - a.time
    || b.subMillisecond.localeCompare(a.subMillisecond)
    || a.row.provider.localeCompare(b.row.provider, 'en')
    || a.row.device.localeCompare(b.row.device, 'en')
    || JSON.stringify(a.row).localeCompare(JSON.stringify(b.row), 'en');
}

export function summarizeRuns(feed, config) {
  const latestByBenchmark = new Map();
  const devices = new Map();
  for (const row of withoutHiddenProviders(feed, config)) {
    const benchmark = row?.params?.benchmark_name ?? row?.job_type;
    if (![benchmark, row?.provider, row?.device, row?.timestamp].every(value => typeof value === 'string' && value.trim())) continue;
    if (row.outcome != null && row.outcome !== 'completed') continue;
    if (row.provider.trim().toLowerCase() === 'local' || row.device_metadata?.simulator === true) continue;
    if (!Object.values(row.results ?? {}).some(hasMeasurement)) continue;

    // Match metriq-data's UTC interpretation of older timestamps without an offset.
    const timestamp = /(?:Z|[+-]\d\d:\d\d)$/i.test(row.timestamp) ? row.timestamp : row.timestamp + 'Z';
    const time = Date.parse(timestamp);
    if (!Number.isFinite(time)) continue;
    // The exported timestamps can distinguish runs within the same millisecond.
    const subMillisecond = (timestamp.match(/\.\d{3}(\d+)/)?.[1] ?? '').padEnd(6, '0');
    const run = { benchmark, row, time, subMillisecond };
    const previous = latestByBenchmark.get(benchmark);
    if (!previous || recentFirst(run, previous) < 0) latestByBenchmark.set(benchmark, run);
    if (!devices.has(row.provider)) devices.set(row.provider, new Set());
    devices.get(row.provider).add(row.device);
  }
  const runs = [...latestByBenchmark.keys()].sort().map(benchmark => latestByBenchmark.get(benchmark));
  return { runs, devices };
}

function tableLink(filters) {
  const route = new URLSearchParams({
    view: 'results', results_tab: 'table', records: 'latest', results_anchor: 'table',
    ...filters,
  });
  return '../#' + escapeHtml(route.toString());
}

function measurementCell(benchmark, row) {
  const width = row.params?.num_qubits_in_chain;
  const [field, label] = benchmark === 'EPLG'
    ? [`eplg_${width}`, `error per layered gate at ${width} qubits`]
    : measurements.get(benchmark) ?? ['score', 'benchmark score'];
  const value = row.results[field];
  if (!Number.isFinite(value)) return 'See run details';
  return `<data value="${value}">${rawNumber.format(value)}</data> ${escapeHtml(label)}`;
}

function workload(benchmark, params) {
  const [configuration] = graphConfigurations([{ benchmark, rawParams: params }]);
  const fields = [configuration.label];
  if (benchmark === 'Linear Ramp QAOA') {
    if (params.graph_type) fields.push(`${params.graph_type} graph`);
    if (Array.isArray(params.qaoa_layers)) fields.push(`${params.qaoa_layers.join(', ')} layers`);
  }
  if (benchmark === 'CLOPS' && params.mode) fields.push(params.mode);
  if (benchmark === 'Quantum Fourier Transform' && params.method != null) fields.push(`method ${params.method}`);
  return fields.join(' · ');
}

function renderRow({ benchmark, row, time }) {
  const link = tableLink({
    results_provider: row.provider, results_device: row.device,
    results_benchmark: benchmark, results_timestamp: row.timestamp,
  });
  const score = row.metriq_score?.value ?? row.metriq_score;
  const date = new Date(time).toISOString().slice(0, 10);
  return `<tr>
    <th scope="row"><a href="${link}">${escapeHtml(benchmark)}</a></th>
    <td>${escapeHtml(row.device)}</td>
    <td>${escapeHtml(row.provider)}</td>
    <td>${escapeHtml(workload(benchmark, row.params ?? {}))}</td><td>${measurementCell(benchmark, row)}</td>
    <td>${Number.isFinite(score) ? score.toFixed(2) : 'Unavailable'}</td>
    <td><time datetime="${date}">${date}</time></td>
  </tr>`;
}

function measurementsTable(runs) {
  const headings = [
    'Benchmark', 'Device', 'Access provider', 'Workload', 'Raw measurement',
    'Published run score', 'Run date (UTC)',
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
      <p>The run score is the published normalized score for that benchmark. A score of 100 matches its reference. When a run has no published score, its raw measurements are still available in the run details. Compare scores within the same benchmark, configuration and data series.</p>
    </section>
    <section aria-labelledby="devices-heading">
      <h2 id="devices-heading">Browse by device</h2>
      <p>Choose a device to see its results. Devices are grouped by the provider used to access them.</p>
      <dl>${renderDevices(snapshot.devices)}</dl>
    </section>`;
  }
  const body = `<h1>Quantum computer benchmark results</h1>
    <p>Explore measurements submitted by the Metriq community. The <a href="${escapeHtml(interactiveResults)}">interactive results table</a> lets you filter by benchmark, device and access provider. Open a row to inspect the run parameters and raw results.</p>
    ${summary}
    <h2>About the data</h2>
    <p>The public dataset is maintained in ${source} and released under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> except where otherwise noted.${download}${documentation}</p>`;
  const structuredData = snapshot && URL.canParse(config.benchmarksUrl) ? {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'Metriq quantum computer benchmark results',
    description: 'Community-contributed quantum computer benchmark runs with device and provider identifiers, timestamps, workload parameters and benchmark measurements.',
    url: siteOrigin + '/results/',
    license: 'https://creativecommons.org/licenses/by/4.0/',
    publisher: { '@type': 'Organization', name: 'Unitary Foundation', url: 'https://unitary.foundation/' },
    distribution: { '@type': 'DataDownload', contentUrl: config.benchmarksUrl, encodingFormat: 'application/json' },
  } : undefined;
  const html = renderSearchPage({ pagePath: '/results/', title: 'Quantum Computer Benchmark Results | Metriq', description, body, structuredData });
  const directory = path.join(outputDirectory, 'results');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'index.html'), html);
}
