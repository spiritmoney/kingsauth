import Link from "next/link";
import { Badge, Chip, Marquee, MockupCard, VersionBadge } from "@/components/ds";
import { CommandBox } from "@/components/landing/CommandBox";
import { Reveal } from "@/components/landing/Reveal";
import { mocks } from "@/components/landing/Mocks";
import { highlight } from "@/lib/highlight";
import { siteVersion } from "@/lib/version";
import { GITHUB } from "@/lib/content";
import "./landing.css";

const features: [string, string, string, string][] = [
  ["Sign in with KingsChat", "People sign in with the account they already have. No new password to remember.", "kingschat", "/docs/kingschat"],
  ["Email, codes and magic links", "Email and password, one-time codes, and links that sign people in.", "email", "/docs/email-and-password"],
  ["Passkeys and two-step codes", "Sign in with a fingerprint or face. Ask for a second step when it matters.", "passkeys", "/docs/passkeys"],
  ["Wallets for every user", "Each person gets a wallet for digital money, without the twelve secret words other wallets make them write down.", "wallets", "/docs/wallets"],
  ["Teams, roles and permissions", "Groups of people, such as a church zone or a company, each with roles like owner or viewer. Your developer can add exact rules for who may do what.", "teams", "/docs/permissions"],
  ["Works with any framework", "KingsAuth runs on your server. You build your own screens.", "frameworks", "/docs/nextjs"],
  ["Company sign-in", "Let a company's staff sign in with the system they already use.", "company", "/docs/saml"],
  ["Security watch", "See blocked sign-ins and new devices as they happen.", "watch", "/docs/security-watch"],
  ["User data tools", "People can export or delete their own user data.", "data", "/docs/privacy"],
];

const authFile = `import { kingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import { resend } from "kingsauth/plugins";
import pg from "pg";

export const auth = kingsAuth({
  baseURL: process.env.KINGSAUTH_URL,
  secret: process.env.KINGSAUTH_SECRET,
  trustedOrigins: [process.env.KINGSAUTH_URL],
  database: pgAdapter(new pg.Pool({ connectionString: process.env.DATABASE_URL })),

  email: {
    provider: resend({ apiKey: process.env.RESEND_API_KEY }),
    from: process.env.MAIL_FROM,
    codes: true,
  },
  kingschat: { clientId: process.env.KINGSCHAT_CLIENT_ID },
  passkeys: { domain: "example.com" },
  twoStep: {},
  organizations: { enabled: true },
  wallets: {
    walletKey: process.env.KINGSAUTH_WALLET_KEY,
    chains: { "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL } },
  },
});`;

const frameworks = ["Next.js", "Express", "NestJS", "Hono", "SvelteKit", "Nuxt", "Astro", "Plain Node"];
const databases = ["Postgres", "Prisma", "Drizzle", "TypeORM"];
const signins = ["KingsChat", "Email and password", "Passkeys", "Google and other OAuth"];
const addons = ["Enterprise add-on", "Wallets"];

const security: [string, string][] = [
  ["Your database, your user data", "User data lives in your own Postgres. KingsAuth refuses to start without one."],
  ["No secrets in storage", "Session tokens, codes and links are stored only as hashes. Anyone who reads the database cannot sign in with them."],
  ["Passwords checked and slowed", "Passwords are scrambled with a strong, slow method, so nobody can read them back, and checked against known breaches. Too many tries are slowed down."],
  ["No sign-in by guesswork", "KingsAuth never joins two accounts because the emails look the same. People link accounts on purpose."],
  ["Wallet keys in three parts", "No single server, phone or backup can move funds alone."],
  ["Every change on record", "Sign-ins, role changes and wallet sends go to an audit log you can read and forward."],
];

const faq: [string, string][] = [
  ["What is KingsAuth?", "A library you add to your app's server. It handles sign-in, user accounts, teams and wallets. You build the screens and KingsAuth does the hard parts behind them."],
  ["Do I need a particular framework?", "No. It works with Next.js, Express, NestJS, Hono, SvelteKit, Nuxt, Astro and plain Node."],
  ["Where is my user data kept?", "In your own Postgres database. KingsAuth never sends user data to us."],
  ["Does KingsAuth send emails?", "No. You bring your own mail service, and KingsAuth gives it the message to send. Resend and SMTP are ready to use."],
  ["Do I have to use wallets?", "No. Wallets are off until you turn them on. Today they run on test networks only."],
  ["What does the hosted dashboard do?", "It gives your projects keys, counts wallet transactions and manages your plan. It never holds keys or funds."],
  ["What does it cost?", "The library is free. Wallet transactions are free up to 1,000 a month for each project. Pro is $29 a month for each project. Payments are not live yet."],
  ["Can my AI coding assistant set it up?", "Yes. The docs have a plain-text map for assistants, and one command sets up an app without any questions."],
];

const Cmd = ({ id }: { id?: string }) => <CommandBox id={id} />;

export default function Landing() {
  return (
    <main id="content" tabIndex={-1} className="landing">
      <Reveal />
      <section className="hero" aria-labelledby="headline">
        <h1 className="display" id="headline">Authentication for the kingdom.</h1>
        <p className="lede">Add sign-in, user accounts and teams to your app in minutes, and give each person a digital wallet if you want to. Built first for Loveworld Kingdom developers, open to everyone.</p>
        <div className="actions">
          <Link className="ka-btn" href="/docs/setup">Get started</Link>
          <Link className="ka-btn ka-btn-secondary" href="/dashboard">Open the dashboard</Link>
        </div>
        <Cmd id="start" />
        <p className="built-for">Built for Loveworld Kingdom developers: sign in with KingsChat works out of the box.</p>
      </section>

      <section id="features" aria-labelledby="features-h" data-reveal="in">
        <h2 className="sec" id="features-h">Everything sign-in needs, in one place</h2>
        <p className="sec-lede">Each part works on its own. Turn on only what your app needs.</p>
        <div className="feature-grid">
          {features.map(([t, d, m, href], i) => (
            <Link href={href} className="feature" key={t} data-reveal="in">
              <span className="ka-label">{String(i + 1).padStart(2, "0")}</span>
              <h3>{t}</h3>
              <p>{d}</p>
              <div className="feature-mock">{mocks[m]}</div>
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="fw-h" data-reveal="in" className="split">
        <div>
          <h2 className="sec" id="fw-h">One file. Any framework.</h2>
          <p className="sec-lede">You describe what you want in one file. KingsAuth does the rest, on your own server.</p>
          <dl className="labels">
            <div><dt>Plain config</dt><dd>Switch features on with a few lines.</dd></div>
            <div><dt>Your own database</dt><dd>Postgres, with Prisma, Drizzle or TypeORM if you use them.</dd></div>
            <div><dt>Your own screens</dt><dd>KingsAuth ships no screens. You design every one.</dd></div>
            <div><dt>Agent-ready docs</dt><dd>Every page has a Markdown copy for AI assistants.</dd></div>
          </dl>
        </div>
        <div className="ka-code">
          <div className="code-bar"><span className="ka-label">auth.ts</span></div>
          <pre><code dangerouslySetInnerHTML={{ __html: highlight(authFile, "ts") }} /></pre>
        </div>
      </section>

      <section aria-labelledby="works-h" data-reveal="in">
        <h2 className="sec" id="works-h">Works with what you already use</h2>
        <div className="marquees">
          <div><p className="ka-label">Frameworks</p><Marquee items={frameworks} label="Frameworks" /></div>
          <div><p className="ka-label">Databases</p><Marquee items={databases} label="Databases" reverse /></div>
          <div><p className="ka-label">Sign-in</p><Marquee items={signins} label="Sign-in methods" /></div>
          <div><p className="ka-label">Add-ons</p><Marquee items={addons} label="Add-ons" reverse /></div>
        </div>
      </section>

      <section aria-labelledby="wallet-h" data-reveal="in" className="split">
        <div>
          <h2 className="sec" id="wallet-h">Give every user a wallet for Espees and other tokens, with no seed phrase to lose</h2>
          <p className="sec-lede">The wallet&apos;s key is split into three parts: one on the user&apos;s device, one on your server, one in a backup. Any two can approve a payment. A lost phone doesn&apos;t lose the wallet, and a hacked server can&apos;t move funds alone.</p>
          <ul className="points">
            <li><b>Two settings to turn on.</b> A wallet key, and one network address for each network you choose. Then <code>ensure()</code> gives each person their wallet.</li>
            <li><b>Smart wallets.</b> Each wallet is an account that can follow rules you set.</li>
            <li><b>Network fees paid for users.</b> Your app can cover fees so people never need extra coins.</li>
            <li><b>Spending limits.</b> Set a daily limit, and ask for a fresh check on larger sends.</li>
          </ul>
          <p><Link href="/docs/wallets-quickstart">Send from a wallet in fifteen minutes →</Link> <Link href="/docs/wallets-explained">How wallets work →</Link></p>
          <p className="ka-hint">Wallets use practice networks today, where coins have no real value. Wallets that facilitate Espees transactions arrive when the Espees network&apos;s practice network opens.</p>
        </div>
        <div className="keys" role="img" aria-label="A wallet key in three parts: device, your server and backup. Any two approve a payment.">
          <div className="key"><span className="ka-label">Part 1</span><b>Device</b><span>The user&apos;s phone or browser</span></div>
          <div className="key"><span className="ka-label">Part 2</span><b>Your server</b><span>Locked and stored in your database</span></div>
          <div className="key"><span className="ka-label">Part 3</span><b>Backup</b><span>Locked with a passkey, or saved in a protected file</span></div>
          <div className="keys-rule">Any two approve a payment.</div>
        </div>
      </section>

      <section aria-labelledby="dash-h" data-reveal="in">
        <h2 className="sec" id="dash-h">A hosted dashboard for your projects</h2>
        <p className="sec-lede">Sign in, make a project and copy your key. The dashboard counts usage and manages your plan.</p>
        <div className="dash-mock">
          <MockupCard title="dashboard / overview">
            <div className="dm-stats">
              <div><span className="ka-label">Transactions</span><b>412 / 1,000</b></div>
              <div><span className="ka-label">Keys</span><b>2</b></div>
              <div><span className="ka-label">Plan</span><b>Free</b></div>
              <div><span className="ka-label">Status</span><b>On</b></div>
            </div>
            <div className="dm-chart" aria-hidden="true">{[4,6,5,8,7,9,12,10,14,11,13,16,15,18,14,17,20,19,22,18,21,24,20,23,26,22,25,28,24,27].map((h, i) => <i key={i} style={{ height: `${h * 3}px` }} />)}</div>
          </MockupCard>
        </div>
        <div className="four">
          {[["Projects and keys", "Make a project and get a key. Add more keys any time."], ["Usage", "See this month's wallet transactions at a glance."], ["Plans", "Free to start. Upgrade when you need more."], ["Kill switch", "Stop a project's wallet sends at once if something looks wrong."]].map(([t, d]) => (
            <div className="four-card" key={t}><h3>{t}</h3><p>{d}</p></div>
          ))}
        </div>
        <p><Link href="/docs/dashboard">Read about the dashboard →</Link></p>
      </section>

      <section id="enterprise" aria-labelledby="org-h" data-reveal="in">
        <h2 className="sec" id="org-h">For organizations</h2>
        <p className="sec-lede">Churches, ministries and companies have more people to look after. These parts are for them.</p>
        <div className="four">
          {([
            ["Company sign-in", "Staff sign in with the work account they already have, and their list of people stays up to date. Enterprise add-on.", "/docs/saml"],
            ["Audit trail", "Sign-ins, role changes and wallet sends are written to a record you can read and send to your own monitoring tools. Log drains are in the enterprise add-on.", "/docs/log-drains"],
            ["Security watch", "Notice repeated failed sign-ins, trips that could not be real, and stolen sessions as they happen. Enterprise add-on.", "/docs/security-watch"],
            ["Privacy toolkit", "People can download their user data or ask for their account to be deleted after a waiting time. Included in the core package.", "/docs/privacy"],
          ] as const).map(([t, d, href]) => (
            <Link className="four-card" href={href} key={t}><h3>{t}</h3><p>{d}</p></Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="sec-h" data-reveal="in">
        <h2 className="sec" id="sec-h">Security, in plain words</h2>
        <div className="sec-grid">
          {security.map(([t, d]) => <div key={t}><h3>{t}</h3><p>{d}</p></div>)}
        </div>
        <p><Link href="/docs/security-model">Read the security model →</Link></p>
      </section>

      <section aria-labelledby="plans-h" data-reveal="in">
        <h2 className="sec" id="plans-h">Plans</h2>
        <p className="sec-lede">The library is free. Plans cover wallet transactions on the hosted service.</p>
        <div className="plans">
          <div className="plan">
            <div className="plan-head"><h3>Free</h3></div>
            <p className="price">$0</p>
            <ul className="points"><li>Everything in KingsAuth</li><li>1,000 wallet transactions a month for each project</li><li>Projects, keys and usage in the dashboard</li></ul>
          </div>
          <div className="plan">
            <div className="plan-head"><h3>Pro</h3><Badge kind="quiet">Payments not live yet</Badge></div>
            <p className="price">$29 <span>a month for each project</span></p>
            <ul className="points"><li>1,000 transactions included, then $0.005 each</li><li>Network fees paid for your users</li><li>Let your app send small payments within a limit a person approved once, and let people pay fees in the coin they hold</li></ul>
          </div>
        </div>
      </section>

      <section aria-labelledby="faq-h" data-reveal="in">
        <h2 className="sec" id="faq-h">Questions people ask</h2>
        <div className="faq">
          {faq.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
        </div>
      </section>

      <section aria-labelledby="cta-h" className="cta" data-reveal="in">
        <h2 className="sec" id="cta-h">Add sign-in and wallets to your app today</h2>
        <Cmd />
        <div className="actions">
          <Link className="ka-btn" href="/docs/setup">Get started</Link>
          <Link className="ka-btn ka-btn-secondary" href="/dashboard">Open the dashboard</Link>
        </div>
      </section>

      <footer className="landing-foot">
        <div className="foot-cols">
          <div><h2 className="ka-label">Product</h2><Link href="/#features">Features</Link><Link href="/docs/wallets-explained">Wallets</Link><Link href="/docs/plans">Plans</Link><Link href="/dashboard">Dashboard</Link></div>
          <div><h2 className="ka-label">Docs</h2><Link href="/docs">Introduction</Link><Link href="/docs/setup">Quickstart</Link><Link href="/docs/routes">Routes</Link><Link href="/docs/faq">FAQ</Link></div>
          <div><h2 className="ka-label">Resources</h2><a href="/llms.txt">llms.txt</a><a href={`${GITHUB}/blob/main/CHANGELOG.md`}>Changelog</a><a href={GITHUB}>GitHub</a></div>
          <div><h2 className="ka-label">Legal</h2><Link href="/docs/packages">Licences</Link><Link href="/docs/security-model">Security</Link></div>
        </div>
        <div className="foot-base"><span>KingsAuth</span><VersionBadge version={siteVersion} /></div>
      </footer>
    </main>
  );
}
