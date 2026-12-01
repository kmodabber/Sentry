# PhishClaw — Chrome Web Store listing

## Short description

> Click to check if a page is likely phishing. Get a clear verdict and plain-language reasons. Your full web address stays private.

## Full description

Click the PhishClaw icon on any page to check it for phishing.

PhishClaw looks at the page you're currently on and gives you a clear verdict: Likely safe,
Suspicious, or Dangerous, along with a risk score from 0 to 100 and up to 4 plain-language
reasons for that score.

No check is perfect, so use your own judgment too, but PhishClaw checks the page several ways:

- **Google Safe Browsing** — checks the page against Google's list of known phishing and
  malware sites. A match is shown as "Advisory provided by Google."
- **Lookalike domains** — catches addresses that are a small edit away from a real brand's
  domain, like paypa1.com instead of paypal.com.
- **Disguised letters** — catches addresses that use look-alike characters from other
  alphabets to imitate a real brand's domain.
- **Brand names in the wrong place** — catches a brand's name showing up somewhere it
  shouldn't, like in a subdomain or path, on a site that isn't actually that brand's.
- **Risky URL patterns** — catches other common phishing tricks: bare IP addresses instead of
  a domain name, "@" symbols used to hide the real destination, link shorteners, free hosting
  domains, commonly abused top-level domains, and unusually long or deeply nested addresses.

PhishClaw also recognizes thousands of well-known sites, so it won't flag them just for looking unusual.

PhishClaw only runs when you click its icon. It doesn't watch your browsing, and your full web
address never leaves your browser — only short scrambled (hashed) pieces of it are sent out,
and only to check against Google's Safe Browsing list.

## Privacy

PhishClaw only checks a page when you click its icon. It never watches your browsing, and it
has no accounts, no tracking, and no analytics.

Your full web address never leaves your browser. Only short scrambled (hashed) pieces of a few
forms of it are sent out, through our Cloudflare Worker, to check against Google Safe
Browsing's list of known phishing and malware sites. That comparison finishes on your device —
Google and our Worker never see your full address. PhishClaw also runs several other checks on
the address itself, entirely on your device.

Nothing is sold or shared with anyone.

Full policy: [TODO: GitHub Pages URL from STY-120]

## Single purpose

Check whether the current page or a link is phishing or malware.

## Privacy policy URL

[TODO: GitHub Pages URL from STY-120]

## Screenshot

Done: `docs/store/screenshot-dangerous.png`, 1280x800, shows a Dangerous verdict with
"Advisory provided by Google" on Google's own Safe Browsing test page.

To redo it (e.g. once the real icon lands):

1. Build the extension (`pnpm build`) and load it unpacked: `chrome://extensions` → enable
   "Developer mode" (top right) → "Load unpacked" → select `apps/extension/.output/chrome-mv3`.
2. Open a new tab and go to `https://testsafebrowsing.appspot.com/s/phishing.html` — this is
   Google's own test page, built for exactly this purpose. It is not a real phishing site.
   (The local demo page at `demo/` triggers Dangerous through the lookalike check, not Safe
   Browsing, so it won't show the Google attribution — it doesn't work for this screenshot.)
3. Click the PhishClaw icon in the toolbar. The popup should show "Dangerous," a reason, and
   "Advisory provided by Google" under it.
4. With the popup still open, press Cmd+Shift+4 and drag a selection around the whole Chrome
   window, including the popup. Mac saves a PNG to the Desktop.
5. Open that PNG in Preview → Tools → Adjust Size → uncheck "Scale proportionally" → set
   Width 1280, Height 800 (pixels) → OK → save.
6. Save it as `docs/store/screenshot-dangerous.png`.
