import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  allowedFor, answerQuestion, explainCharge, recommendCheckout, templateExplanation, ungroundedAmount,
  type CardCtx, type ChargeCtx,
} from "../src/ai.ts";
import type { Recognition } from "../src/recognizer.ts";
import { buildSmartCheckout } from "../src/smart-checkout.ts";

const rec = (over: Partial<Recognition> = {}): Recognition => ({
  looksLikeYou: 0.18, pNotYou: 0.82, verdict: "DOESNT_LOOK_LIKE_YOU",
  headline: "Doesn't look like you (18% looks like you)",
  facts: ["$249.00 from IronWorks Gym.", "You saved this card 26 months ago."],
  suggestion: "Lock this card.",
  topReasons: [], features: {}, contributions: [],
  explainer: "template", model: "logistic_regression (synthetic training data)",
  ...over,
});

const card = (status: CardCtx["status"] = "active"): CardCtx => ({
  id: "card_gym", merchant: "IronWorks Gym", category: "Gym membership you quit",
  card: "AMEX ending 0005", status, savedAt: "Sep 1, 2024, 9:00 AM ET",
  subscription: "Membership $39.00 every 30 days", lastCharge: "$39.00 on Oct 1, 2025",
  completedCharges: 12, usualAmount: 39, historyNote: "You may have forgotten this card is still saved.",
});

const charge = (over: Partial<ChargeCtx> = {}): ChargeCtx => ({
  id: "chg_gym", cardId: "card_gym", merchant: "IronWorks Gym", amount: 249,
  description: "Reactivation fee", at: "Nov 10, 2026, 9:00 AM ET", status: "completed",
  ...over,
});

describe("AI grounding and fallback", () => {
  it("accepts dollar amounts that appear in the provided facts", () => {
    const data = { charge: { amount: 249 }, usual: 39 };
    assert.equal(ungroundedAmount("This $249.00 fee is above your usual $39.00.", data), null);
  });

  it("rejects a dollar amount that was never in the facts", () => {
    const data = { charge: { amount: 249 } };
    const err = ungroundedAmount("They also charged $12.00 in tax.", data);
    assert.ok(err && /12\.00/.test(err));
  });

  it("limits recommended actions by card status", () => {
    assert.deepEqual(allowedFor("active"), ["keep", "lock_card", "revoke_card", "dispute"]);
    assert.deepEqual(allowedFor("locked"), ["keep", "unlock_card", "revoke_card", "dispute"]);
    assert.deepEqual(allowedFor("revoked"), ["keep", "dispute"]);
  });

  it("template explanation recommends lock for a suspicious charge on an active card", () => {
    const t = templateExplanation(rec(), card("active"), [], charge());
    assert.equal(t.source, "template");
    assert.equal(t.recommendedAction, "lock_card");
    assert.equal(t.scoreFrom, "logistic_regression");
    assert.match(t.explanation, /Doesn't look like you/);
  });

  it("template explanation recommends keep when the cardholder confirmed the purchase", () => {
    const t = templateExplanation(rec({ verdict: "NOT_SURE", looksLikeYou: 0.45 }), card("active"), [], charge({ userConfirmedLegitimate: true, amount: 2450 }));
    assert.equal(t.recommendedAction, "keep");
    assert.match(t.explanation, /confirmed this purchase is legitimate/);
  });

  it("forceFallback explainCharge never calls Gemini and stays labeled template", async () => {
    const ai = await explainCharge(charge(), rec(), card("active"), { forceFallback: true });
    assert.equal(ai.source, "template");
    assert.equal(ai.attempts[0]?.error, "forced fallback (test)");
    assert.equal(ai.recommendedAction, "lock_card");
  });

  it("Q&A template fallback restates recognizer facts and proposes no action", async () => {
    const a = await answerQuestion("Should I lock this card?", {
      cards: [card()], charges: [charge()], focus: { charge: charge(), recognizer: rec() },
    }, { forceFallback: true });
    assert.equal(a.source, "template");
    assert.equal(a.proposedAction, "none");
    assert.equal(a.cardId, null);
    assert.match(a.answer, /recognizer/i);
  });

  it("checkout recommendation fallback uses the computed best option and grounded dollars", async () => {
    const quote = buildSmartCheckout();
    const r = await recommendCheckout(quote, { forceFallback: true });
    assert.equal(r.source, "template");
    assert.equal(r.recommendedOptionId, "cashback");
    assert.match(r.text, /\$500\.00/);
    assert.equal(ungroundedAmount(r.text, {
      cashBack: 500, estValue: 150, savedVsCard: 71.35, amount: 2450, fee: 0,
      miles: 10000, baseCashBack: 122.5, promo: 377.5,
    }), null);
  });
});
