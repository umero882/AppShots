/**
 * What a person sees when a new project can't be created. Before this, a full
 * free plan made "New project" do nothing at all.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import CreateErrorNotice from "../CreateErrorNotice";

const render = (el) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>);
const quota = (plan, message) => Object.assign(new Error(message), { code: "storage-quota-exceeded", plan });

describe("CreateErrorNotice", () => {
  it("renders nothing when there is no error", () => {
    expect(render(<CreateErrorNotice error={null} onDismiss={() => {}} />)).toBe("");
  });

  it("tells a free user their storage is full and how to get going again", () => {
    const msg = "You've used all 100 MB of storage on the free plan. Delete a project you no longer need, or upgrade to Pro for far more room.";
    const html = render(<CreateErrorNotice error={quota("free", msg)} onDismiss={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Your free plan’s storage is full");
    expect(html).toContain("used all 100 MB of storage on the free plan");
    expect(html).toMatch(/<a[^>]*href="\/pricing"[^>]*>.*Upgrade to Pro/s);
  });

  it("explains a full paid plan without pitching an upgrade it already has", () => {
    const html = render(<CreateErrorNotice error={quota("pro", "You've used all 5 GB of storage on the pro plan. Delete a project you no longer need to free up space.")} onDismiss={() => {}} />);
    expect(html).toContain("Your storage is full");
    expect(html).not.toContain('href="/pricing"');
  });

  it("shows any other failure instead of doing nothing", () => {
    const html = render(<CreateErrorNotice error={new Error("Network request failed")} onDismiss={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Couldn’t create the project");
    expect(html).toContain("Network request failed");
    expect(html).not.toContain('href="/pricing"');
  });
});
