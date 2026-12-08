import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeRuns, writeResultsPage } from './results-page.mjs';
import { siteOrigin } from './search-page.mjs';

export const pagePaths = ['/', '/results/'];

async function loadFeed(sourceUrl) {
  if (process.env.METRIQ_RESULTS_FILE) {
    return JSON.parse(await readFile(process.env.METRIQ_RESULTS_FILE, 'utf8'));
  }
  const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Could not load ${sourceUrl} (HTTP ${response.status})`);
  return response.json();
}

const root = fileURLToPath(new URL('../', import.meta.url));

export async function writeSearchPages(directory, feed, config) {
  const summary = feed === null ? null : summarizeRuns(feed, config);
  await writeResultsPage(directory, summary, config);
  const urls = pagePaths.map(route => `  <url><loc>${siteOrigin}${route}</loc></url>`);
  await writeFile(path.join(directory, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`);
}

// A custom Docker deployment can use a mounted dataset or change the feed
// remotely at startup. Never show the production snapshot for a different feed.
async function loadMountedFeed(url) {
  if (url !== '/metriq-data/benchmark.latest.json') return null;
  try {
    const data = JSON.parse(await readFile(path.join(root, url), 'utf8'));
    if (Array.isArray(data)) return data;
    throw new Error('Expected an array of benchmark records');
  } catch (error) {
    console.warn(`Serving the dashboard without a measurement snapshot: ${error.message}`);
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = JSON.parse(await readFile(path.join(root, 'data/config.json'), 'utf8'));
  const runtime = process.argv.includes('--runtime-results');
  const feed = runtime
    ? await loadMountedFeed(config.benchmarksUrl)
    : await loadFeed(config.benchmarksUrl);
  if (!runtime && !Array.isArray(feed)) throw new TypeError('Expected an array of benchmark records');
  await writeSearchPages(root, feed, config);
}
