import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keyring-store-"));
process.env.KEYRING_DATA_DIR = tmp;
process.env.KEYRING_SESSION_TTL_MS = "60000";

const store = await import("../src/store.ts");

describe("per-visitor session isolation", () => {
  before(() => {
    fs.mkdirSync(tmp, { recursive: true });
  });
  after(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("keeps two visitor sessions from seeing each other's cards", () => {
    store.runWithSession("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", () => {
      const s = store.load();
      s.keyring = { handle: "krh_aaa", keyHash: "hash-a", createdAt: new Date().toISOString() };
      s.cards.push({
        id: "card_a", merchantId: "streamco", vaultCustomerId: "kr-a", brand: "VISA", last4: "1111", expiry: "2030-12",
        source: "simulated", tokenCreatedAt: new Date().toISOString(), storySavedAt: new Date().toISOString(), locked: false,
      });
      store.save(s);
    });
    store.runWithSession("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", () => {
      const s = store.load();
      assert.equal(s.cards.length, 0);
      assert.equal(s.keyring, undefined);
      s.keyring = { handle: "krh_bbb", keyHash: "hash-b", createdAt: new Date().toISOString() };
      store.save(s);
    });
    store.runWithSession("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", () => {
      const s = store.load();
      assert.equal(s.keyring?.handle, "krh_aaa");
      assert.equal(s.cards.length, 1);
      assert.equal(s.cards[0].id, "card_a");
    });
  });

  it("resetting one session does not wipe another visitor", () => {
    store.runWithSession("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", () => {
      store.save({ cards: [], charges: [], consents: [], intents: [], apiLog: [], alerts: [] });
    });
    store.runWithSession("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", () => {
      const s = store.load();
      assert.equal(s.keyring?.handle, "krh_bbb");
    });
  });

  it("leaves the default session used by smoke.mjs independent of browser sessions", () => {
    store.runWithSession(store.DEFAULT_SESSION, () => {
      const s = store.load();
      s.keyring = { handle: "krh_smoke", keyHash: "hash-s", createdAt: new Date().toISOString() };
      store.save(s);
    });
    store.runWithSession("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", () => {
      assert.equal(store.load().keyring?.handle, "krh_bbb");
    });
    store.runWithSession(store.DEFAULT_SESSION, () => {
      assert.equal(store.load().keyring?.handle, "krh_smoke");
    });
  });

  it("expires an idle visitor session after the TTL", () => {
    const sid = "cccccccccccccccccccccccccccccccc";
    store.runWithSession(sid, () => {
      const s = store.load();
      s.keyring = { handle: "krh_ttl", keyHash: "hash-c", createdAt: new Date().toISOString() };
      store.save(s);
    });
    const file = path.join(tmp, "sessions", `${sid}.json`);
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    raw.lastAccess = Date.now() - 120_000;
    fs.writeFileSync(file, JSON.stringify(raw));
    const cleaned = store.cleanupExpiredSessions();
    assert.ok(cleaned >= 1);
    store.runWithSession(sid, () => {
      assert.equal(store.load().keyring, undefined);
    });
    store.runWithSession(store.DEFAULT_SESSION, () => {
      assert.equal(store.load().keyring?.handle, "krh_smoke");
    });
  });

  it("rejects malformed session ids back to the default session", () => {
    assert.equal(store.normalizeSessionId("../etc/passwd"), store.DEFAULT_SESSION);
    assert.equal(store.normalizeSessionId("short"), store.DEFAULT_SESSION);
    assert.equal(store.normalizeSessionId("dddddddddddddddddddddddddddddddd"), "dddddddddddddddddddddddddddddddd");
  });
});
