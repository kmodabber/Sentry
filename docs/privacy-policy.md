# Sentry privacy policy

**Last updated: November 30, 2026**

## Summary

- Sentry only checks a page when you click its icon. It never watches your browsing.
- Your full web address never leaves your browser. Only short scrambled (hashed) pieces of a
  few forms of it are sent out, to check against a known-bad list.
- About every 12 hours Sentry downloads a public list of known phishing pages, so it can check
  against it on your device. Getting that list sends nothing about you or your browsing.
- No tracking, no analytics, no accounts.
- Nothing is sold or shared with anyone.

No check is perfect. Sentry can miss a bad page or flag a safe one, so use your own judgment too.

## When Sentry runs

Sentry only checks a page when you click the Sentry icon in your toolbar. It looks at the address
of the page open in your current tab at that moment, and nothing else. It does not watch, log, or
react to pages you visit unless you click the icon.

The one thing Sentry does on its own is download the OpenPhish list of known phishing pages
about every 12 hours (see below). That download asks for the whole list and sends nothing about
the pages you visit.

## What leaves your browser, and where it goes

| Service               | What is sent                                                                                  | Why                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Our Cloudflare Worker | Short scrambled (hashed) pieces of a few forms of the page's address — never the full address | Passes the check on to Google Safe Browsing and returns Google's answer |
| Google Safe Browsing  | The same hashed pieces, relayed by our Worker                                                 | To check whether the page is a known phishing or malware site           |
| Our Cloudflare Worker | A request for the latest OpenPhish list, about every 12 hours — nothing about any page        | Sends back the whole list, so the comparison happens on your device     |

Those are the only requests Sentry makes. The comparison that decides whether your
page matches anything is finished inside your browser — Google and our Worker never see your
full address.

Our Worker also sees your IP address, as any website does, and uses it only to limit how many
requests one address can make per minute. It's kept in memory for about a minute and never
logged or stored.

## What stays in your browser

The page's full address, and the final result of comparing it against Safe Browsing's answer and
the OpenPhish list, never leave your browser. Sentry also runs several checks on the address itself, entirely on
your device.

Sentry does not currently save a history of pages you've checked, and it has no settings to turn
on or off. To avoid asking Google twice, the extension keeps Google's answers on your device
until Google says they expire, usually a few minutes. It also keeps the latest OpenPhish list on
your device, replacing it about every 12 hours; that list contains only addresses of known
phishing pages, nothing about you.

## What we don't collect or do

- We don't track which sites you visit.
- We don't use analytics, ads, or any error-reporting service.
- We don't read or send the content of the page you're on — only its address.
- We don't create accounts or ask you to sign in.
- We don't sell or share anything with anyone.

## Permissions and why

| Permission  | Why Sentry needs it                                                                        |
| ----------- | ------------------------------------------------------------------------------------------ |
| `activeTab` | Lets Sentry see the address of the page you're on — only for the moment you click its icon |
| `storage`   | Keeps the OpenPhish list of known phishing pages on your device                            |
| `alarms`    | Downloads a fresh copy of that list about every 12 hours                                   |

Sentry does not ask for access to your browsing history, your tabs in general, or any site you
haven't actively asked it to check.

## Third-party services

- **Google Safe Browsing** — Sentry checks pages against Google's list of known unsafe sites.
  When a page matches, the result is shown as "Advisory provided by Google." See
  [Google's Privacy Policy](https://policies.google.com/privacy).
- **OpenPhish** — Sentry checks pages against OpenPhish's public list of recent phishing pages.
  Our Worker downloads the list from OpenPhish; your browser never contacts OpenPhish, and
  OpenPhish never learns what you check. When a page matches, the result says "OpenPhish lists
  this page as phishing."
- **Cloudflare** — our Worker, which relays the Safe Browsing check and the OpenPhish list, runs
  on Cloudflare. See
  [Cloudflare's Privacy Policy](https://www.cloudflare.com/privacypolicy/).

## Chrome Web Store Limited Use disclosure

The information Sentry handles is used only for its single purpose: checking whether the current
page or a link is phishing or malware. It is not transferred or sold to third parties, and it is
not used for advertising, creditworthiness, or lending decisions. Sentry's use of this
information complies with the Chrome Web Store User Data Policy, including its Limited Use
requirements.

## Children

Sentry is not directed at children and does not knowingly collect personal information from
anyone.

## Changes to this policy

If this policy changes, the update will be posted on this page with a new "Last updated" date.

## Contact

Questions about this policy can be sent to the Western Cyber Society (WCS) team at
[TODO: WCS CONTACT EMAIL].

<!--
Maintainer note: the OpenPhish check (STY-64) downloads the whole list and matches on the device,
so it sends nothing about the page. Once the URLhaus/RDAP check ships, though, the hostname will
go in plain text from the extension to our Worker, and from the Worker to abuse.ch and rdap.org.
That makes the "only scrambled pieces are sent" claim in this policy false for those requests.
Updating this policy (the summary, the "What leaves your browser" table, and the Third-party
services section) must be part of the Definition of Done for that ticket.
-->
