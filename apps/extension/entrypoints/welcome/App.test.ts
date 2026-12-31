import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Welcome from "./App";

const html = renderToStaticMarkup(createElement(Welcome)).replaceAll("&#x27;", "'");

describe("first-run page (STY-FR-34, TC-17)", () => {
  it.each([
    "What PhishClaw does",
    "What is sent, and where",
    "No check is perfect",
    "Google Safe Browsing",
  ])("has the %s section as a heading", (heading) => {
    expect(html).toMatch(new RegExp(`<h2 id="[^"]+">${heading}</h2>`));
  });

  it("shows the disclaimer and Google's attribution", () => {
    expect(html).toContain("No check is perfect. PhishClaw can miss a phishing page");
    expect(html).toContain("A padlock (HTTPS) in the address bar doesn't mean a site is safe.");
    expect(html).toContain("Advisory provided by Google");
  });

  it("says the full address never leaves the browser", () => {
    expect(html).toContain("Your full web address never leaves your browser.");
  });

  it("loads nothing from outside the extension", () => {
    expect(html).not.toMatch(/(src|href)="https?:/);
  });
});
