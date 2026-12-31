// First-run page (STY-87, STY-FR-34, TC-17). Opened once, on a fresh install.
// The data-flow wording matches docs/privacy-policy.md: change both together.
// No network calls, remote fonts or images on this page.

export default function Welcome() {
  return (
    <main className="welcome">
      <h1>Welcome to PhishClaw</h1>

      <section aria-labelledby="what-it-does">
        <h2 id="what-it-does">What PhishClaw does</h2>
        <ul>
          <li>
            Click the PhishClaw icon in your toolbar to check the page you're on. PhishClaw only
            runs when you click. It doesn't watch your browsing.
          </li>
          <li>
            You get one of three verdicts: <strong>Likely safe</strong>, <strong>Suspicious</strong>{" "}
            or <strong>Dangerous</strong>. You also get a risk score from 0 to 100 and a few
            plain-language reasons.
          </li>
        </ul>
      </section>

      <section aria-labelledby="what-is-sent">
        <h2 id="what-is-sent">What is sent, and where</h2>
        <ul>
          <li>Your full web address never leaves your browser.</li>
          <li>
            To check Google Safe Browsing, PhishClaw sends short scrambled (hashed) pieces of a few
            forms of the address. They go through our own server, a Cloudflare Worker, which passes
            them on to Google. Google and our server never see your full address.
          </li>
          <li>
            Our server also sees your IP address, as any website does. It uses it only to limit how
            many requests one address can make per minute. It's kept in memory for about a minute
            and never logged or stored.
          </li>
          <li>
            About every 12 hours, PhishClaw downloads a public list of known phishing pages from
            OpenPhish, through our server. Pages are checked against it on your device, so OpenPhish
            never learns what you check.
          </li>
          <li>
            Checks only run when you click. PhishClaw never reads or sends the content of the page,
            only its address.
          </li>
          <li>No analytics, no tracking and no accounts.</li>
        </ul>
      </section>

      <section aria-labelledby="disclaimer">
        <h2 id="disclaimer">No check is perfect</h2>
        <ul>
          <li>
            No check is perfect. PhishClaw can miss a phishing page, and it can sometimes flag a
            safe one. Use your own judgment too.
          </li>
          <li>A padlock (HTTPS) in the address bar doesn't mean a site is safe.</li>
        </ul>
      </section>

      <section aria-labelledby="google">
        <h2 id="google">Google Safe Browsing</h2>
        <p>
          Some results come from Google Safe Browsing. When one does, PhishClaw shows this line
          under it:
        </p>
        <p className="attribution">Advisory provided by Google</p>
      </section>
    </main>
  );
}
