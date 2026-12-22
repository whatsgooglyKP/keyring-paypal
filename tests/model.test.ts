import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildFeatures, predict, modelInfo } from "../src/model.ts";

describe("model feature building", () => {
  it("marks an on-cycle subscription renewal as recurring_fit", () => {
    const f = buildFeatures({
      amount: 15.49, usualAmount: 15.49, hasSub: true, subAmount: 15.49,
      daysSinceLast: 30, intervalDays: 30, firstCharge: false, night: false, velocity24h: 0,
    });
    assert.equal(f.recurring_fit, 1);
    assert.equal(f.off_cycle_sub, 0);
    assert.equal(f.dormant, 0);
    assert.equal(f.first_charge, 0);
    assert.equal(f.micro_amount, 0);
    assert.equal(f.log_amount, Math.log1p(15.49));
  });

  it("marks an off-cycle upgrade as off_cycle_sub, not recurring_fit", () => {
    const f = buildFeatures({
      amount: 89.99, usualAmount: 15.49, hasSub: true, subAmount: 15.49,
      daysSinceLast: 8, intervalDays: 30, firstCharge: false, night: false, velocity24h: 0,
    });
    assert.equal(f.recurring_fit, 0);
    assert.equal(f.off_cycle_sub, 1);
  });

  it("sets dormant when the merchant has not charged in more than 180 days", () => {
    const f = buildFeatures({
      amount: 249, usualAmount: 39, hasSub: true, subAmount: 39,
      daysSinceLast: 425, intervalDays: 30, firstCharge: false, night: false, velocity24h: 0,
    });
    assert.equal(f.dormant, 1);
    assert.equal(f.off_cycle_sub, 1);
  });

  it("flags micro amounts under $2 and caps 24h velocity at 10", () => {
    const f = buildFeatures({
      amount: 1.0, usualAmount: 6.25, hasSub: false, subAmount: 0,
      daysSinceLast: 1, intervalDays: 0, firstCharge: false, night: true, velocity24h: 14,
    });
    assert.equal(f.micro_amount, 1);
    assert.equal(f.velocity_24h, 10);
    assert.equal(f.night, 1);
    assert.equal(f.first_charge, 0);
  });

  it("treats a first charge with no subscription as first_charge and not a recurring fit", () => {
    const f = buildFeatures({
      amount: 2450, usualAmount: 25, hasSub: false, subAmount: 0,
      daysSinceLast: 1000, intervalDays: 0, firstCharge: true, night: false, velocity24h: 0,
    });
    assert.equal(f.first_charge, 1);
    assert.equal(f.recurring_fit, 0);
    assert.equal(f.off_cycle_sub, 0);
    assert.ok(f.log_amount_ratio > 0);
  });

  it("scores an on-cycle renewal as looking like the cardholder and a dormant gym fee as not", () => {
    const renewal = predict(buildFeatures({
      amount: 15.49, usualAmount: 15.49, hasSub: true, subAmount: 15.49,
      daysSinceLast: 30, intervalDays: 30, firstCharge: false, night: false, velocity24h: 0,
    }));
    const gym = predict(buildFeatures({
      amount: 249, usualAmount: 39, hasSub: true, subAmount: 39,
      daysSinceLast: 425, intervalDays: 30, firstCharge: false, night: false, velocity24h: 0,
    }));
    assert.ok(renewal.pNotYou < 0.5, `renewal pNotYou ${renewal.pNotYou}`);
    assert.ok(gym.pNotYou >= 0.5, `gym pNotYou ${gym.pNotYou}`);
    assert.equal(modelInfo.features.length, 10);
    assert.equal(modelInfo.trainedOn, "synthetic");
  });
});
