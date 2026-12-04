import type { RecordAggMode } from './records.js';

type GraphSelection = {
  benchmark: string;
  configuration: string;
  provider: string;
  manufacturers: readonly string[];
  recordMode: RecordAggMode;
};

export function graphRouteParams(selection: GraphSelection, available: readonly string[]): Record<string, string> {
  const params: Record<string, string> = { view: 'results', results_tab: 'graph', records: selection.recordMode };
  if (selection.provider) params.results_provider = selection.provider;
  if (selection.benchmark) params.results_benchmark = selection.benchmark;
  if (selection.configuration) params.results_configuration = selection.configuration;
  const selected = available.filter(name => selection.manufacturers.includes(name));
  if (selected.length !== available.length) params.results_manufacturers = JSON.stringify(selected);
  return params;
}

export function manufacturersFromRoute(value: string | undefined, available: readonly string[]): string[] {
  if (value === undefined) return [...available];
  try {
    const names: unknown = JSON.parse(value);
    if (Array.isArray(names)) return available.filter(name => names.includes(name));
  } catch {
    // An unrecognized selection should never broaden a shared comparison.
  }
  return [];
}
