# Keyring

**Every card you've saved, in one key you hold.** A PayPal AI Hackathon 2026 prototype (PayPal sandbox only).

When you pay by card at a Braintree or PayPal merchant, that merchant keeps its own saved copy of your card. You cannot see those copies in one place, and you cannot take one back. Keyring is the consumer-held key for that gap: one view of every saved card, lock or revoke with your confirmation, an explanation when a charge does not look like you, and **Smart Checkout** that shows which way to pay actually pays you more.

On the $2,450 demo dress, Smart Checkout computes the benefits in code and shows them side by side:

| Option | Computed benefit on $2,450.00 |
|---|---|
| Northstar Voyager Visa | **10,000 airline miles** (9,800 + 200 promo), est. **$150.00** |
| Cedar Ledger Mastercard | **$500.00 cash back** — **Best Value** on dollar benefit |
| Harbor Checking (ACH, simulated) | **$0.00 fee**, saves **$71.35** vs the card-network fee |

![Smart Checkout benefits on the first screen](screenshots/00-smart-checkout-benefits.png)

## Judge Path (~3 minutes)

1. Open the [live demo](https://keyring-paypal.onrender.com) (first load on Render's free plan can take ~50 seconds) or run locally (below).
2. On the first screen, read the Smart Checkout benefits. No key is required to see the math.
3. Click **Guided demo**. It creates a key if needed, then walks: Smart Checkout cash-back purchase → gym $249 alert and explanation → Lock → Revoke.
4. If PayPal sandbox credentials are present, revoke is a real vault `DELETE`, and the next charge with the deleted token is refused by PayPal (`403`). If the server is offline or credentials are missing, cards and charges are labeled **simulated**, and the guided demo says there is no PayPal 403 debug id to show.
5. Optional: click any charge for the recognizer, ask "Should I lock this card?", or **Reset demo**. Reset clears **your** session only.

Each browser gets a private demo session (`keyring_sid` cookie, 24-hour idle TTL). One judge clicking Reset does not wipe another visitor.

**Devpost:** [paypal-ai-hackathon-submission](https://devpost.com/software/paypal-ai-hackathon-submission)  
**Live demo:** [keyring-paypal.onrender.com](https://keyring-paypal.onrender.com)  
**Demo video:** YouTube URL placeholder — paste the public video link here once it is recorded.

## Try it live

**Live demo: [keyring-paypal.onrender.com](https://keyring-paypal.onrender.com)**. There's nothing to install. It runs against the real PayPal sandbox, with Gemini switched on.

- It's hosted on Render's free plan, so if the site has been idle, the first page load can take about **50 seconds** while it wakes up.
- Each visitor gets a **private demo session**. The demo is wiped whenever the site restarts or redeploys. Click **Reset demo** in the header to start your own session fresh.
- If Gemini's free daily quota runs out, explanations switch to the labeled template fallback. The ML score, the alerts, and every PayPal call still work.

## Architecture

```mermaid
flowchart LR
  Judge[Judge browser] -->|private session cookie| UI[Keyring UI]
  UI --> API[Express API]
  API --> Vault[PayPal Vault v3]
  API --> Orders[PayPal Orders v2]
  API --> Model[scikit-learn logistic regression]
  API --> Gemini[Gemini + labeled template fallback]
  API --> Checkout[Smart Checkout benefit math]
  Model --> Alerts[Proactive alerts]
  Gemini --> Alerts
  Checkout --> Orders
```

PayPal Vault v3 saves and deletes merchant tokens. Orders v2 charges a vaulted card. The logistic-regression recognizer scores "looks like you". Gemini (or the labeled template) explains; it never changes the score and never executes lock or revoke. Smart Checkout computes miles, cash back, and transfer-fee savings from the example reward rules.

## The problem

When you pay by card at a merchant that runs on Braintree or PayPal's card processing (unbranded checkout), that merchant keeps its own saved copy of your card in **its own vault**. Vaults are per-merchant by design. The result for the customer:

- You can't see where your card is saved. A streaming service, a coffee app, a gym you quit two years ago: each one holds a token that can still charge you.
- You can't take a card back. Removing it means finding each merchant's settings page, if one exists, or calling your bank to reissue the card, which breaks *every* merchant at once.
- When a charge shows up that you don't recognize, nothing explains it. You get a soft descriptor and a dispute form.
- At a high-value checkout, nobody shows which saved card or transfer actually pays you more.

PayPal-branded checkout gives customers a wallet with visibility and protection. Plain card payments through Braintree don't carry that consumer trust. Keyring is a sketch of how PayPal could extend it to every card saved at its merchants, without merging or deleting anything on the customer's behalf.

## What Keyring does

1. **A key the customer holds.** A random 256-bit secret, shown once and stored in the customer's browser; the server keeps only its SHA-256. At checkout the customer opts in and the merchant links the saved card to the key's public *handle*, **not** to an email address or phone number.
2. **One view of every saved card** across merchants: merchant, brand/last 4, when it was saved, last charge, and whether an active subscription depends on it. "Check with PayPal vault" re-reads each merchant's vault from PayPal to prove the cards are really there.
3. **Lock** (reversible): blocks new charges on that card in this demo.
4. **Revoke** (permanent): deletes the saved card from that merchant's PayPal vault. Consent is required for every action: revoke is a two-step intent → confirm, it warns when an active subscription depends on the card (and says plainly that revoking does *not* cancel the subscription), and it needs an explicit acknowledgement in that case. Every lock, unlock, and revoke is recorded as a consent record. Keyring never revokes, merges, or deletes anything on its own.
5. **Proactive alerts.** A new charge that doesn't look like you raises an alert on its own: a banner, a bell with an unread count, and an optional desktop notification, with Gemini's explanation and one-tap Lock / Revoke / This was me buttons. Nothing runs until you confirm. See [Alerts](#alerts).
6. **AI charge recognizer.** For "I don't recognize this charge", it explains the charge in plain language and scores **"looks like you"** from 1–99%, with the model's top reasons. **Google Gemini** then explains the charge in 2–3 plain-English sentences, recommends one action (keep / lock / revoke / dispute), and answers follow-up questions. See [AI: ML scores, Gemini explains](#ai-ml-scores-gemini-explains).
7. **Smart checkout.** Visible on the first screen, without creating a key. A $2,450.00 designer dress at Maison Vale Boutique lets you compare a travel-rewards card, a cash-back card, and a $0-fee bank transfer, each with a benefit calculated from example reward rules. Confirming a purchase still needs the key. See [Smart checkout](#smart-checkout).

## Claims to proof

Every number below was measured in this repository. Synthetic training metrics and the hand-labeled scenario eval are different datasets; neither is real-world production performance.

| Claim | Proof | Measured result |
|---|---|---|
| Smart Checkout computes 10,000 miles, $500.00 cash back, $0 ACH fee, $71.35 savings, and picks cash back as Best Value | `tests/smart-checkout.test.ts`; `GET /api/smart-checkout` | 6/6 unit tests passed; quote `bestOptionId` is `cashback` |
| Feature building matches the trained model (on-cycle fit, dormancy, micro amount, first charge) | `tests/model.test.ts` | 6/6 unit tests passed |
| Gemini answers that invent a dollar amount are rejected; template fallback stays labeled and never executes an action | `tests/ai.test.ts` | 8/8 unit tests passed |
| One visitor's Reset or card changes do not wipe another visitor; idle sessions expire | `tests/store.test.ts` | 5/5 unit tests passed |
| Typecheck of the TypeScript server | `npm run typecheck` | passed |
| Hand-labeled scenario eval of the trained recognizer vs a rules-only baseline (50 charges) | `python3 scripts/eval_recognizer.py`; `model/eval_scenarios.json` | Model: precision **0.90**, recall **0.6667**, false-alarm rate **0.087**, F1 **0.766**, confusion `{tn: 21, fp: 2, fn: 9, tp: 18}`. Rules: precision **0.8696**, recall **0.7407**, false-alarm rate **0.1304**, F1 **0.80**, confusion `{tn: 20, fp: 3, fn: 7, tp: 20}`. Misses are listed in the JSON. |
| Held-out training metrics on 20,000 synthetic charges | `model/metrics.json` from `scripts/train_model.py` | ROC AUC **0.9969**, precision **0.7942**, recall **0.965** on synthetic data only |
| End-to-end sandbox path: vault save, Orders v2 charge, lock, revoke, PayPal 403 on deleted token | `npm run smoke` against a server with PayPal sandbox credentials | Requires `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET`. Not re-run in this upgrade environment (no sandbox secrets present). |
| CI runs typecheck, unit tests, and the eval check | `.github/workflows/ci.yml` | `npm run typecheck`, `npm test` (25/25), `python3 scripts/eval_recognizer.py --check` |

The scenario eval is honest about misses. On this 50-charge set the model missed several "same amount, long dormant" returns (S14, S16, S44), single micro probes without a burst (S29, S34, S38, S48), a 20% on-cycle price jump (S41), and it false-alarmed the confirmed $2,450 first purchase (S33) and a $180 first clothing purchase (S47). The live demo still does not alert on the confirmed dress, because the cardholder marked it legitimate.

## How it uses PayPal APIs (all real sandbox calls)

| Step | API |
|---|---|
| Server auth | `POST /v1/oauth2/token` (client credentials) |
| Merchant saves a card without a purchase | `POST /v3/vault/setup-tokens` (card + `customer.id` per merchant) → `POST /v3/vault/payment-tokens` (`type: SETUP_TOKEN`) |
| Keyring proves the card exists | `GET /v3/vault/payment-tokens?customer_id=…`, then `GET /v3/vault/payment-tokens/{id}` if the list hasn't indexed yet (sandbox lags about 15–30 s) |
| Merchant charges the saved card | `POST /v2/checkout/orders` with `payment_source.card.vault_id` and `stored_credential` (merchant-initiated, recurring or unscheduled). Completes immediately. |
| Customer revokes | `DELETE /v3/vault/payment-tokens/{id}` (204), then `GET` again to confirm (404) |
| Proof the revoke is real | After a revoke, a charge attempt is sent to PayPal with the deleted `vault_id`. PayPal rejects it (`403 NOT_AUTHORIZED / PERMISSION_DENIED`). |

Each demo merchant gets its own vault `customer.id` (for example `kr-stream-…`, `kr-beanbr-…`), mirroring real per-merchant vaults. Every call appears in the UI's **PayPal API log** with PayPal's debug id. Credentials stay in `.env` on the server; they are never logged or sent to the browser.

## What's real vs. simulated

| Real (PayPal sandbox) | Simulated / synthetic (labeled in the UI) |
|---|---|
| Card save via the v3 vault (setup token → payment token) | Three merchants share **one** sandbox REST app (each has its own vault customer id). In production they would be separate merchants, and Keyring would need a PayPal-side cross-merchant index keyed by the handle. |
| Charges on saved cards via Orders v2 `vault_id` (COMPLETED, with capture ids) | Charge **history before today** is synthetic (generated per card, labeled "synthetic history") so the recognizer has a baseline. The "saved on" date is a backdated story date; the real token `create_time` is shown next to it. |
| Vault list/get verification | **Lock** is enforced by Keyring before calling PayPal. A real lock needs PayPal-side enforcement at authorization. |
| Revoke = real token delete, verified by 404 and by PayPal refusing to charge it | The key is a bearer secret in the browser. Production would use a passkey (WebAuthn) signature per action. |
| Gemini explanations and answers are live calls to the Gemini API | The recognizer's model is trained on **synthetic** data. If Gemini is unavailable, the labeled deterministic template is shown instead. |
| Smart-checkout card payments (travel and cash-back options) are vaulted and charged through the same sandbox Orders v2 `vault_id` path | The Harbor Checking **bank transfer (ACH)** is a labeled simulation — PayPal sandbox has no ACH vault path in this demo. Reward terms are fictional example rates, clearly labeled "not real card terms." |
| Per-visitor sessions isolate demo state | `scripts/smoke.mjs` sends no browser cookie, so it still uses the default session and the existing API routes. |

If a vault call ever fails with an auth or permission error (for example, vaulting not enabled on the app), Keyring saves that card as a clearly labeled **simulated** card and records the exact failing call and error on the card (`simulatedReason`).

## The charge recognizer

`scripts/train_model.py` (adapted from the Locus project) trains a standardized logistic regression on 20,000 **synthetic** saved-card charges (seeded, reproducible), labeled "cardholder" vs. "not the cardholder". The held-out metrics in `model/metrics.json` are on synthetic data only and are **not** real-world performance. The Node app reads `model/keyring_model.json` at runtime; Python is only needed to retrain.

`scripts/eval_recognizer.py` scores 50 hand-labeled saved-card scenarios (normal renewals, canceled-gym charges, amount spikes, new-merchant anomalies, card tests, borderline cases) with a transparent rules baseline and the trained model. Results are in `model/eval_scenarios.json`.

Demo outcomes: StreamCo+ $15.49 on cycle → *looks like you*; Bean & Brew $6.25 latte → *looks like you*; StreamCo+ $89.99 off-cycle "upgrade" → *doesn't look like you*; IronWorks Gym $249 after 14 months dormant → *doesn't look like you*.

## AI: ML scores, Gemini explains

Keyring splits the AI into two parts that each do one job:

| | Logistic-regression recognizer (`src/recognizer.ts`) | Google Gemini (`src/ai.ts`, `src/gemini.ts`) |
|---|---|---|
| Job | Scores the charge: "looks like you" 1–99%, verdict, top reasons, and a list of verifiable facts | Turns those facts into 2–3 plain-English sentences for the cardholder, recommends **one** action, and answers follow-up questions |
| Input | Charge + this card's history at this merchant | Only the recognizer's output, the card list, and recent charges, as JSON |
| Can it change the score? | It *is* the score | **No.** It quotes the model's percentage; the UI's meter and verdict always come from the ML model |
| Can it act? | No | **No.** It may *propose* lock / unlock / revoke; the UI shows that as a button, and the cardholder still has to click it and confirm. The API returns `executed: false` |

**Grounding.** The system prompt tells Gemini to use only the JSON facts. The server also validates each answer: the action must be allowed for that card's status, a proposed card id must exist, and **every dollar amount in the text must appear in the facts sent**. An answer that fails validation is discarded, and the next model is tried.

**Resilience.** Primary model `gemini-3.6-flash`, fallback `gemini-3.5-flash-lite`. Each call has an 8 s timeout and is retried once on 429/500/503; then the fallback model is tried; then the deterministic template is used. Without `GEMINI_API_KEY` the app runs entirely on the template.

## Alerts

When a merchant charges a saved card and the charge **goes through**, the recognizer scores it on the spot. If it scores below the alert threshold (default **50% "looks like you"**), Keyring creates an alert by itself.

- Charges that look like you raise no alert.
- The IronWorks Gym $249 reactivation fee and the StreamCo+ $89.99 off-cycle "upgrade" raise alerts.
- Blocked charges raise no alert, because the money never moved.
- User-confirmed Smart Checkout purchases raise no alert.
- **An alert never acts on its own.**
- **Reset demo** clears alerts in the current visitor session.

## Smart checkout

Smart Checkout is the first panel on the page. You can read the three benefits and the transfer-fee table before creating a key. Click **Shop: designer dress ($2,450)** to open the same options in the checkout modal. Confirming a purchase needs the key.

| Option | Example product (fictional) | How the benefit is computed on $2,450.00 |
|---|---|---|
| Travel rewards card | Northstar Voyager Visa | 4× airline miles × $2,450.00 = 9,800 miles + 200 Atelier travel promo bonus = **10,000 miles**, estimated value **$150.00** at $0.015/mile |
| Cash-back card | Cedar Ledger Mastercard | 5% × $2,450.00 = $122.50 + $377.50 limited-time Atelier cash-back promo = **$500.00 cash back** (**Best Value**) |
| Cheapest transfer | Harbor Checking (ACH) | **$0.00 fee**. Saves **$71.35** vs paying by card (2.9% + $0.30 = $71.35) |

The cheapest-transfer comparison lists card-to-card (3% = $73.50), card-to-merchant (2.9% + $0.30 = $71.35), bank-to-card (1.5% = $36.75), and bank-to-merchant ACH ($0.00).

![Smart Checkout modal with Best Value on cash back](screenshots/12-smart-checkout-modal.png)

Screenshots `00` and `12` were captured from a local server in the white/navy theme. The earlier `01`–`11` shots remain the previous sandbox/Gemini captures; this upgrade environment had no PayPal or Gemini secrets, so those files were left unchanged rather than replaced with simulated/template runs.

- Vaulted card options use PayPal sandbox Orders v2 when credentials are present.
- Harbor Checking is a **labeled simulation**.
- The charge is marked **user-confirmed legitimate**, so Keyring does not raise a suspicious-charge alert.

## Run it locally

The [live demo](#try-it-live) is the quickest way to try Keyring. To run your own copy with your own PayPal sandbox app, you need Node 20+.

```bash
cp .env.example .env        # add your PayPal SANDBOX client id + secret, and optionally GEMINI_API_KEY
npm install
npm start                   # builds, then serves http://localhost:3001
npm test                    # unit tests (no PayPal secrets)
npm run typecheck
python3 scripts/eval_recognizer.py --check
npm run smoke               # end-to-end test against the running server (needs PayPal sandbox credentials; uses the default session)
npm run screenshots         # optional: headless Chromium screenshots into screenshots/
python3 -m pip install -r requirements.txt && npm run train   # optional: retrain the model
```

Without PayPal credentials the app still runs: vault saves and card charges are labeled simulated, and Guided demo says so.

## Project layout

```
src/server.ts      Express API: session cookie, key, merchant save/charge, smart checkout, lock/revoke, recognizer, alerts + SSE
src/paypal.ts      Sandbox REST client (OAuth, v3 vault, Orders v2), every call logged without secrets
src/recognizer.ts  Feature building, scoring, deterministic facts + template explanation
src/ai.ts          Gemini prompts, response schemas, grounding checks, template fallback
src/gemini.ts      Gemini REST client: timeout, retry on 429/503, model fallback
src/model.ts       Loads model/keyring_model.json; must match scripts/train_model.py
src/merchants.ts   Demo merchants and PayPal sandbox test cards
src/smart-checkout.ts  Purchase, fictional reward rules, and computed benefits / transfer fees
src/store.ts       Per-visitor JSON sessions in data/sessions (git-ignored) and the synthetic history generator
public/            Static UI, including Smart Checkout preview and Guided demo
tests/             node:test unit tests
scripts/           train_model.py, eval_recognizer.py, smoke.mjs, screenshots.mjs
model/             Trained weights, synthetic metrics, labeled scenario eval
```

## Branding

Keyring is its own product. The name, key wordmark, and layout are Keyring's — not a PayPal login or official PayPal product. The UI is a white canvas with dark navy lettering and official PayPal blues (`#003087`, `#0070E0`) for the color feel only. PayPal marks appear only as official, unmodified assets on a white background, with the required trademark notice.

**Colors** (UI accents only; from PayPal's [Brand Identity Quick Guide, 2022](https://filecache.mediaroom.com/mr5mr_paypal/184713/download/PP_Brand%20Guidelines_Newsroom_2022.pdf) on the [PayPal Newsroom media resources](https://newsroom.paypal-corp.com/media-resources) site):

| Token | Hex | Role in Keyring |
|---|---|---|
| White | `#FFFFFF` | Page and panel background |
| Left Blue | `#003087` | Headings, wordmark, secondary buttons, selected-option borders, primary-button hover |
| Middle Blue | `#001C64` | Secondary-button hover |
| Right Blue | `#0070E0` | Primary actions (solid filled buttons) and accent |
| Slate | `#001435` | Body lettering |
| Muted navy | `#3A4F6A` | Supporting text (WCAG AA on white) |
| Serenity Blue | `#E5F0FA` | Selected payment-option fill, recommendation panel |
| Off-white | `#FAF8F5` | Reserved (PayPal off-white, used in marks lockups) |
| Gold | `#FFD140` | Reserved (not used as a chrome color) |

**Marks** (exact copies in `public/marks/`; source URLs in `public/marks/SOURCES.txt`):

| File | Official URL | Where it appears |
|---|---|---|
| PayPal acceptance mark, 74×46 | https://www.paypalobjects.com/webstatic/mktg/logo/pp_cc_mark_74x46.jpg | Header "Powered by" lockup; demo-checkout section; saved-cards / vault heading |
| PayPal acceptance mark, 37×23 | https://www.paypalobjects.com/webstatic/mktg/logo/pp_cc_mark_37x23.jpg | Each demo merchant checkout card (Interface Guide available size) |
| Horizontal PayPal logo, 100×26 | https://www.paypalobjects.com/webstatic/en_US/i/buttons/PP_logo_h_100x26.png | Footer "Powered by" attribution, next to the trademark statement |

**Guideline lines that permit this:**

- [PayPal Developer Agreement](https://www.paypal.com/us/legalhub/paypal/xdeveloper-full?locale.x=en_US) §8.3.3: if you are not using a PayPal Button, you must add "Powered by PayPal" to the first page of your payment flow. §9.3 licenses PayPal Marks solely in connection with advertising and marketing your PayPal-enabled services, and only in accordance with PayPal's Branding Requirements; any other use needs prior approval.
- [Development policies and guidelines](https://developer.paypal.com/reference/guidelines/policiesAndGuidelines/): follow the Branding Guidelines in Chapter 2 of the [PayPal Interface Guide](https://www.paypalobjects.com/webstatic/en_US/developer/docs/pdf/PayPalX_Interface_Guide_Edition1_1.pdf) and use only authorized PayPal buttons / marks.
- Interface Guide ch. 2: do not use "PayPal" in the product name or as the product logo (Keyring is the product name). The **acceptance mark** is for checkout and payment-confirmation pages, and to indicate you accept / use PayPal (integration and promotion). The **PayPal logo** is for "About PayPal" pages on a white background and promotional materials — used here only in the footer legal attribution. All processed marks on a **white background**. Clear space around each mark equals the height of the letter "P" in the PayPal logo. Do not modify the marks.
- Interface Guide §2.8 official trademark statement includes "PayPal and the PayPal logo are trademarks of PayPal, Inc." The footer also states that Keyring is an independent hackathon project, not affiliated with or endorsed by PayPal.
- [PayPal AI Hackathon Official Rules](https://paypalaihackathon.devpost.com/rules) §11: any use of Sponsor intellectual property in a submission shall be solely to the extent provided for in those rules; the marks above are used under the Developer Agreement and Branding Requirements, not as a claim that PayPal built or endorses Keyring.

## License

MIT, © 2026 Kevin Pinard. No code is copied from paypal-examples; the PayPal API usage follows PayPal's public REST documentation.
