#!/usr/bin/env python3
"""
Labeled scenario evaluation for Keyring's charge recognizer.

Compares a transparent rules-only baseline against the trained logistic
regression in model/keyring_model.json, using the same feature definitions
as src/model.ts and scripts/train_model.py.

These scenarios are hand-labeled, realistic saved-card charges. They are
NOT the synthetic training split in model/metrics.json. Numbers written to
model/eval_scenarios.json come only from this run.

    python3 scripts/eval_recognizer.py
    python3 scripts/eval_recognizer.py --check   # fail if committed JSON drifts
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_PATH = os.path.join(ROOT, "model", "keyring_model.json")
OUT_PATH = os.path.join(ROOT, "model", "eval_scenarios.json")

# Positive class = not the cardholder (same convention as train_model.py).
# Decision threshold matches the app's alert rule: "looks like you" < 50%.
THRESHOLD = 0.5

FEATURES = [
    "log_amount",
    "log_amount_ratio",
    "recurring_fit",
    "off_cycle_sub",
    "log_days_since_last",
    "dormant",
    "first_charge",
    "night",
    "velocity_24h",
    "micro_amount",
]


def features_from_signals(s: dict) -> dict:
    """Must match buildFeatures() in src/model.ts and row() in train_model.py."""
    amount = float(s["amount"])
    usual = float(s["usualAmount"])
    has_sub = bool(s["hasSub"])
    sub_amount = float(s["subAmount"])
    days = float(s["daysSinceLast"])
    interval = float(s["intervalDays"])
    first = bool(s["firstCharge"])
    night = bool(s["night"])
    velocity = float(s["velocity24h"])
    fit = has_sub and abs(days - interval) <= 3 and abs(amount - sub_amount) <= 0.1 * sub_amount
    return {
        "log_amount": math.log1p(amount),
        "log_amount_ratio": math.log((amount + 1.0) / (usual + 1.0)),
        "recurring_fit": 1.0 if fit else 0.0,
        "off_cycle_sub": 1.0 if (has_sub and not fit) else 0.0,
        "log_days_since_last": math.log1p(min(days, 1000.0)),
        "dormant": 1.0 if days > 180 else 0.0,
        "first_charge": 1.0 if first else 0.0,
        "night": 1.0 if night else 0.0,
        "velocity_24h": float(min(velocity, 10.0)),
        "micro_amount": 1.0 if amount < 2 else 0.0,
    }


def load_model() -> dict:
    with open(MODEL_PATH, encoding="utf8") as f:
        artifact = json.load(f)
    if artifact.get("features") != FEATURES:
        raise SystemExit(f"model features {artifact.get('features')} do not match eval FEATURES")
    return artifact


def predict_p_not_you(artifact: dict, feats: dict) -> float:
    z = float(artifact["intercept"])
    for i, name in enumerate(artifact["features"]):
        z += float(artifact["coef"][i]) * ((feats[name] - float(artifact["mean"][i])) / float(artifact["scale"][i]))
    return 1.0 / (1.0 + math.exp(-z))


def rules_baseline(s: dict, feats: dict) -> tuple[bool, list[str]]:
    """
    Transparent rules a person could apply without a trained model.
    Flag as 'not the cardholder' when any rule fires.
    """
    reasons: list[str] = []
    amount = float(s["amount"])
    usual = float(s["usualAmount"]) or 1.0
    if feats["dormant"] and amount > 1.5 * usual:
        reasons.append("card dormant 180+ days and amount > 1.5× usual")
    if feats["micro_amount"] and s["velocity24h"] >= 2:
        reasons.append("tiny test-sized charge during a 24h burst")
    if s["hasSub"] and feats["off_cycle_sub"] and amount > 1.5 * float(s["subAmount"] or 0):
        reasons.append("subscription merchant charging > 1.5× plan price off-cycle")
    if amount >= 4.0 * usual and not feats["recurring_fit"]:
        reasons.append("amount is 4× or more of the usual charge here")
    if feats["night"] and amount > 2.0 * usual and not feats["recurring_fit"]:
        reasons.append("late-night charge more than 2× usual")
    if feats["first_charge"] and amount >= 200:
        reasons.append("first charge at this merchant for $200 or more")
    if feats["micro_amount"] and feats["first_charge"]:
        reasons.append("first charge is a tiny test-sized amount")
    return (len(reasons) > 0, reasons)


def scenario(
    sid: str,
    category: str,
    title: str,
    label: str,
    story: str,
    amount: float,
    usual: float,
    has_sub: bool = False,
    sub_amount: float = 0.0,
    days: float = 7.0,
    interval: float = 0.0,
    first: bool = False,
    night: bool = False,
    velocity: int = 0,
) -> dict:
    return {
        "id": sid,
        "category": category,
        "title": title,
        "label": label,  # "cardholder" or "not_cardholder"
        "story": story,
        "signals": {
            "amount": amount,
            "usualAmount": usual,
            "hasSub": has_sub,
            "subAmount": sub_amount,
            "daysSinceLast": days,
            "intervalDays": interval,
            "firstCharge": first,
            "night": night,
            "velocity24h": velocity,
        },
    }


def all_scenarios() -> list[dict]:
    """50 labeled saved-card charges covering the demo and nearby edge cases."""
    C, N = "cardholder", "not_cardholder"
    return [
        # --- normal recurring ---
        scenario("S01", "normal_recurring", "StreamCo+ monthly renewal", C,
                 "Premium monthly $15.49 charged 30 days after the last renewal.",
                 15.49, 15.49, True, 15.49, 30, 30),
        scenario("S02", "normal_recurring", "StreamCo+ renewal one day early", C,
                 "Same plan, billed 29 days after the last charge (within the 3-day window).",
                 15.49, 15.49, True, 15.49, 29, 30),
        scenario("S03", "normal_recurring", "StreamCo+ renewal two days late", C,
                 "Retry two days after the usual cycle, same amount.",
                 15.49, 15.49, True, 15.49, 32, 30),
        scenario("S04", "normal_recurring", "Weekly meal-kit renewal", C,
                 "A $22.99 weekly plan charged 7 days after the last box.",
                 22.99, 22.99, True, 22.99, 7, 7),
        scenario("S05", "normal_recurring", "Annual cloud backup renewal", C,
                 "A $49.00 yearly plan charged 365 days after the last renewal.",
                 49.00, 49.00, True, 49.00, 365, 365),
        scenario("S06", "normal_recurring", "News membership $9.99 on cycle", C,
                 "Monthly news plan, exact amount, 30-day cycle.",
                 9.99, 9.99, True, 9.99, 30, 30),
        scenario("S07", "normal_recurring", "Gym membership still active $39", C,
                 "IronWorks still in use: $39.00 monthly, 30 days after last bill, not dormant.",
                 39.00, 39.00, True, 39.00, 30, 30),
        scenario("S08", "normal_recurring", "Music plan $12.99 on cycle at night", C,
                 "On-cycle renewal that happens to post after midnight. Amount and cycle still match.",
                 12.99, 12.99, True, 12.99, 30, 30, night=True),
        scenario("S09", "normal_recurring", "Coffee usual latte", C,
                 "Bean & Brew $6.25 latte, usual spend around $6, last visit 2 days ago.",
                 6.25, 6.10, False, 0, 2, 0),
        scenario("S10", "normal_recurring", "Coffee slightly larger order", C,
                 "Two drinks, $11.40, usual around $6.50, last visit yesterday.",
                 11.40, 6.50, False, 0, 1, 0, velocity=1),
        scenario("S11", "normal_recurring", "Grocery run near usual", C,
                 "Neighborhood market $42.18, usual $38, last shop 5 days ago.",
                 42.18, 38.00, False, 0, 5, 0),
        scenario("S12", "normal_recurring", "Transit top-up", C,
                 "Usual $20 transit reload, 4 days after the last one.",
                 20.00, 20.00, False, 0, 4, 0),

        # --- canceled gym / post-cancellation ---
        scenario("S13", "canceled_gym", "IronWorks $249 reactivation after 14 months", N,
                 "Demo story: gym you quit, last charge 425 days ago, sudden $249 fee vs usual $39.",
                 249.00, 39.00, True, 39.00, 425, 30),
        scenario("S14", "canceled_gym", "Gym $39 monthly after 14 months dormant", N,
                 "Canceled gym starts billing the old $39 membership again after 425 days.",
                 39.00, 39.00, True, 39.00, 425, 30),
        scenario("S15", "canceled_gym", "Gym $199 annual conversion after cancel", N,
                 "Old gym charges a $199 'annual plan' 400 days after the last $39 bill.",
                 199.00, 39.00, True, 39.00, 400, 30),
        scenario("S16", "canceled_gym", "Streaming $15.49 after 11 months silent", N,
                 "Forgotten streaming card billed the old plan after 330 dormant days.",
                 15.49, 15.49, True, 15.49, 330, 30),
        scenario("S17", "canceled_gym", "Gym late fee $75 after 8 months", N,
                 "Canceled membership, 240 days quiet, then a $75 late fee.",
                 75.00, 39.00, True, 39.00, 240, 30),
        scenario("S18", "canceled_gym", "Cloud storage $99 after 2 years", N,
                 "Old backup plan silent for 730 days, then a $99 charge.",
                 99.00, 9.99, True, 9.99, 730, 30),

        # --- unusual amount spikes ---
        scenario("S19", "amount_spike", "StreamCo+ $89.99 off-cycle upgrade", N,
                 "Demo story: $89.99 'annual upgrade' 8 days after a $15.49 renewal.",
                 89.99, 15.49, True, 15.49, 8, 30),
        scenario("S20", "amount_spike", "Coffee $86 catering spike", N,
                 "Usual latte ~$6, then an $86 charge two days later.",
                 86.00, 6.25, False, 0, 2, 0),
        scenario("S21", "amount_spike", "Grocery $410 vs usual $38", N,
                 "Everyday merchant, 10× usual amount, 3 days after last shop.",
                 410.00, 38.00, False, 0, 3, 0),
        scenario("S22", "amount_spike", "Rideshare $240 vs usual $18", N,
                 "Usual $18 ride, then $240 the same week.",
                 240.00, 18.00, False, 0, 4, 0),
        scenario("S23", "amount_spike", "App store $199 vs usual $4.99", N,
                 "Usual in-app $4.99, then a $199 charge.",
                 199.00, 4.99, False, 0, 6, 0),
        scenario("S24", "amount_spike", "Subscription 8× plan price mid-cycle", N,
                 "News plan $9.99, then $79.92 twelve days after the last renewal.",
                 79.92, 9.99, True, 9.99, 12, 30),
        scenario("S25", "amount_spike", "Pharmacy $320 vs usual $22", N,
                 "Usual $22 copay, then $320 at the same pharmacy.",
                 320.00, 22.00, False, 0, 9, 0),

        # --- new merchant / category ---
        scenario("S26", "new_merchant", "First coffee $5.75", C,
                 "First charge ever at a new coffee shop, ordinary latte amount, daytime.",
                 5.75, 25.00, False, 0, 1000, 0, first=True),
        scenario("S27", "new_merchant", "First grocery $54", C,
                 "First shop at a new market, typical basket, daytime.",
                 54.00, 25.00, False, 0, 1000, 0, first=True),
        scenario("S28", "new_merchant", "First streaming signup $15.49", C,
                 "Cardholder starts a new $15.49 streaming plan. First charge, daytime.",
                 15.49, 25.00, True, 15.49, 1000, 30, first=True),
        scenario("S29", "new_merchant", "First charge $1.00 card test", N,
                 "Brand-new merchant token, $1.00 probe, daytime.",
                 1.00, 25.00, False, 0, 1000, 0, first=True),
        scenario("S30", "new_merchant", "First charge $0.50 night probe", N,
                 "New merchant, $0.50 at 2am — classic card-testing pattern.",
                 0.50, 25.00, False, 0, 1000, 0, first=True, night=True),
        scenario("S31", "new_merchant", "First luxury $1,850 at night", N,
                 "First charge at an unknown merchant, $1,850, after midnight.",
                 1850.00, 25.00, False, 0, 1000, 0, first=True, night=True),
        scenario("S32", "new_merchant", "First electronics $980 daytime", N,
                 "First charge at a new electronics shop for $980.",
                 980.00, 25.00, False, 0, 1000, 0, first=True),
        scenario("S33", "new_merchant", "Maison Vale $2,450 first purchase (confirmed)", C,
                 "Demo smart-checkout: cardholder confirmed a $2,450 dress. Unusual amount, but labeled legitimate.",
                 2450.00, 25.00, False, 0, 1000, 0, first=True),

        # --- card testing / bursts ---
        scenario("S34", "card_testing", "Bean & Brew $1.00 test charge", N,
                 "Demo preset: $1.00 at the coffee shop.",
                 1.00, 6.25, False, 0, 1, 0),
        scenario("S35", "card_testing", "Burst of $1.25 after two charges today", N,
                 "Two charges already in 24h, then another $1.25.",
                 1.25, 6.25, False, 0, 0.1, 0, velocity=2),
        scenario("S36", "card_testing", "Night burst $1.80 with velocity 4", N,
                 "Four charges in 24h, $1.80 at 3am.",
                 1.80, 14.00, False, 0, 0.05, 0, night=True, velocity=4),
        scenario("S37", "card_testing", "Six $0.99 probes in a day", N,
                 "Velocity 6, micro amount, not first charge.",
                 0.99, 18.00, False, 0, 0.2, 0, velocity=6),
        scenario("S38", "card_testing", "Daytime $1.50 single probe", N,
                 "Single $1.50 charge, no burst, last purchase 3 days ago.",
                 1.50, 14.00, False, 0, 3, 0),

        # --- borderline / edge ---
        scenario("S39", "borderline", "Renewal 4 days late, same amount", C,
                 "Just outside the 3-day cycle window (34 days), amount still $15.49.",
                 15.49, 15.49, True, 15.49, 34, 30),
        scenario("S40", "borderline", "Plan price up 8% on cycle", C,
                 "On-cycle renewal, amount $16.73 vs plan $15.49 (within 10%).",
                 16.73, 15.49, True, 15.49, 30, 30),
        scenario("S41", "borderline", "Plan price up 20% on cycle", N,
                 "On-cycle timing but $18.59 vs $15.49 (outside the 10% fit band).",
                 18.59, 15.49, True, 15.49, 30, 30),
        scenario("S42", "borderline", "Coffee $18 vs usual $6.25", C,
                 "Cardholder bought a bag of beans: about 3× usual, daytime, no burst.",
                 18.00, 6.25, False, 0, 3, 0),
        scenario("S43", "borderline", "Coffee $28 vs usual $6.25 at night", N,
                 "4.5× usual latte spend, after midnight.",
                 28.00, 6.25, False, 0, 1, 0, night=True),
        scenario("S44", "borderline", "Dormant 181 days, same $12.99 plan", N,
                 "Just past the 180-day dormant line, old plan amount returns.",
                 12.99, 12.99, True, 12.99, 181, 30),
        scenario("S45", "borderline", "179 days since last, same plan amount", C,
                 "Just inside the dormant cutoff, same $12.99, but 179 days is far off a 30-day cycle.",
                 12.99, 12.99, True, 12.99, 179, 30),
        scenario("S46", "borderline", "Returning merchant after 90 days, usual amount", C,
                 "Seasonal shop, $45, usual $42, 90 days later, daytime.",
                 45.00, 42.00, False, 0, 90, 0),
        scenario("S47", "borderline", "First purchase $180 daytime", C,
                 "First charge at a new clothing shop, $180, daytime — high but plausible.",
                 180.00, 25.00, False, 0, 1000, 0, first=True),
        scenario("S48", "borderline", "Micro $1.99 with no burst", N,
                 "Just under the $2 micro-amount line, single charge, usual $15.",
                 1.99, 15.00, False, 0, 2, 0),
        scenario("S49", "borderline", "Amount $2.00 exactly, usual $15", C,
                 "Just at the micro-amount boundary ($2 is not micro), ordinary merchant.",
                 2.00, 15.00, False, 0, 2, 0),
        scenario("S50", "borderline", "Takeover $640 at 1am vs usual $16", N,
                 "Everyday merchant, 40× usual, late night, two other charges in 24h.",
                 640.00, 16.00, False, 0, 0.4, 0, night=True, velocity=2),
    ]


def confusion(y_true: list[int], y_pred: list[int]) -> dict:
    tn = fp = fn = tp = 0
    for t, p in zip(y_true, y_pred):
        if t == 0 and p == 0:
            tn += 1
        elif t == 0 and p == 1:
            fp += 1
        elif t == 1 and p == 0:
            fn += 1
        else:
            tp += 1
    return {"tn": tn, "fp": fp, "fn": fn, "tp": tp}


def metrics_from_cm(cm: dict) -> dict:
    tp, fp, fn, tn = cm["tp"], cm["fp"], cm["fn"], cm["tn"]
    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    far = fp / (fp + tn) if (fp + tn) else 0.0  # false-alarm rate on cardholder charges
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    acc = (tp + tn) / (tp + tn + fp + fn) if (tp + tn + fp + fn) else 0.0
    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "false_alarm_rate": round(far, 4),
        "f1": round(f1, 4),
        "accuracy": round(acc, 4),
        "confusion_matrix": cm,
        "support": {"cardholder": tn + fp, "not_cardholder": tp + fn, "total": tp + tn + fp + fn},
    }


def evaluate() -> dict:
    artifact = load_model()
    rows = []
    y_true: list[int] = []
    y_rules: list[int] = []
    y_model: list[int] = []
    misses_model = []
    misses_rules = []

    for sc in all_scenarios():
        feats = features_from_signals(sc["signals"])
        p_not = predict_p_not_you(artifact, feats)
        looks = min(0.99, max(0.01, 1.0 - p_not))
        model_flag = p_not >= THRESHOLD
        rules_flag, rule_reasons = rules_baseline(sc["signals"], feats)
        truth = 1 if sc["label"] == "not_cardholder" else 0
        y_true.append(truth)
        y_rules.append(1 if rules_flag else 0)
        y_model.append(1 if model_flag else 0)

        row = {
            **sc,
            "features": {k: round(v, 6) if isinstance(v, float) else v for k, v in feats.items()},
            "rules": {"flagged": rules_flag, "reasons": rule_reasons, "predicted": "not_cardholder" if rules_flag else "cardholder"},
            "model": {
                "pNotYou": round(p_not, 6),
                "looksLikeYou": round(looks, 6),
                "flagged": model_flag,
                "predicted": "not_cardholder" if model_flag else "cardholder",
            },
        }
        rows.append(row)
        if (1 if model_flag else 0) != truth:
            misses_model.append({
                "id": sc["id"], "title": sc["title"], "label": sc["label"],
                "predicted": row["model"]["predicted"],
                "looksLikeYou": row["model"]["looksLikeYou"],
                "kind": "false_alarm" if truth == 0 else "miss",
                "story": sc["story"],
            })
        if (1 if rules_flag else 0) != truth:
            misses_rules.append({
                "id": sc["id"], "title": sc["title"], "label": sc["label"],
                "predicted": row["rules"]["predicted"],
                "kind": "false_alarm" if truth == 0 else "miss",
                "reasons": rule_reasons,
                "story": sc["story"],
            })

    n = len(rows)
    if not (40 <= n <= 60):
        raise SystemExit(f"expected 40-60 scenarios, got {n}")

    report = {
        "note": (
            "Hand-labeled saved-card charge scenarios scored by scripts/eval_recognizer.py. "
            "Positive class = not the cardholder. Model threshold: P(not you) >= 0.5, "
            "matching the app alert rule looks-like-you < 50%. "
            "These are scenario-eval numbers, not the synthetic held-out metrics in model/metrics.json, "
            "and not real-world production performance."
        ),
        "n_scenarios": n,
        "threshold": THRESHOLD,
        "positive_class": "not_cardholder",
        "model_artifact": "model/keyring_model.json",
        "feature_source": "src/model.ts buildFeatures (must match scripts/train_model.py row())",
        "rules_baseline": {
            "description": (
                "Flag if any of: dormant and amount > 1.5× usual; micro amount with 24h velocity ≥ 2; "
                "subscription off-cycle and amount > 1.5× plan; amount ≥ 4× usual and not a recurring fit; "
                "night and amount > 2× usual and not a recurring fit; first charge ≥ $200; "
                "first charge that is also a micro amount."
            ),
            **metrics_from_cm(confusion(y_true, y_rules)),
            "misses": misses_rules,
        },
        "logistic_regression": {
            "description": "Standardized logistic regression from model/keyring_model.json (trained on synthetic data).",
            **metrics_from_cm(confusion(y_true, y_model)),
            "misses": misses_model,
        },
        "scenarios": rows,
    }
    return report


def canonical(report: dict) -> dict:
    """Drop nothing numeric; used for --check equality."""
    return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Recompute and fail if model/eval_scenarios.json differs")
    args = parser.parse_args()
    report = evaluate()

    rules = report["rules_baseline"]
    model = report["logistic_regression"]
    print(f"scenarios: {report['n_scenarios']}")
    print("rules-only baseline:")
    print(f"  precision={rules['precision']} recall={rules['recall']} false_alarm_rate={rules['false_alarm_rate']} f1={rules['f1']}")
    print(f"  confusion={rules['confusion_matrix']} misses={len(rules['misses'])}")
    print("logistic regression:")
    print(f"  precision={model['precision']} recall={model['recall']} false_alarm_rate={model['false_alarm_rate']} f1={model['f1']}")
    print(f"  confusion={model['confusion_matrix']} misses={len(model['misses'])}")
    if model["misses"]:
        print("model misses / false alarms:")
        for m in model["misses"]:
            print(f"  {m['id']} {m['kind']}: {m['title']} (label={m['label']}, predicted={m['predicted']}, looksLikeYou={m['looksLikeYou']})")
    if rules["misses"]:
        print("rules misses / false alarms:")
        for m in rules["misses"]:
            print(f"  {m['id']} {m['kind']}: {m['title']} (label={m['label']}, predicted={m['predicted']})")

    if args.check:
        if not os.path.exists(OUT_PATH):
            print(f"missing {OUT_PATH}", file=sys.stderr)
            return 1
        with open(OUT_PATH, encoding="utf8") as f:
            committed = json.load(f)
        # Compare the measured parts; ignore nothing that affects the numbers.
        keys = ["n_scenarios", "threshold", "positive_class", "rules_baseline", "logistic_regression"]
        drift = []
        for k in keys:
            if committed.get(k) != report.get(k):
                drift.append(k)
        # Scenario scores must match too.
        if committed.get("scenarios") != report.get("scenarios"):
            drift.append("scenarios")
        if drift:
            print("eval_scenarios.json drifted from a fresh run:", ", ".join(drift), file=sys.stderr)
            return 1
        print("eval_scenarios.json matches this run.")
        return 0

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf8") as f:
        json.dump(report, f, indent=2)
        f.write("\n")
    print(f"wrote {OUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
