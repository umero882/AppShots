/**
 * A refused upload has to reach the person as a reason, not a dead button. The
 * error carries a `code` and `plan` so the page can tell "your free storage is
 * full" (offer the upgrade) from a network blip (just say it failed).
 */
import { describe, it, expect } from "vitest";
import { blobErrorFromBody } from "../backend";

const MB100 = 100 * 1024 * 1024;

describe("blobErrorFromBody", () => {
  it("tags a full free plan so the page can offer the upgrade", () => {
    const e = blobErrorFromBody({ error: "storage-quota-exceeded", plan: "free", limit: MB100, used: MB100 }, "fallback");
    expect(e.code).toBe("storage-quota-exceeded");
    expect(e.plan).toBe("free");
    expect(e.message).toMatch(/used all 100 MB of storage on the free plan/);
    expect(e.message).toMatch(/upgrade to Pro/);
  });

  it("tells a paid plan to free up space, without an upgrade pitch", () => {
    const e = blobErrorFromBody({ error: "storage-quota-exceeded", plan: "pro", limit: 5 * 1024 ** 3 }, "fallback");
    expect(e.code).toBe("storage-quota-exceeded");
    expect(e.plan).toBe("pro");
    expect(e.message).not.toMatch(/upgrade/i);
  });

  it("keeps the other known reasons and falls back for anything else", () => {
    expect(blobErrorFromBody({ error: "payload-too-large" }, "fb").code).toBe("payload-too-large");
    expect(blobErrorFromBody({ error: "unauthorized" }, "fb").message).toMatch(/sign in again/);
    const unknown = blobErrorFromBody({}, "Couldn't save the project (blob store).");
    expect(unknown.message).toBe("Couldn't save the project (blob store).");
    expect(unknown.code).toBeUndefined();
  });
});
