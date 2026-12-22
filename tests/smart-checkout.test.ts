import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PAYMENT_OPTIONS, PURCHASE, benefitsFor, buildSmartCheckout, buildTransferComparison, feeFor, optionDef,
} from "../src/smart-checkout.ts";

describe("smart checkout benefit calculations", () => {
  it("computes the $2,450 travel-card miles and estimated value from the reward rules", () => {
    const travel = optionDef("travel")!;
    const b = benefitsFor(PURCHASE.amount, travel, 71.35);
    assert.equal(b.baseMiles, 9800);
    assert.equal(b.promoMiles, 200);
    assert.equal(b.miles, 10000);
    assert.equal(b.estValue, 150);
    assert.equal(b.dollarBenefit, 150);
    assert.match(b.headline, /10,000/);
    assert.match(b.math, /4× miles/);
  });

  it("computes $500 cash back from 5% plus the labeled promo", () => {
    const cash = optionDef("cashback")!;
    const b = benefitsFor(PURCHASE.amount, cash, 71.35);
    assert.equal(b.baseCashBack, 122.5);
    assert.equal(b.promoFixed, 377.5);
    assert.equal(b.cashBack, 500);
    assert.equal(b.dollarBenefit, 500);
    assert.match(b.headline, /\$500\.00 cash back/);
  });

  it("computes the $0 ACH fee and $71.35 savings versus the card-network fee", () => {
    const cardFee = feeFor(PURCHASE.amount, { rate: 0.029, fixed: 0.30 });
    assert.equal(cardFee, 71.35);
    const ach = optionDef("ach")!;
    const b = benefitsFor(PURCHASE.amount, ach, cardFee);
    assert.equal(b.fee, 0);
    assert.equal(b.savedVsCard, 71.35);
    assert.equal(b.dollarBenefit, 71.35);
  });

  it("selects cash back as best value because it has the highest dollar benefit", () => {
    const quote = buildSmartCheckout();
    assert.equal(quote.purchase.amount, 2450);
    assert.equal(quote.bestOptionId, "cashback");
    const cash = quote.options.find((o) => o.id === "cashback")!;
    const travel = quote.options.find((o) => o.id === "travel")!;
    const ach = quote.options.find((o) => o.id === "ach")!;
    assert.ok(cash.benefits.dollarBenefit > travel.benefits.dollarBenefit);
    assert.ok(cash.benefits.dollarBenefit > ach.benefits.dollarBenefit);
    assert.match(quote.templateRecommendation, /\$500\.00/);
    assert.match(quote.disclaimer, /not real card terms/);
  });

  it("marks bank-to-merchant ACH as the cheapest transfer route", () => {
    const t = buildTransferComparison(2450);
    assert.equal(t.routes.length, 4);
    assert.equal(t.cheapestId, "bank_to_merchant");
    assert.equal(t.cheapestFee, 0);
    assert.equal(t.savedVsCard, 71.35);
    const cardToCard = t.routes.find((r) => r.id === "card_to_card")!;
    const cardToMerchant = t.routes.find((r) => r.id === "card_to_merchant")!;
    const bankToCard = t.routes.find((r) => r.id === "bank_to_card")!;
    assert.equal(cardToCard.fee, 73.5);
    assert.equal(cardToMerchant.fee, 71.35);
    assert.equal(bankToCard.fee, 36.75);
  });

  it("keeps fictional product names and labeled ACH simulation", () => {
    assert.equal(PAYMENT_OPTIONS.length, 3);
    assert.equal(optionDef("ach")!.simulated, true);
    assert.match(optionDef("ach")!.simulatedReason || "", /simulated/i);
  });
});
