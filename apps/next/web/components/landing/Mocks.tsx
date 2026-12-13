import { Badge, Chip, MockupCard } from "../ds";

const Row = ({ a, b }: { a: React.ReactNode; b?: React.ReactNode }) => <div className="ka-mock-row"><span>{a}</span>{b ? <b>{b}</b> : null}</div>;

export const mocks: Record<string, React.ReactNode> = {
  kingschat: (
    <MockupCard title="sign-in">
      <span className="ka-mock-btn fill">Sign in with KingsChat</span>
      <span className="ka-mock-btn">Continue with email</span>
      <span>No new password to remember.</span>
    </MockupCard>
  ),
  email: (
    <MockupCard title="sign-in">
      <span className="ka-mock-field">ada@example.com</span>
      <span className="ka-mock-field">Code: 4 8 2 9 1 6</span>
      <span className="ka-mock-btn fill">Sign in</span>
      <span>Or send me a link instead.</span>
    </MockupCard>
  ),
  passkeys: (
    <MockupCard title="two-step">
      <span className="ka-mock-btn">Use a passkey</span>
      <div className="mock-code"><i>4</i><i>8</i><i>2</i><i>9</i><i /><i /></div>
      <span>Enter the 6-digit code from your app.</span>
    </MockupCard>
  ),
  wallets: (
    <MockupCard title="wallet">
      <Row a="Balance" b="12.50 (practice coin)" />
      <Row a="Network" b="Practice network" />
      <span className="ka-mock-btn fill">Send</span>
    </MockupCard>
  ),
  teams: (
    <MockupCard title="team">
      <div className="mock-chips"><Chip>owner</Chip><Chip>admin</Chip><Chip>editor</Chip><Chip>viewer</Chip></div>
      <Row a="Ada" b="owner" />
      <Row a="Tunde" b="editor" />
    </MockupCard>
  ),
  frameworks: (
    <MockupCard title="frameworks">
      <div className="mock-chips"><Chip>Next.js</Chip><Chip>Express</Chip><Chip>NestJS</Chip><Chip>Hono</Chip><Chip>SvelteKit</Chip><Chip>Nuxt</Chip></div>
      <span>One function on your server: it takes the web request and sends back a response.</span>
    </MockupCard>
  ),
  company: (
    <MockupCard title="company sign-in">
      <div className="mock-chips"><Chip>SAML</Chip><Chip>SCIM</Chip><Chip>OpenID Connect</Chip></div>
      <Row a="Acme Ltd" b="connected" />
      <Row a="People kept up to date" b="248" />
    </MockupCard>
  ),
  watch: (
    <MockupCard title="security watch">
      <Row a="Blocked sign-in" b="Lagos" />
      <Row a="New device" b="Chrome" />
      <Row a="Password changed" b="you" />
    </MockupCard>
  ),
  data: (
    <MockupCard title="your data">
      <span className="ka-mock-btn">Export my data</span>
      <span className="ka-mock-btn">Delete my account</span>
      <span>Removed after a waiting time you choose, so a person can change their mind.</span>
    </MockupCard>
  ),
};
export { Badge };
