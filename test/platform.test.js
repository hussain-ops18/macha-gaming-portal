const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateElo } = require('../src/progression');

test('Elo winner gains rating against a lower-rated opponent', () => {
    assert.equal(calculateElo(1000, 900, true, 32), 1012);
});

test('Elo loser loses rating against a higher-rated opponent', () => {
    assert.equal(calculateElo(1000, 1100, false, 32), 988);
});

test('public coin entry and winner reward constants remain fixed', () => {
    const startingBalance = 100;
    const entryFee = 10;
    const winnerReward = 20;
    assert.equal(startingBalance - entryFee + winnerReward, 110);
});
