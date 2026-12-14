import { readFile } from 'node:fs/promises';
import { normalizeDatasetGeneratedDate } from '../dataset-metadata.js';
import { formatPlatformCoverage, renderPlatformScoreCell } from '../platform-components.js';
import {
  buildBenchmarkRunIndex, comparePlatformScores, getNormalizedBaselineKey,
  normalizePlatformLifecycle, platformTableRows,
} from '../platform-records.js';
import { benchmarkRecord, getDeviceKey, withoutHiddenProviders } from '../records.js';
import { escapeHtml } from './search-page.mjs';

async function readJson(url) {
  if (url.protocol === 'file:') return JSON.parse(await readFile(url, 'utf8'));
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status})`);
  return response.json();
}

export async function loadLeaderboard(indexUrl, feed, config) {
  const index = await readJson(indexUrl);
  if (!Array.isArray(index?.platforms)) throw new TypeError(`Invalid platform index at ${indexUrl}`);
  const platforms = withoutHiddenProviders(index.platforms, config);
  if (!platforms.length) return null;

  const details = new Map();
  await Promise.all(platforms.map(async ({ provider, device }) => {
    if (![provider, device].every(id => typeof id === 'string' && id.trim() && id !== '.' && id !== '..' && !/[\\/]/.test(id))) {
      throw new Error('Invalid platform identifier');
    }
    const url = new URL(`${encodeURIComponent(provider)}/${encodeURIComponent(device)}.json`, indexUrl);
    const detail = await readJson(url);
    if (detail.provider !== provider || detail.device !== device
        || (index.generated_at && detail.generated_at && detail.generated_at !== index.generated_at)) {
      throw new Error(`Platform details at ${url} do not match the index`);
    }
    details.set(getDeviceKey(provider, device), detail);
  }));

  const runs = buildBenchmarkRunIndex(withoutHiddenProviders(feed, config).map(benchmarkRecord));
  const rows = platformTableRows(platforms, details, runs).sort(comparePlatformScores);
  const { provider, device } = index.baseline ?? {};
  return {
    rows,
    date: normalizeDatasetGeneratedDate(index.generated_at),
    baseline: getNormalizedBaselineKey(provider, device),
  };
}

function leaderboardRow(row, baseline, maxScore) {
  const { provider, device, manufacturer, score, coverage, numQubits } = row;
  const route = new URLSearchParams({ view: 'platforms', provider, device, records: 'all-time' });
  const retired = normalizePlatformLifecycle(row.lifecycle)?.status === 'retired';
  const badges = [
    retired ? '<span class="device-badge status-badge--retired">Retired</span>' : '',
    baseline === getNormalizedBaselineKey(provider, device) ? '<span class="device-badge baseline-badge">Baseline</span>' : '',
  ].join('');
  return `<tr>
    <th scope="row"><a href="../#${escapeHtml(route)}">${escapeHtml(device)}</a>${badges}</th>
    <td>${renderPlatformScoreCell(score, maxScore)}</td>
    <td>${formatPlatformCoverage(coverage)}</td>
    <td>${numQubits ?? '–'}</td>
    <td>${escapeHtml(provider)}</td>
    <td>${escapeHtml(manufacturer || 'Unknown')}</td>
  </tr>`;
}

export function renderLeaderboard({ rows, baseline, date }) {
  const maxScore = rows[0].score;
  const asOf = date ? ` as of <time datetime="${date}">${date}</time>` : '';
  return `<section aria-labelledby="leaderboard">
    <h2 id="leaderboard">Metriq Score leaderboard</h2>
    <p>This ranking uses the best recorded result for each benchmark configuration${asOf}. Coverage shows the share of runnable benchmarks with results. Select a device for its score breakdown or <a href="../#view=platforms&amp;records=all-time">compare devices on the interactive leaderboard</a>.</p>
    <div class="reading-table leaderboard" role="region" aria-labelledby="leaderboard" tabindex="0">
      <table>
        <thead><tr>
          <th scope="col">Device</th><th scope="col" aria-sort="descending">Metriq Score</th>
          <th scope="col">Coverage</th><th scope="col">Qubits</th>
          <th scope="col">Access provider</th><th scope="col">Manufacturer</th>
        </tr></thead>
        <tbody>${rows.map(row => leaderboardRow(row, baseline, maxScore)).join('\n')}</tbody>
      </table>
    </div>
  </section>`;
}
