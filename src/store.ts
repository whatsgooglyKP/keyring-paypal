import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { DATA_DIR } from "./paths.js";
import type { ApiCall } from "./paypal.js";
import type { Recognition } from "./recognizer.js";
import type { Explanation } from "./ai.js";

export interface Card {
  id: string; merchantId: string; vaultCustomerId: string; paymentTokenId?: string;
  brand: string; last4: string; expiry: string;
  source: "paypal_vault" | "simulated"; simulatedReason?: string;
  tokenCreatedAt: string;      // real PayPal create_time (or local time if simulated)
  storySavedAt: string;        // backdated "saved" date for the demo story (synthetic)
  locked: boolean; lockedAt?: string; revokedAt?: string;
  vaultCheck?: { at: string; listed: boolean; via: "list" | "get" | "none"; note: string };
  paymentOptionId?: string;  // smart-checkout option (travel / cashback / ach) when this card is a boutique payment method
  productName?: string;      // fictional card product name (sandbox demo terms)
}
export interface Charge {
  id: string; cardId: string; merchantId: string; amount: number; description: string; at: string;
  source: "synthetic_history" | "paypal_sandbox" | "simulated";
  status: "completed" | "blocked" | "failed";
  recurring: boolean; blockedReason?: string; orderId?: string; captureId?: string; error?: string;
  paypalRejection?: ApiCall;    // proof: PayPal itself refusing a deleted token
  recognition?: Recognition;
  ai?: Explanation;              // cached Gemini (or template) explanation
  userConfirmedLegitimate?: boolean;  // set when the cardholder confirmed the purchase is legitimate at checkout
  paymentOptionId?: string;
  simulatedReason?: string;      // labeled simulation (e.g. ACH bank transfer)
}
export interface Consent { id: string; action: "lock" | "unlock" | "revoke"; cardId: string; at: string; acknowledgedSubscription?: boolean; via: "keyring_key" }
export interface Intent { id: string; cardId: string; action: "revoke"; expiresAt: number; warnings: string[]; requiresSubscriptionAck: boolean }
/**
 * Proactive alert: created automatically when a NEW charge on a saved card scores below the alert threshold.
 * The score comes only from the ML recognizer. Gemini (or the labeled template) explanation is attached afterwards.
 * An alert never acts: lock / revoke still go through the normal endpoints with the cardholder's confirmation.
 */
export interface Alert {
  id: string; chargeId: string; cardId: string; merchantId: string; merchantName: string; amount: number; description: string;
  card: string; chargeAt: string; createdAt: string;
  looksLikeYou: number; verdict: string; headline: string; threshold: number;
  status: "open" | "reviewed";            // reviewed = cardholder handled it (This was me / locked / revoked)
  resolution?: "this_was_me" | "locked" | "revoked"; resolvedAt?: string;
  read: boolean;                          // seen in the alerts list (drives the bell's unread count)
  aiPending: boolean; ai?: Explanation;
}
export interface State {
  keyring?: { handle: string; keyHash: string; createdAt: string };
  cards: Card[]; charges: Charge[]; consents: Consent[]; intents: Intent[]; apiLog: ApiCall[]; alerts: Alert[];
}

/** Clients that send no session cookie or header (scripts/smoke.mjs) share this id, so existing API routes keep working. */
export const DEFAULT_SESSION = "default";
export const SESSION_COOKIE = "keyring_sid";
export const SESSION_HEADER = "x-keyring-session";
/** Idle sessions older than this are deleted. Override with KEYRING_SESSION_TTL_MS. */
export const SESSION_TTL_MS = Number(process.env.KEYRING_SESSION_TTL_MS) || 24 * 60 * 60 * 1000;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

const LEGACY_FILE = path.join(DATA_DIR, "state.json");
const SESSIONS_DIR = path.join(DATA_DIR, "sessions");
const empty = (): State => ({ cards: [], charges: [], consents: [], intents: [], apiLog: [], alerts: [] });

interface SessionFile { lastAccess: number; state: State }

const als = new AsyncLocalStorage<{ sessionId: string }>();

export function currentSessionId(): string {
  return als.getStore()?.sessionId ?? DEFAULT_SESSION;
}

export function runWithSession<T>(sessionId: string, fn: () => T): T {
  return als.run({ sessionId: normalizeSessionId(sessionId) }, fn);
}

export function normalizeSessionId(raw: string | undefined | null): string {
  const s = String(raw || "").trim();
  if (!s || s === DEFAULT_SESSION) return DEFAULT_SESSION;
  if (!SESSION_ID_RE.test(s)) return DEFAULT_SESSION;
  return s;
}

export function newSessionId(): string {
  return crypto.randomBytes(16).toString("hex");
}

function sessionPath(sessionId: string): string {
  return path.join(SESSIONS_DIR, `${normalizeSessionId(sessionId)}.json`);
}

function readSessionFile(sessionId: string): SessionFile | null {
  try {
    const raw = JSON.parse(fs.readFileSync(sessionPath(sessionId), "utf8"));
    if (raw && typeof raw === "object" && raw.state) return { lastAccess: Number(raw.lastAccess) || Date.now(), state: { ...empty(), ...raw.state } };
    // Older shape: a bare State object.
    if (raw && typeof raw === "object" && Array.isArray(raw.cards)) return { lastAccess: Date.now(), state: { ...empty(), ...raw } };
  } catch { /* missing or unreadable */ }
  return null;
}

function writeSessionFile(sessionId: string, state: State, lastAccess = Date.now()) {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  state.apiLog = state.apiLog.slice(-200);
  const file = sessionPath(sessionId);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ lastAccess, state } satisfies SessionFile, null, 2));
  fs.renameSync(tmp, file);
}

/** One-time lift of the pre-session data/state.json into the default session, so a restart does not drop an in-flight demo. */
function migrateLegacyIfNeeded() {
  if (readSessionFile(DEFAULT_SESSION)) return;
  try {
    const legacy = JSON.parse(fs.readFileSync(LEGACY_FILE, "utf8"));
    if (legacy && typeof legacy === "object") writeSessionFile(DEFAULT_SESSION, { ...empty(), ...legacy });
  } catch { /* no legacy file */ }
}

export function load(sessionId = currentSessionId()): State {
  migrateLegacyIfNeeded();
  const sid = normalizeSessionId(sessionId);
  const found = readSessionFile(sid);
  if (!found) return empty();
  if (Date.now() - found.lastAccess > SESSION_TTL_MS && sid !== DEFAULT_SESSION) {
    try { fs.unlinkSync(sessionPath(sid)); } catch { /* already gone */ }
    return empty();
  }
  return found.state;
}

export function save(s: State, sessionId = currentSessionId()) {
  writeSessionFile(normalizeSessionId(sessionId), s);
}

export function touch(sessionId = currentSessionId()) {
  const sid = normalizeSessionId(sessionId);
  const found = readSessionFile(sid);
  if (!found) return;
  if (Date.now() - found.lastAccess > SESSION_TTL_MS && sid !== DEFAULT_SESSION) {
    try { fs.unlinkSync(sessionPath(sid)); } catch { /* already gone */ }
    return;
  }
  writeSessionFile(sid, found.state, Date.now());
}

export function clearSession(sessionId = currentSessionId()) {
  const sid = normalizeSessionId(sessionId);
  try { fs.unlinkSync(sessionPath(sid)); } catch { /* missing */ }
  if (sid === DEFAULT_SESSION) {
    try { fs.unlinkSync(LEGACY_FILE); } catch { /* missing */ }
  }
}

/** Drop idle visitor sessions. The default session used by smoke.mjs is kept until an explicit reset. */
export function cleanupExpiredSessions(now = Date.now()): number {
  migrateLegacyIfNeeded();
  let n = 0;
  let names: string[] = [];
  try { names = fs.readdirSync(SESSIONS_DIR); } catch { return 0; }
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const sid = name.slice(0, -5);
    if (sid === DEFAULT_SESSION) continue;
    const found = readSessionFile(sid);
    if (!found || now - found.lastAccess > SESSION_TTL_MS) {
      try { fs.unlinkSync(path.join(SESSIONS_DIR, name)); n++; } catch { /* ignore */ }
    }
  }
  return n;
}

export function listSessionIds(): string[] {
  try {
    return fs.readdirSync(SESSIONS_DIR).filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5));
  } catch { return []; }
}

export const id = (p: string) => `${p}_${crypto.randomBytes(5).toString("hex")}`;
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Deterministic synthetic history (clearly labeled) so the recognizer has a baseline. */
export function syntheticHistory(card: Card, pattern: "monthly" | "coffee" | "dormant", subAmount?: number): Charge[] {
  let seed = [...card.id].reduce((a, c) => a + c.charCodeAt(0), 7);
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const now = Date.now(), DAY = 86400_000;
  const saved = new Date(card.storySavedAt).getTime();
  const mk = (t: number, amount: number, description: string, recurring: boolean): Charge => {
    const d = new Date(t); d.setUTCHours(13 + Math.floor(rand() * 8), Math.floor(rand() * 60), 0, 0); // 8am-4pm ET
    return { id: id("syn"), cardId: card.id, merchantId: card.merchantId, amount: Math.round(amount * 100) / 100, description, at: d.toISOString(),
      source: "synthetic_history", status: "completed", recurring };
  };
  const out: Charge[] = [];
  if (pattern === "monthly") {
    for (let t = now - 30 * DAY; t > saved; t -= 30 * DAY) out.push(mk(t, subAmount ?? 15.49, "Premium monthly (synthetic history)", true));
  } else if (pattern === "coffee") {
    for (let t = saved + DAY; t < now - 2 * DAY; t += DAY * (1 + Math.floor(rand() * 3))) out.push(mk(t, 4.5 + rand() * 4, "Coffee (synthetic history)", false));
  } else {
    const last = now - 425 * DAY;
    for (let t = last; t > saved; t -= 30 * DAY) out.push(mk(t, 39, "Membership (synthetic history)", true));
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
