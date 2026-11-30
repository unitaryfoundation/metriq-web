import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePlatformListRoute,
  serializePlatformListRoute,
} from '../platform-route.js';

test('restores provider and retired-device filters from a Platforms deep link', () => {
  assert.deepEqual(parsePlatformListRoute({
    platform_provider: 'IBM',
    show_retired: 'false',
  }), {
    provider: 'IBM',
    manufacturer: '',
    showRetiredDevices: false,
    sortKey: 'score',
    sortDirection: 'desc',
  });
});

test('round-trips the shareable IBM active-devices view', () => {
  const expectedState = {
    provider: 'IBM',
    manufacturer: '',
    showRetiredDevices: false,
    sortKey: 'score',
    sortDirection: 'desc',
  };
  const params = new URLSearchParams({
    view: 'platforms',
    ...serializePlatformListRoute(expectedState),
  });

  assert.equal(params.toString(), 'view=platforms&platform_provider=IBM&show_retired=false');
  assert.deepEqual(
    parsePlatformListRoute(Object.fromEntries(params)),
    expectedState,
  );
});

test('serializes non-default Platforms state into shareable parameters', () => {
  assert.deepEqual(serializePlatformListRoute({
    provider: 'aws',
    manufacturer: 'rigetti',
    showRetiredDevices: false,
    sortKey: 'provider',
    sortDirection: 'asc',
  }), {
    platform_provider: 'aws',
    platform_manufacturer: 'rigetti',
    show_retired: 'false',
    platform_sort: 'provider',
    platform_sort_dir: 'asc',
  });
});

test('keeps default Platforms state out of the URL', () => {
  assert.deepEqual(serializePlatformListRoute({
    provider: '',
    manufacturer: '',
    showRetiredDevices: true,
    sortKey: 'score',
    sortDirection: 'desc',
  }), {});
});

test('round-trips a manufacturer filter with and without a provider', () => {
  for (const provider of ['', 'aws']) {
    const route = { platform_manufacturer: 'iqm' };
    if (provider) route.platform_provider = provider;
    const state = parsePlatformListRoute(route);
    assert.equal(state.provider, provider);
    assert.equal(state.manufacturer, 'iqm');
    assert.deepEqual(serializePlatformListRoute(state), route);
  }
});

test('manufacturer sorts alphabetically by default and round-trips in either direction', () => {
  const route = { platform_sort: 'hardware_manufacturer' };
  const state = parsePlatformListRoute(route);
  assert.equal(state.sortKey, 'hardware_manufacturer');
  assert.equal(state.sortDirection, 'asc');
  for (const sortDirection of ['asc', 'desc']) {
    const sorted = { ...state, sortDirection };
    assert.deepEqual(parsePlatformListRoute(serializePlatformListRoute(sorted)), sorted);
  }
});

test('falls back safely for malformed Platforms route values', () => {
  assert.deepEqual(parsePlatformListRoute({
    platform_sort: 'unknown',
    platform_sort_dir: 'asc',
    show_retired: 'maybe',
  }), {
    provider: '',
    manufacturer: '',
    showRetiredDevices: true,
    sortKey: 'score',
    sortDirection: 'desc',
  });
});
