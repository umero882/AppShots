import { describe, it, expect } from "vitest";
import { createHmac } from "crypto";
import {
  encodeForm,
  constructWebhookEvent,
  entitlementFromSubscription,
  publicEntitlement,
  recordInMode,
  checkoutSessionParams,
} from "./stripe.js";

describe("encodeForm", () => {
  it("encodes flat scalars", () => {
    expect(encodeForm({ a: 1, b: "x" })).toEqual(["a=1", "b=x"]);
  });

  it("encodes nested objects and arrays with PHP-style brackets", () => {
    expect(encodeForm({ meta: { firebase_uid: "u1" } })).toEqual(["meta%5Bfirebase_uid%5D=u1"]);
    expect(encodeForm({ items: [{ price: "p1" }] })).toEqual(["items%5B0%5D%5Bprice%5D=p1"]);
  });

  it("skips null/undefined and url-encodes values", () => {
    expect(encodeForm({ a: null, b: undefined, c: "a b" })).toEqual(["c=a%20b"]);
  });
});

describe("constructWebhookEvent", () => {
  const secret = "whsec_test_123";
  const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
  const sign = (payload, t, key = secret) =>
    `t=${t},v1=${createHmac("sha256", key).update(`${t}.${payload}`).digest("hex")}`;

  it("accepts a valid signature and returns the parsed event", () => {
    const t = 1_700_000_000;
    const event = constructWebhookEvent(body, sign(body, t), secret, t);
    expect(event.type).toBe("checkout.session.completed");
  });

  it("rejects a tampered payload", () => {
    const t = 1_700_000_000;
    const header = sign(body, t);
    expect(() => constructWebhookEvent(body + "x", header, secret, t)).toThrow(/signature-mismatch/);
  });

  it("rejects the wrong secret", () => {
    const t = 1_700_000_000;
    const header = sign(body, t, "whsec_wrong");
    expect(() => constructWebhookEvent(body, header, secret, t)).toThrow(/signature-mismatch/);
  });

  it("rejects a signature outside the timestamp tolerance (replay)", () => {
    const t = 1_700_000_000;
    const header = sign(body, t);
    expect(() => constructWebhookEvent(body, header, secret, t + 3600)).toThrow(/tolerance/);
  });

  it("rejects a missing secret or malformed header", () => {
    const t = 1_700_000_000;
    expect(() => constructWebhookEvent(body, sign(body, t), "", t)).toThrow(/secret/);
    expect(() => constructWebhookEvent(body, "not-a-sig", secret, t)).toThrow(/malformed-signature/);
  });
});

describe("entitlementFromSubscription", () => {
  const sub = (status, price, extra = {}) => ({
    id: "sub_1",
    status,
    customer: "cus_1",
    current_period_end: 1_800_000_000,
    cancel_at_period_end: false,
    items: { data: [{ price }] },
    ...extra,
  });

  it("keeps the billing period, from the price or the lookup key", () => {
    // It used to be parsed off the lookup_key and dropped, which is what let the
    // pricing page call the yearly card "Current plan" for a monthly subscriber.
    expect(
      entitlementFromSubscription(sub("active", { id: "p", lookup_key: "pro_monthly", recurring: { interval: "month" } })).interval,
    ).toBe("month");
    expect(entitlementFromSubscription(sub("active", { id: "p", lookup_key: "pro_yearly" })).interval).toBe("year");
    expect(entitlementFromSubscription(sub("active", { id: "p", lookup_key: "pro_monthly" })).interval).toBe("month");
  });

  it("reports no period for a subscription that grants nothing", () => {
    const e = entitlementFromSubscription(sub("canceled", { id: "p", lookup_key: "pro_yearly" }));
    expect(e.plan).toBe("free");
    expect(e.interval).toBeNull();
  });

  it("grants the plan from price metadata when active", () => {
    const e = entitlementFromSubscription(sub("active", { id: "price_1", metadata: { plan: "pro" } }));
    expect(e).toMatchObject({ plan: "pro", status: "active", stripeCustomerId: "cus_1", priceId: "price_1" });
  });

  it("derives the plan from the lookup_key prefix when metadata is absent", () => {
    const e = entitlementFromSubscription(sub("trialing", { id: "price_2", lookup_key: "team_monthly" }));
    expect(e.plan).toBe("team");
    expect(e.status).toBe("trialing");
  });

  it("keeps the plan during past_due (grace window)", () => {
    const e = entitlementFromSubscription(sub("past_due", { id: "price_1", metadata: { plan: "pro" } }));
    expect(e.plan).toBe("pro");
  });

  it("drops to free when canceled/unpaid", () => {
    expect(entitlementFromSubscription(sub("canceled", { metadata: { plan: "pro" } })).plan).toBe("free");
    expect(entitlementFromSubscription(sub("unpaid", { metadata: { plan: "team" } })).plan).toBe("free");
  });

  it("passes through cancel_at_period_end", () => {
    const e = entitlementFromSubscription(
      sub("active", { metadata: { plan: "pro" } }, { cancel_at_period_end: true })
    );
    expect(e.cancelAtPeriodEnd).toBe(true);
  });

  it("reads current_period_end from the line item when absent on the subscription", () => {
    // API 2025-03-31.basil+ relocates the period fields onto items.
    const e = entitlementFromSubscription({
      id: "sub_1",
      status: "active",
      customer: "cus_1",
      cancel_at_period_end: false,
      items: { data: [{ current_period_end: 1_900_000_000, price: { metadata: { plan: "pro" } } }] },
    });
    expect(e.currentPeriodEnd).toBe(1_900_000_000);
  });
});

describe("publicEntitlement", () => {
  it("returns free for an empty record", () => {
    expect(publicEntitlement(null)).toEqual({ plan: "free", status: "none" });
  });

  it("passes the billing period through, so the client can tell monthly from yearly", () => {
    // Without this the pricing page cannot tell the two Pro cards apart and
    // calls the yearly one "Current plan" for a monthly subscriber.
    expect(publicEntitlement({ plan: "pro", interval: "year", status: "active" }).interval).toBe("year");
    expect(publicEntitlement({ plan: "pro", status: "active" }).interval).toBeNull();
  });

  it("projects only the client-facing fields", () => {
    const rec = {
      plan: "pro",
      status: "active",
      currentPeriodEnd: 123,
      cancelAtPeriodEnd: false,
      stripeCustomerId: "cus_secret",
      stripeSubscriptionId: "sub_secret",
    };
    expect(publicEntitlement(rec)).toEqual({
      plan: "pro",
      interval: null,
      status: "active",
      currentPeriodEnd: 123,
      cancelAtPeriodEnd: false,
    });
  });
});

describe("recordInMode", () => {
  const pro = { plan: "pro", status: "active", stripeCustomerId: "cus_test1", stripeSubscriptionId: "sub_1" };

  it("returns the record unchanged when it was written in the current mode", () => {
    expect(recordInMode({ ...pro, mode: "live" }, "live")).toEqual({ ...pro, mode: "live" });
    expect(recordInMode({ ...pro, mode: "test" }, "test")).toEqual({ ...pro, mode: "test" });
  });

  it("treats a legacy record without a mode as test-mode", () => {
    expect(recordInMode(pro, "test")).toEqual(pro);
  });

  it("resets a record from the other mode to free and drops the stale ids", () => {
    const out = recordInMode(pro, "live");
    expect(out.plan).toBe("free");
    expect(out.status).toBe("none");
    expect(out.stripeCustomerId).toBeUndefined();
    expect(out.stripeSubscriptionId).toBeUndefined();
    expect(out.mode).toBe("live");
    expect(out.migratedFrom).toBe("test");
    // Sandbox purchases must not leak a paid plan into production.
    expect(publicEntitlement(out)).toMatchObject({ plan: "free", status: "none" });
  });

  it("also resets a live record when the server runs on a test key", () => {
    const out = recordInMode({ ...pro, mode: "live" }, "test");
    expect(out.plan).toBe("free");
    expect(out.stripeCustomerId).toBeUndefined();
  });

  it("passes null through", () => {
    expect(recordInMode(null, "live")).toBeNull();
  });
});

describe("checkoutSessionParams", () => {
  const args = { customer: "cus_1", priceId: "price_1", uid: "uid_1", base: "https://app.test" };

  it("carries the Checkout Studio configuration", () => {
    expect(checkoutSessionParams({ ...args, tax: true })).toMatchObject({
      ui_mode: "hosted_page",
      billing_address_collection: "auto",
      "phone_number_collection[enabled]": false,
      payment_method_collection: "always",
      submit_type: "auto",
      "saved_payment_method_options[payment_method_save]": "enabled",
      integration_identifier: "hosted_web_0001",
      origin_context: "web",
    });
  });

  it("requires Terms acceptance and states the auto-renewal on the checkout page", () => {
    const p = checkoutSessionParams({ ...args, tax: true });
    expect(p["consent_collection[terms_of_service]"]).toBe("required");
    const msg = p["custom_text[terms_of_service_acceptance][message]"];
    expect(msg).toContain("[Terms of Service](https://appshotspreview.com/terms)");
    expect(msg).toMatch(/renews automatically until I cancel/);
    expect(msg.length).toBeLessThanOrEqual(1200); // Stripe's custom_text limit
  });

  it("keeps who-paid tracking, or a paying buyer would stay on Free", () => {
    expect(checkoutSessionParams({ ...args, tax: true })).toMatchObject({
      mode: "subscription",
      customer: "cus_1",
      "line_items[0][price]": "price_1",
      "line_items[0][quantity]": 1,
      client_reference_id: "uid_1",
      "subscription_data[metadata][firebase_uid]": "uid_1",
      "metadata[firebase_uid]": "uid_1",
      success_url: "https://app.test/dashboard?checkout=success&session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "https://app.test/pricing?checkout=cancel",
    });
  });

  it("keeps promo codes and Stripe Tax on (the Studio defaults turned both off)", () => {
    expect(checkoutSessionParams({ ...args, tax: true })).toMatchObject({
      allow_promotion_codes: true,
      "automatic_tax[enabled]": true,
      "customer_update[address]": "auto",
      "customer_update[name]": "auto",
      "tax_id_collection[enabled]": true,
    });
  });

  it("leaves every tax field out when STRIPE_AUTOMATIC_TAX=false", () => {
    const p = checkoutSessionParams({ ...args, tax: false });
    for (const k of ["automatic_tax[enabled]", "customer_update[address]", "customer_update[name]", "tax_id_collection[enabled]"])
      expect(p).not.toHaveProperty([k]);
  });
});
