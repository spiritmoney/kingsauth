import Link from "next/link";
import { Mark } from "@/components/ui";
import "./landing.css";

const features = [
  ["KingsChat sign-in", "People sign in with KingsChat, the account they already have. No new password to remember."],
  ["Email, passkeys and two-step", "Email and password, passkeys, and a second step for the moments that matter."],
  ["Organizations and permissions", "Teams, roles and API keys, and a rule you write for who may do what."],
  ["Wallets", "Split-key wallets that facilitate Espees transactions, made only through your own server."],
  ["Any server framework", "It runs on your app's server, in whatever framework you use. It ships no screens: you build your own."],
  ["Docs and setup for agents", "Every page has a Markdown copy, and one command sets up an app with no questions asked."],
];
const two = (n: number) => String(n).padStart(2, "0");

export default function Landing() {
  return (
    <main id="content" tabIndex={-1} className="landing">
      <section className="hero" aria-labelledby="headline">
        <div className="hero-brand">
          <Mark width={56} />
          <span className="hero-word">kingsauth</span>
        </div>
        <h1 className="display" id="headline">Authentication for the kingdom.</h1>
        <p className="lede">KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone.</p>
        <div className="actions">
          <Link className="ka-btn" href="/docs">Read the docs</Link>
          <Link className="ka-btn ka-btn-secondary" href="/dashboard">Open the dashboard</Link>
        </div>
        <div className="ka-code" id="start">
          <div className="code-bar">
            <span className="ka-label">Set up an app</span>
            <button className="copy ka-btn ka-btn-secondary" type="button" hidden>Copy</button>
          </div>
          <pre><code>npx kingsauth init --yes</code></pre>
        </div>
      </section>

      <section aria-labelledby="what">
        <h2 className="ka-label" id="what">01 / What you get</h2>
        <div className="ka-features" role="list">
          {features.map(([title, text], i) => (
            <div className="ka-cell" role="listitem" key={title}>
              <span className="ka-cell-num">{two(i + 1)}</span>
              <span className="ka-cell-title">{title}</span>
              <span className="ka-cell-text">{text}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="plans">
        <h2 className="ka-label" id="plans">02 / Plans</h2>
        <div className="plans">
          <div className="ka-card">
            <h3 className="ka-card-title">Free</h3>
            <p className="ka-card-text">Everything in KingsAuth, and 1,000 transactions on the hosted wallet service for each project.</p>
            <p className="price">$0</p>
          </div>
          <div className="ka-card">
            <h3 className="ka-card-title">Pro</h3>
            <p className="ka-card-text">Smart accounts, session keys and fees paid in tokens, with no limit on transactions.</p>
            <p className="price">$29 a month per project</p>
            <p className="ka-hint">Payments not live yet</p>
          </div>
        </div>
      </section>

      <footer className="landing-foot">
        <nav aria-label="Footer">
          <Link href="/docs">Docs</Link>
          <Link href="/dashboard">Dashboard</Link>
          <a href="/llms.txt">llms.txt</a>
          <a href="https://github.com/spiritmoney/kingsauth" rel="noopener">GitHub</a>
        </nav>
      </footer>
    </main>
  );
}
