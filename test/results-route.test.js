import test from 'node:test';
import assert from 'node:assert/strict';
import { graphRouteParams, manufacturersFromRoute } from '../results-route.js';

const available = ['A & B', 'Lab, Delft', 'Unknown'];
const graph = {
  benchmark: 'Linear Ramp QAOA',
  configuration: '{"graph_type":"1D","num_qubits":100,"qaoa_layers":[10]}',
  provider: 'aws',
  manufacturers: ['Lab, Delft', 'A & B'],
  recordMode: 'latest',
};

test('a copied graph URL preserves configuration identity, manufacturer names, provider scope, and record mode', () => {
  const hash = new URLSearchParams(graphRouteParams(graph, available)).toString();
  const parsed = Object.fromEntries(new URLSearchParams(hash));
  assert.equal(parsed.view, 'results');
  assert.equal(parsed.results_tab, 'graph');
  assert.equal(parsed.results_provider, 'aws');
  assert.equal(parsed.results_benchmark, graph.benchmark);
  assert.equal(parsed.results_configuration, graph.configuration);
  assert.equal(parsed.records, 'latest');
  assert.deepEqual(manufacturersFromRoute(parsed.results_manufacturers, available), ['A & B', 'Lab, Delft']);
});

test('Best recorded is explicit and all manufacturers and no manufacturers have distinct URLs', () => {
  const all = graphRouteParams({ ...graph, provider: '', recordMode: 'all-time', manufacturers: available }, available);
  assert.equal(all.records, 'all-time');
  assert.equal(all.results_provider, undefined);
  assert.equal(all.results_manufacturers, undefined);
  assert.deepEqual(manufacturersFromRoute(all.results_manufacturers, available), available);
  const none = graphRouteParams({ ...graph, manufacturers: [] }, available);
  assert.equal(none.results_manufacturers, '[]');
  assert.deepEqual(manufacturersFromRoute(none.results_manufacturers, available), []);
});

test('stale or invalid manufacturer selections cannot silently expand the comparison', () => {
  assert.deepEqual(manufacturersFromRoute('["Old","Unknown"]', available), ['Unknown']);
  for (const value of ['["Old"]', 'not JSON', '42']) {
    assert.deepEqual(manufacturersFromRoute(value, available), []);
  }
});
