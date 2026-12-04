// Regression tests for duplicate-record aggregation (issue #26).
// Runs against the compiled records.js: `npm test` builds first.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  benchmarkWidthFromParams, buildRunManufacturerLookup, compareManufacturers, dedupeRunsForDisplay, graphConfigurations,
  isProviderHidden, normalizeRecordOutcome, normalizeRecordOutcomeDetail,
  recordInstanceSig, variantParamSummaries, withoutHiddenProviders,
} from '../records.js';

const getScore = (run) => {
  const v = run?.metrics?.score;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

const makeRun = (overrides = {}) => ({
  provider: 'aws',
  device: 'ionq_forte-1',
  benchmark: 'Linear Ramp QAOA',
  timestamp: '2026-07-10T15:14:15Z',
  metrics: { score: 50 },
  rawParams: { benchmark_name: 'Linear Ramp QAOA', num_qubits: 10, shots: 1000 },
  ...overrides,
});

test('keeps reported manufacturers and fills gaps from the latest annotation for the same platform', () => {
  const reported = (manufacturer) => ({ hardware_manufacturer: manufacturer });
  const rows = [
    makeRun({ timestamp: '2026-07-09T00:00:00Z', device_metadata: reported(' maker B ') }),
    makeRun({ timestamp: '2026-07-01T00:00:00Z', device_metadata: reported('maker A') }),
    makeRun({ timestamp: '2026-07-10T00:00:00Z', device_metadata: reported(' ') }),
    makeRun({ provider: 'other', device_metadata: reported('maker C') }),
    makeRun({ provider: 'other' }),
    makeRun({ device: 'unreported', device_metadata: reported(42) }),
  ];
  const manufacturerFor = buildRunManufacturerLookup(rows);
  assert.deepEqual(rows.map(manufacturerFor), ['maker B', 'maker A', 'maker B', 'maker C', 'maker C', '']);
});

test('manufacturer sorting keeps unreported devices last in both directions', () => {
  const manufacturers = ['', 'rigetti', 'ionq', 'iqm'];
  assert.deepEqual(manufacturers.toSorted((a, b) => compareManufacturers(a, b, 'asc')), ['ionq', 'iqm', 'rigetti', '']);
  assert.deepEqual(manufacturers.toSorted((a, b) => compareManufacturers(a, b, 'desc')), ['rigetti', 'iqm', 'ionq', '']);
});

test('runs differing by num_qubits are all displayed (issue #26)', () => {
  const q10 = makeRun({ metrics: { score: 55.75 }, rawParams: { benchmark_name: 'Linear Ramp QAOA', num_qubits: 10, shots: 1000 } });
  const q20 = makeRun({
    timestamp: '2026-07-10T15:14:26Z',
    metrics: { score: 84.44 },
    rawParams: { benchmark_name: 'Linear Ramp QAOA', num_qubits: 20, shots: 1000 },
  });
  for (const mode of ['all-time', 'latest']) {
    const kept = dedupeRunsForDisplay([q10, q20], mode, getScore);
    assert.equal(kept.length, 2, `${mode} mode must keep both qubit-count variants`);
    assert.ok(kept.includes(q10) && kept.includes(q20));
  }
});

test('true duplicates (same instance, different sampling effort) still collapse', () => {
  const older = makeRun({ timestamp: '2026-07-01T00:00:00Z', metrics: { score: 80 }, rawParams: { num_qubits: 10, shots: 500, seed: 1 } });
  const newer = makeRun({ timestamp: '2026-07-10T00:00:00Z', metrics: { score: 60 }, rawParams: { num_qubits: 10, shots: 1000, seed: 2 } });

  const allTime = dedupeRunsForDisplay([older, newer], 'all-time', getScore);
  assert.deepEqual(allTime, [older], 'all-time keeps the best-scoring record');

  const latest = dedupeRunsForDisplay([older, newer], 'latest', getScore);
  assert.deepEqual(latest, [newer], 'latest keeps the most recent record');
});

test('latest mode prefers a scored record over a newer scoreless one', () => {
  const scored = makeRun({ timestamp: '2026-07-01T00:00:00Z', metrics: { score: 70 } });
  const scoreless = makeRun({ timestamp: '2026-07-10T00:00:00Z', metrics: {} });
  const kept = dedupeRunsForDisplay([scored, scoreless], 'latest', getScore);
  assert.deepEqual(kept, [scored]);
});

test('runs without rawParams collapse per device/benchmark as before', () => {
  const a = makeRun({ timestamp: '2026-07-01T00:00:00Z', metrics: { score: 90 }, rawParams: undefined });
  const b = makeRun({ timestamp: '2026-07-10T00:00:00Z', metrics: { score: 40 }, rawParams: undefined });
  const kept = dedupeRunsForDisplay([a, b], 'all-time', getScore);
  assert.deepEqual(kept, [a]);
});

test('recordInstanceSig ignores key order and sampling-effort params', () => {
  const sigA = recordInstanceSig({ num_qubits: 10, graph: 'ring', shots: 100, seed: 7 });
  const sigB = recordInstanceSig({ seed: 99, graph: 'ring', shots: 5000, num_qubits: 10 });
  assert.equal(sigA, sigB);
  assert.notEqual(sigA, recordInstanceSig({ num_qubits: 20, graph: 'ring' }));
});

test('variantParamSummaries labels only params that vary and skips excluded ones', () => {
  const shallow = makeRun({ benchmark: 'Mirror Circuits', rawParams: { benchmark_name: 'Mirror Circuits', width: 30, num_layers: 4, shots: 100 } });
  const deep = makeRun({ benchmark: 'Mirror Circuits', rawParams: { benchmark_name: 'Mirror Circuits', width: 30, num_layers: 16, shots: 200 } });
  const lonely = makeRun({ device: 'other_device' });
  const summaries = variantParamSummaries([shallow, deep, lonely], ['benchmark_name', 'num_qubits', 'max_qubits', 'width']);
  assert.equal(summaries.get(shallow), 'num_layers=4');
  assert.equal(summaries.get(deep), 'num_layers=16');
  assert.equal(summaries.get(lonely), '', 'runs with no siblings get no badge');
});

test('qubit-count-only variants get no badge (benchmark size column covers them)', () => {
  const q10 = makeRun({ rawParams: { benchmark_name: 'Linear Ramp QAOA', num_qubits: 10 } });
  const q20 = makeRun({ rawParams: { benchmark_name: 'Linear Ramp QAOA', num_qubits: 20 } });
  const summaries = variantParamSummaries([q10, q20], ['benchmark_name', 'num_qubits', 'max_qubits', 'width', 'num_qubits_in_chain']);
  assert.equal(summaries.get(q10), '');
  assert.equal(summaries.get(q20), '');
});

test('hidden providers are omitted case-insensitively without mutating source data', () => {
  const rows = [
    makeRun({ provider: 'ibm', device: 'ibm_fez' }),
    makeRun({ provider: 'LOCAL', device: 'ibm_fez' }),
  ];
  const visible = withoutHiddenProviders(rows, { hiddenProviders: [' local '] });
  assert.deepEqual(visible, [rows[0]]);
  assert.equal(rows.length, 2, 'source data remains unchanged');
});

test('provider filtering always returns a new array', () => {
  const rows = [makeRun()];
  const visible = withoutHiddenProviders(rows, { hiddenProviders: [] });
  assert.deepEqual(visible, rows);
  assert.notStrictEqual(visible, rows);
  visible.pop();
  assert.equal(rows.length, 1, 'mutating the result does not affect the source array');
});

test('provider visibility is configurable', () => {
  assert.equal(isProviderHidden('local', { hiddenProviders: ['local'] }), true);
  assert.equal(isProviderHidden('local', {}), true, 'local stays hidden if production config fails to load');
  assert.equal(isProviderHidden('local', { hiddenProviders: [] }), false);
  assert.equal(isProviderHidden('ibm', { hiddenProviders: ['local'] }), false);
});

// ---- Record outcomes (metriq-data #518) ----

test('normalizeRecordOutcome accepts only the strict lowercase vocabulary', () => {
  for (const value of ['error', 'unsupported', 'not_applicable']) {
    assert.equal(normalizeRecordOutcome(value), value);
  }
  for (const value of ['completed', 'Unsupported', 'ERROR', ' error', 'not-applicable', '', null, undefined, 1, true, ['error'], { outcome: 'error' }]) {
    assert.equal(normalizeRecordOutcome(value), null, `${JSON.stringify(value)} is not a reported outcome`);
  }
});

test('normalizeRecordOutcomeDetail keeps the documented fields and drops blanks', () => {
  assert.deepEqual(
    normalizeRecordOutcomeDetail({
      reason: '  Compiler rejects 100-qubit circuits ',
      error_message: 'RuntimeError: too many qubits in routing',
      source: 'dispatch',
      source_url: 'https://example.test/job/1',
      unexpected: 'ignored',
    }),
    {
      reason: 'Compiler rejects 100-qubit circuits',
      errorMessage: 'RuntimeError: too many qubits in routing',
      source: 'dispatch',
      sourceUrl: 'https://example.test/job/1',
    },
  );
  // metriq-gym emits `outcome_detail: null` for plain failed-job uploads and
  // may omit any subset of fields.
  assert.deepEqual(
    normalizeRecordOutcomeDetail({ error_message: 'FAILED - query task failed', source: 'poll' }),
    { reason: null, errorMessage: 'FAILED - query task failed', source: 'poll', sourceUrl: null },
  );
  for (const empty of [null, undefined, {}, { reason: '   ' }, { reason: 7 }, [], 'reason']) {
    assert.equal(normalizeRecordOutcomeDetail(empty), null, `${JSON.stringify(empty)} carries no detail`);
  }
});

test('a completed record supersedes an outcome record for the same instance in both modes', () => {
  const completed = makeRun({ timestamp: '2026-07-01T00:00:00Z', metrics: { score: 12 } });
  const laterError = makeRun({ timestamp: '2026-09-04T11:50:40Z', metrics: {}, outcome: 'error' });
  for (const mode of ['all-time', 'latest']) {
    assert.deepEqual(dedupeRunsForDisplay([completed, laterError], mode, getScore), [completed], `${mode}: older completed run wins`);
    assert.deepEqual(dedupeRunsForDisplay([laterError, completed], mode, getScore), [completed], `${mode}: order does not matter`);
  }
});

test('among outcome records for the same instance the latest wins in both modes', () => {
  const older = makeRun({ timestamp: '2026-08-01T00:00:00Z', metrics: {}, outcome: 'error' });
  const newer = makeRun({ timestamp: '2026-09-04T11:50:40Z', metrics: {}, outcome: 'unsupported' });
  for (const mode of ['all-time', 'latest']) {
    assert.deepEqual(dedupeRunsForDisplay([older, newer], mode, getScore), [newer], `${mode}: newest claim wins`);
    assert.deepEqual(dedupeRunsForDisplay([newer, older], mode, getScore), [newer], `${mode}: order does not matter`);
  }
});

test('outcome records for a different benchmark instance stay visible', () => {
  const completed50 = makeRun({ metrics: { score: 40 }, rawParams: { benchmark_name: 'Linear Ramp QAOA', num_qubits: 50, shots: 1000 } });
  const error100 = makeRun({ timestamp: '2026-09-04T11:50:40Z', metrics: {}, outcome: 'error', rawParams: { benchmark_name: 'Linear Ramp QAOA', num_qubits: 100, shots: 1000 } });
  for (const mode of ['all-time', 'latest']) {
    const kept = dedupeRunsForDisplay([completed50, error100], mode, getScore);
    assert.equal(kept.length, 2, `${mode}: a 50q result must not hide the 100q outcome`);
  }
});

// ---- Benchmark size resolution (issue #51) ----

test('benchmarkWidthFromParams reads the width key each benchmark uses', () => {
  assert.equal(benchmarkWidthFromParams({ benchmark_name: 'Mirror Circuits', width: 12 }), 12);
  assert.equal(benchmarkWidthFromParams({ benchmark_name: 'EPLG', num_qubits_in_chain: 100 }), 100);
  assert.equal(benchmarkWidthFromParams({ benchmark_name: 'CLOPS', num_qubits: 100 }), 100);
  assert.equal(benchmarkWidthFromParams({ benchmark_name: 'WIT', num_qubits: '7' }), 7);
});

test('an eplg record reports its chain width instead of a blank cell', () => {
  const eplg = { benchmark_name: 'EPLG', lengths: [2, 4, 8, 16], num_qubits_in_chain: 18, num_samples: 5, shots: 500 };
  assert.equal(benchmarkWidthFromParams(eplg), 18);
});

test('device capacity is never read as a benchmark width', () => {
  assert.equal(benchmarkWidthFromParams({ device_metadata: { num_qubits: 20 } }), null);
  assert.equal(benchmarkWidthFromParams({ benchmark_name: 'BSEQ', shots: 1000 }), null);
  assert.equal(benchmarkWidthFromParams(null), null);
});

test('graph separates LR-QAOA widths and compares devices at the same width despite different sampling', () => {
  const q100 = makeRun({ rawParams: { num_qubits: 100, graph_type: '1D', qaoa_layers: [10] } });
  const q10 = makeRun({ rawParams: { num_qubits: 10, graph_type: '1D', qaoa_layers: [10], shots: 1000, trials: 10 } });
  const peer = makeRun({
    provider: 'ibm', device: 'ibm_fez',
    rawParams: { qaoa_layers: [10], graph_type: '1D', num_qubits: 10, shots: 500, trials: 5 },
  });
  const groups = graphConfigurations([q100, q10, peer]);
  assert.deepEqual(groups.map(g => g.label), ['10 qubits', '100 qubits']);
  assert.deepEqual(groups.map(g => g.runs), [[q10, peer], [q100]]);
  assert.deepEqual(graphConfigurations([peer, q100, q10]).map(g => g.key), groups.map(g => g.key));
});

test('graph separates mirror circuits of equal width at different depths', () => {
  const run = layers => makeRun({ benchmark: 'Mirror Circuits', rawParams: { width: 8, num_layers: layers } });
  const groups = graphConfigurations([run(64), run(4)]);
  assert.deepEqual(groups.map(g => g.label), ['8 qubits · 4 layers', '8 qubits · 64 layers']);
});

test('graph matches fixed QFT widths across schema versions and distinguishes genuine sweeps', () => {
  const run = params => makeRun({ benchmark: 'Quantum Fourier Transform', rawParams: { method: 1, ...params } });
  const fixed = run({ num_qubits: 12 });
  const oldFixed = run({ min_qubits: 12, max_qubits: 12, skip_qubits: 1, error_mitigation: [], num_shots: 1000 });
  const sweep = run({ min_qubits: 4, max_qubits: 12, skip_qubits: 4 });
  const denseSweep = run({ min_qubits: 4, max_qubits: 12, skip_qubits: 1 });
  const groups = graphConfigurations([fixed, oldFixed, sweep, denseSweep]);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.find(g => g.label === '12 qubits').runs, [fixed, oldFixed]);
  assert.equal(new Set(groups.map(g => g.label)).size, groups.length);
});

test('a selected graph configuration shows one result per platform across schema versions', () => {
  const oldBest = makeRun({
    benchmark: 'Quantum Fourier Transform', rawParams: { min_qubits: 12, max_qubits: 12 },
    timestamp: '2026-07-01T00:00:00Z', metrics: { score: 90 },
  });
  const recent = makeRun({
    benchmark: 'Quantum Fourier Transform', rawParams: { num_qubits: 12 },
    timestamp: '2026-07-10T00:00:00Z', metrics: { score: 80 },
  });
  const peer = { ...recent, device: 'other_device' };
  const [{ runs }] = graphConfigurations([oldBest, recent, peer]);
  assert.deepEqual(dedupeRunsForDisplay(runs, 'latest', getScore, { singleConfiguration: true }), [recent, peer]);
  assert.deepEqual(dedupeRunsForDisplay(runs, 'all-time', getScore, { singleConfiguration: true }), [oldBest, peer]);
  assert.deepEqual(dedupeRunsForDisplay(runs, 'all-time', getScore), [oldBest, recent, peer]);
});

test('graph retains other workload settings and separates known widths from unreported legacy sizes', () => {
  const base = { benchmark: 'Linear Ramp QAOA', num_qubits: 10 };
  const native = { ...base, rawParams: { num_qubits: 10, graph_type: 'NL' } };
  const chain = { ...base, rawParams: { num_qubits: 10, graph_type: '1D' } };
  const legacy = { benchmark: 'Linear Ramp QAOA', device_metadata: { num_qubits: 100 } };
  const groups = graphConfigurations([native, chain, legacy]);
  assert.equal(groups.length, 3);
  assert.equal(new Set(groups.map(g => g.label)).size, groups.length);
  assert.ok(groups.some(g => g.label.includes('1D')));
  assert.ok(groups.some(g => g.label.includes('NL')));
  assert.ok(!groups.some(g => g.label.includes('100')));
  assert.equal(graphConfigurations([base])[0].label, '10 qubits');
});

test('EPLG compares the same chain and depth schedule across sampling changes', () => {
  const run = params => makeRun({ benchmark: 'EPLG', rawParams: { num_qubits_in_chain: 100, ...params } });
  const old = run({ lengths: [2, 4, 8], num_samples: 5 });
  const recent = run({ lengths: [2, 4, 8], num_samples: 10, constrain_rb_offset_b: false });
  const deeper = run({ lengths: [2, 4, 8, 16] });
  const groups = graphConfigurations([old, recent, deeper]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.find(g => g.runs.includes(old)).runs, [old, recent]);
  assert.equal(new Set(groups.map(g => g.label)).size, 2);
});

test('CLOPS circuit and shot counts are part of its timed workload', () => {
  const run = (num_circuits, shots) => makeRun({
    benchmark: 'CLOPS', rawParams: { num_qubits: 100, num_layers: 100, num_circuits, shots },
  });
  assert.equal(graphConfigurations([run(1000, 100), run(100, 100), run(1000, 10)]).length, 3);
});

test('eplg chain width gets no variant badge either', () => {
  const shorter = makeRun({ benchmark: 'EPLG', rawParams: { benchmark_name: 'EPLG', num_qubits_in_chain: 18 } });
  const longer = makeRun({ benchmark: 'EPLG', rawParams: { benchmark_name: 'EPLG', num_qubits_in_chain: 20 } });
  const summaries = variantParamSummaries([shorter, longer], ['benchmark_name', 'num_qubits', 'max_qubits', 'width', 'num_qubits_in_chain']);
  assert.equal(summaries.get(shorter), '');
  assert.equal(summaries.get(longer), '');
});
