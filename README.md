# PhishClaw

Free, open-source Chrome extension that checks a page or link for phishing in one click and explains why, using Google Safe Browsing, lookalike-domain checks and a small on-device ML model. Nothing about your browsing leaves the browser.

## Run it

1. Install Node 22 and git, then run `corepack enable`
2. `pnpm install`
3. `pnpm dev`: Chrome opens with PhishClaw loaded
4. Click the PhishClaw icon on any page to see a verdict

For a real lookalike verdict without visiting anything live, see `demo/README.md`: a hosts-file entry and a local page let you try it safely.

## Commands

| Command            | What it does                                                        |
| ------------------ | ------------------------------------------------------------------- |
| `pnpm dev`         | Run the extension with live reload                                  |
| `pnpm build`       | Build the extension into `apps/extension/.output`                   |
| `pnpm zip`         | Build the zip for the Chrome Web Store                              |
| `pnpm worker:fake` | Run the Worker on localhost:8787 with fixed answers, no keys needed |
| `pnpm demo`        | Serve the local lookalike demo page (`demo/README.md`)              |
| `pnpm lint`        | ESLint and Prettier check                                           |
| `pnpm typecheck`   | TypeScript checks in every package                                  |
| `pnpm test`        | Vitest in every package                                             |

Python: see `ml/README.md`.

## Deploy the Worker

The Worker holds every upstream key, so none ships in the extension. Set the secrets once:

```
cd apps/worker
pnpm wrangler secret put SAFE_BROWSING_KEY
pnpm wrangler secret put ABUSECH_KEY
```

Then run the **Deploy Worker** GitHub Action. Keep request logging off and don't run
`wrangler tail` against production: request paths carry hostnames.

## Where things live

```
apps/extension      WXT extension: popup, background (Mo, Ethan Ung)
apps/worker         Cloudflare Worker: feed proxy, keys as secrets (Mo)
packages/contracts  C1 to C3 TypeScript types, then C4 to C6 (everyone reads, Mo owns)
packages/core       pipeline, scorer and scoring.json, checks (Mo, Brandon)
packages/url-parser tldts wrapper and parsing tests (Brandon)
packages/features   features shared with the in-browser model (Ethan Rajack)
ml/                 Python data, training, evaluation (Ethan Rajack)
fixtures/urls       known-good and known-bad URLs, typed, never visited
demo/               local lookalike page and hosts-file setup for the gate demo (Brandon)
data/               gitignored datasets
docs/               contracts, decisions log, CTS material
```

## Rules

- Every change goes through a pull request with one review and green CI.
- Never commit keys, raw data or browsing data.
- Never open a live phishing URL. Test URLs go in `fixtures/` as text only.
