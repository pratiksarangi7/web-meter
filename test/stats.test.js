import assert from 'node:assert/strict';
import { test } from 'node:test';
import { median, rankSumPValue } from '../src/stats.js';

test('median of odd and even counts', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('rank-sum p-values match the exact distribution', () => {
  // Fully separated samples: 2 / C(10,5) and 2 / C(6,3).
  assert.equal(rankSumPValue([1, 2, 3, 4, 5], [6, 7, 8, 9, 10]), 2 / 252);
  assert.equal(rankSumPValue([4, 5, 6], [1, 2, 3]), 2 / 20);
});

test('identical samples are no evidence of a change', () => {
  assert.equal(rankSumPValue([0, 0, 0, 0, 0], [0, 0, 0, 0, 0]), 1);
});
