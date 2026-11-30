import test from 'node:test';
import assert from 'node:assert/strict';
import { placeDeviceLabels } from '../graph-labels.js';

const identity = value => value;
const font = 11;
const point = (x, y, width = 50) => ({ timestamp: x, metricValue: y, deviceLabelWidth: width });

test('coincident devices all get visible, separated labels and displaced labels get leaders', () => {
  const runs = Array.from({ length: 9 }, () => point(90, 60));
  const labels = placeDeviceLabels(runs, identity, identity, 180, 130, font);
  for (const [i, a] of labels.entries()) {
    assert.ok(a.visible);
    assert.ok(a.x >= 0 && a.x + 50 <= 180 && a.y >= 0 && a.y + font <= 130);
    for (const b of labels.slice(i + 1)) {
      assert.ok(a.x + 50 < b.x || b.x + 50 < a.x || a.y + font < b.y || b.y + font < a.y);
    }
    if (a.leader) {
      assert.equal(a.leaderX, Math.min(a.x + 50, Math.max(90, a.x)));
      assert.equal(a.leaderY, Math.min(a.y + font, Math.max(60, a.y)));
    }
  }
  assert.ok(labels.some(label => label.leader));
  assert.ok(labels.some(label => !label.leader));
});

test('labels stay within a narrow plot at both edges and avoid other devices', () => {
  const runs = [point(80, 40, 80), point(0, 0, 65), point(89, 79, 35)];
  const labels = placeDeviceLabels(runs, identity, identity, 90, 80, font);
  for (const [index, label] of labels.entries()) {
    const width = runs[index].deviceLabelWidth;
    assert.ok(label.visible);
    assert.ok(label.x >= 0 && label.x + width <= 90 && label.y >= 0 && label.y + font <= 80);
    for (const { timestamp: x, metricValue: y } of runs) {
      assert.ok(label.x + width <= x - 5 || label.x >= x + 5 || label.y + font <= y - 5 || label.y >= y + 5);
    }
  }
});

test('uses scaled coordinates in input order and omits points outside the viewport', () => {
  const runs = [point('1970-01-01T00:00:00.050Z', 10, 30), point(101, 10, 48), point(99, 51), point(0, 50, 90)];
  const labels = placeDeviceLabels(runs, x => 2 * x, y => 100 - 2 * y, 200, 100, font);
  assert.deepEqual(labels.map(label => label.visible), [true, false, false, true]);
  assert.equal(labels[0].leaderX, 107);
  assert.equal(labels[0].leaderY, 80);
});

test('overcrowded plots keep labels even when avoiding all overlaps is impossible', () => {
  const runs = [point(10, 7, 60), point(10, 7, 60)];
  const labels = placeDeviceLabels(runs, identity, identity, 20, 14, font);
  assert.ok(labels.every(label => label.visible && label.x === 0 && label.y >= 0 && label.y <= 3));
});
