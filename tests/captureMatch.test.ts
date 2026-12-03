// Captures inbox (components/admin/CaptureInbox.tsx): a capture from the
// Shemoqmedi Capture extension is matched to its listing by page address.
import { describe, expect, it } from "vitest";
import { matchListing, siteHost } from "../lib/captureMatch";

const rows = [
  { id: "a", url: "https://kencho.ge" },
  { id: "b", url: "https://www.studio.com/" },
  { id: "c", url: "https://studio.com/projects/vows" },
  { id: "d", url: "agency.io/" },
];

describe("siteHost", () => {
  it("drops www, case and the path", () => {
    expect(siteHost("https://WWW.Kencho.GE/work?x=1")).toBe("kencho.ge");
  });
  it("reads an address saved without https://", () => {
    expect(siteHost("agency.io/about")).toBe("agency.io");
  });
  it("is empty for something that is not an address", () => {
    expect(siteHost("")).toBe("");
  });
});

describe("matchListing", () => {
  it("finds the listing on the same site, with or without www", () => {
    expect(matchListing("https://www.kencho.ge/about", rows)?.id).toBe("a");
    expect(matchListing("https://agency.io/", rows)?.id).toBe("d");
  });
  it("prefers the listing whose address the page sits under", () => {
    expect(matchListing("https://studio.com/projects/vows/gallery", rows)?.id).toBe("c");
    expect(matchListing("https://studio.com/projects/vows", rows)?.id).toBe("c");
    expect(matchListing("https://studio.com/contact", rows)?.id).toBe("b");
    expect(matchListing("https://studio.com/projects/vowsx", rows)?.id).toBe("b");
  });
  it("returns null when no listing has the site", () => {
    expect(matchListing("https://elsewhere.dev/", rows)).toBeNull();
  });
});
