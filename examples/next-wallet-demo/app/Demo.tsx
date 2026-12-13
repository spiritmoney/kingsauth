"use client";
// The whole demo, one screen after another on a phone: sign in, pick a test network, make a
// wallet, fund it from a faucet, send, and recover on a "new device".
//
// What talks to KingsAuth: `createClient` from kingsauth/client. It runs the device's part of
// each wallet key in this browser (from /wallet.wasm), and asks the server for the app's part.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient, indexedDBStorage, KingsAuthError, type WalletStorage } from "kingsauth/client";

interface Chain { key: string; name: string; symbol: string; explorer: string; faucets: { label: string; url: string }[]; smart: boolean }
interface Wallet { chain: string; address: string; account?: string; backupKind?: string; explorerUrl?: string }
interface Sent { hash?: string; explorerUrl?: string; userOpHash?: string; transactionId: string }

// A "device" is a name for where this browser keeps the device piece of a wallet key. Choosing
// "a new device" starts a fresh name, so the old piece is not found, as on a new phone.
const DEVICE_KEY = "demo.device";
const deviceNumber = () => Number(localStorage.getItem(DEVICE_KEY) ?? "1");
function deviceStorage(n: number): WalletStorage {
  const inner = indexedDBStorage();
  const p = (k: string) => `device${n}:${k}`;
  return { get: (k) => inner.get(p(k)), set: (k, v) => inner.set(p(k), v), delete: (k) => inner.delete(p(k)) };
}

const short = (a: string) => `${a.slice(0, 8)}...${a.slice(-6)}`;
const message = (e: unknown) => (e instanceof KingsAuthError ? e.message : (e as Error)?.message ?? "Something went wrong.");
const download = (name: string, text: string) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

export function Demo() {
  const [device, setDevice] = useState(1);
  const client = useMemo(() => {
    if (typeof window === "undefined") return null;
    return createClient({ baseURL: location.origin, walletWasm: "/wallet.wasm", storage: deviceStorage(device) });
  }, [device]);
  useEffect(() => setDevice(deviceNumber()), []);

  const [user, setUser] = useState<{ email: string } | null | undefined>(undefined);
  const [chains, setChains] = useState<Chain[]>([]);
  const [chainKey, setChainKey] = useState("");
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [hasShare, setHasShare] = useState<boolean | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [backup, setBackup] = useState<{ file: string; address: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const chain = chains.find((c) => c.key === chainKey);
  const wallet = wallets.find((w) => w.chain === chainKey);

  // ----- what is signed in, and which networks are offered -----
  useEffect(() => {
    fetch("/api/chains").then((r) => r.json()).then((j) => {
      setChains(j.chains);
      const saved = localStorage.getItem("demo.chain");
      setChainKey(j.chains.find((c: Chain) => c.key === saved)?.key ?? j.chains[0]?.key ?? "");
    }).catch(() => setError("The demo could not load its list of networks."));
    fetch("/api/auth/session").then((r) => r.json()).then((j) => setUser(j.user ? { email: j.user.email } : null)).catch(() => setUser(null));
  }, []);

  const refresh = useCallback(async () => {
    if (!client || !user) return;
    try {
      const { wallets } = await client.wallet.list();
      setWallets(wallets as Wallet[]);
    } catch (e) { setError(message(e)); }
  }, [client, user]);
  useEffect(() => { refresh(); }, [refresh]);

  // The device piece, the balance and the QR code of the chosen wallet.
  useEffect(() => {
    setBalance(null); setHasShare(null); setSent(null);
    if (!client || !wallet) return;
    let live = true;
    client.wallet.hasDeviceShare({ chain: wallet.chain, address: wallet.address }).then((v) => live && setHasShare(v)).catch(() => live && setHasShare(false));
    client.wallet.balance(wallet.chain).then((b) => live && setBalance(b.native)).catch((e) => live && setError(message(e)));
    import("qrcode").then((Q) => Q.toDataURL(wallet.address, { margin: 1, width: 220 })).then((u) => live && setQr(u));
    return () => { live = false; };
  }, [client, wallet?.address, wallet?.chain]);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError(""); setNotice("");
    try { await fn(); } catch (e) { setError(message(e)); } finally { setBusy(""); }
  };

  // ----- sign in: one form that signs in, or makes the account the first time -----
  const signIn = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email")).trim(), password = String(f.get("password"));
    run("signin", async () => {
      const post = (path: string, body: object) => fetch("/api/auth" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      let res = await post("/sign-in/email", { email, password });
      if (res.status === 401) {
        res = await post("/sign-up/email", { email, password });
        if (res.status === 200 && (await res.clone().json()).status === "verification_sent") throw new Error("That email already has an account with a different password.");
        if (res.status === 200 && !(await res.clone().json()).user) throw new Error("That email already has an account with a different password.");
      }
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error?.message ?? "Could not sign in.");
      setUser({ email });
    });
  };
  const signOut = () => run("signout", async () => {
    await fetch("/api/auth/sign-out", { method: "POST" });
    setUser(null); setWallets([]); setBackup(null);
  });

  // ----- make a wallet -----
  const create = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const passphrase = String(new FormData(e.currentTarget).get("passphrase"));
    run("create", async () => {
      const made = await client!.wallet.create({ chain: chainKey, backup: { kind: "file", passphrase } });
      if (made.backupFile) setBackup({ file: JSON.stringify(made.backupFile), address: made.wallet.address });
      await refresh();
      setNotice("Your wallet is ready. Save the backup file below before you do anything else.");
    });
  };

  // ----- send -----
  const [stepUp, setStepUp] = useState(false);
  const send = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const to = String(f.get("to")).trim(), value = String(f.get("amount")).trim();
    run("send", async () => {
      try {
        const r: Sent = await client!.wallet.send({ chain: chainKey, to, value });
        setStepUp(false);
        setSent(r);
        if (r.userOpHash && !r.hash) {
          // A smart account: the bundler puts the operation in a block a little later.
          for (let i = 0; i < 60; i++) {
            await new Promise((x) => setTimeout(x, 3000));
            const tx = ((await client!.wallet.transactions({ chain: chainKey })).transactions as any[]).find((t) => t.id === r.transactionId);
            if (tx?.hash) { setSent({ ...r, hash: tx.hash, explorerUrl: tx.explorerUrl }); break; }
          }
        }
        client!.wallet.balance(chainKey).then((b) => setBalance(b.native)).catch(() => {});
      } catch (err) {
        if (err instanceof KingsAuthError && err.code === "step_up_required") { setStepUp(true); throw new Error("Confirm it is you, then send again."); }
        throw err;
      }
    });
  };
  const confirmPassword = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    run("stepup", async () => {
      const res = await fetch("/api/auth/step-up", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
      if (!res.ok) throw new Error("That password is not right.");
      setStepUp(false);
      setNotice("Confirmed. Send again.");
    });
  };

  // ----- a new device -----
  const newDevice = (n: number) => { localStorage.setItem(DEVICE_KEY, String(n)); setDevice(n); setBackup(null); setSent(null); setNotice(""); setError(""); };
  const recover = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const file = String(f.get("file")).trim(), passphrase = String(f.get("passphrase")), next = String(f.get("next"));
    run("recover", async () => {
      let r;
      try {
        r = await client!.wallet.recover({ chain: chainKey, backup: { kind: "file", file, passphrase }, newBackup: { kind: "file", passphrase: next } });
      } catch (err) {
        if (err instanceof KingsAuthError && err.code === "step_up_required") { setStepUp(true); throw new Error("Confirm it is you with your account password, then recover again."); }
        throw err;
      }
      if (r.backupFile) setBackup({ file: JSON.stringify(r.backupFile), address: r.wallet.address });
      setHasShare(true);
      setNotice("Recovered. The wallet has the same address, and this device can send again. Save the new backup file.");
    });
  };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* the address stays visible */ }
  };
  const fileInput = useRef<HTMLTextAreaElement>(null);

  return (
    <main className="demo">
      <header className="demo-head">
        <a className="ka-logo" href="/"><img src="/ds/logos/kingsauth-mark-white.svg" alt="" width="20" height="20" className="logo-dark" /><img src="/ds/logos/kingsauth-mark-black.svg" alt="" width="20" height="20" className="logo-light" /><span className="ka-logo-word">KingsAuth</span></a>
        <span className="ka-badge">Test networks only</span>
        {user ? <button className="ka-btn ka-btn-ghost ka-btn-sm" type="button" onClick={signOut} id="sign-out">Sign out</button> : null}
      </header>

      <h1 className="demo-title">Wallet demo</h1>
      <p className="demo-lede">Make a wallet on a test network, add free test coins, and send some. Nothing here is worth anything.</p>

      {error ? <div className="ka-callout" data-kind="danger" role="alert" id="error"><span className="ka-callout-title">Problem</span><div className="ka-callout-body">{error}</div></div> : null}
      {notice ? <div className="ka-callout" role="status" id="notice"><span className="ka-callout-title">Done</span><div className="ka-callout-body">{notice}</div></div> : null}

      {user === undefined ? <div className="ka-skeleton skel" aria-busy="true" /> : null}

      {user === null ? (
        <section className="ka-card" aria-labelledby="in-h">
          <h2 className="ka-card-title" id="in-h">1. Sign in</h2>
          <p className="ka-card-text">Use any email and a password. If the email is new, an account is made. This demo sends no email.</p>
          <form className="ka-stack" onSubmit={signIn}>
            <label className="ka-field"><span className="ka-label">Email</span><input className="ka-input" name="email" type="email" autoComplete="email" required placeholder="you@example.com" /></label>
            <label className="ka-field"><span className="ka-label">Password</span><input className="ka-input" name="password" type="password" autoComplete="current-password" minLength={8} required /><span className="ka-hint">At least 8 characters.</span></label>
            <button className="ka-btn ka-btn-block" type="submit" disabled={!!busy}>{busy === "signin" ? "Signing in" : "Continue"}</button>
          </form>
        </section>
      ) : null}

      {user ? (
        <>
          <p className="demo-who" id="who">Signed in as <strong>{user.email}</strong></p>

          <section className="ka-card" aria-labelledby="net-h">
            <h2 className="ka-card-title" id="net-h">2. Pick a test network</h2>
            <label className="ka-field"><span className="ka-label">Network</span>
              <select className="ka-input" id="network" value={chainKey} onChange={(e) => { setChainKey(e.target.value); localStorage.setItem("demo.chain", e.target.value); setError(""); setNotice(""); }}>
                {chains.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
              </select>
            </label>
          </section>

          {stepUp ? (
            <section className="ka-card" aria-labelledby="su-h">
              <h2 className="ka-card-title" id="su-h">Confirm it is you</h2>
              <form className="ka-stack" onSubmit={confirmPassword}>
                <label className="ka-field"><span className="ka-label">Your account password</span><input className="ka-input" name="password" type="password" autoComplete="current-password" required /></label>
                <button className="ka-btn ka-btn-block" type="submit" id="confirm" disabled={!!busy}>Confirm it is me</button>
              </form>
            </section>
          ) : null}

          {chain && !wallet ? (
            <section className="ka-card" aria-labelledby="make-h">
              <h2 className="ka-card-title" id="make-h">3. Make a wallet</h2>
              <p className="ka-card-text">Its key is split in three: one piece stays in this browser, one is on the server, and one goes in a backup file only you hold. Any two can send. The passphrase locks the backup file.</p>
              <form className="ka-stack" onSubmit={create}>
                <label className="ka-field"><span className="ka-label">Backup passphrase</span><input className="ka-input" name="passphrase" type="password" autoComplete="new-password" minLength={12} required /><span className="ka-hint">At least 12 characters. Write it down: it cannot be reset.</span></label>
                <button className="ka-btn ka-btn-block" type="submit" id="create" disabled={!!busy}>{busy === "create" ? "Making your wallet" : `Create a wallet on ${chain.name}`}</button>
              </form>
            </section>
          ) : null}

          {chain && wallet ? (
            <>
              <section className="ka-card" aria-labelledby="addr-h">
                <h2 className="ka-card-title" id="addr-h">Your wallet on {chain.name}</h2>
                <div className="addr-row">
                  <code className="addr" id="address">{wallet.address}</code>
                  <button className="ka-btn ka-btn-outline ka-btn-sm" type="button" id="copy" onClick={() => copy(wallet.address)}>{copied ? "Copied" : "Copy"}</button>
                </div>
                {wallet.account === "safe" ? <p className="ka-hint">A smart account. It is created on its first send.</p> : null}
                {qr ? <img className="qr" src={qr} alt={`QR code for ${wallet.address}`} width={220} height={220} id="qr" /> : null}
                <div className="stat-row">
                  <div className="ka-stat"><span className="ka-label">Balance</span><span className="ka-stat-value" id="balance">{balance === null ? "..." : `${balance} ${chain.symbol}`}</span></div>
                  <button className="ka-btn ka-btn-outline ka-btn-sm" type="button" id="refresh" onClick={() => client!.wallet.balance(chainKey).then((b) => setBalance(b.native)).catch((e) => setError(message(e)))}>Refresh</button>
                </div>
                <p className="ka-card-text">Need test coins? Send some to this address from {chain.faucets.map((f, i) => <span key={f.url}>{i ? " or " : ""}<a href={f.url} target="_blank" rel="noreferrer">{f.label}</a></span>)}. They arrive in a minute.</p>
              </section>

              {backup && backup.address === wallet.address ? (
                <section className="ka-card" aria-labelledby="bk-h">
                  <h2 className="ka-card-title" id="bk-h">Save your backup file</h2>
                  <p className="ka-card-text">This file, with your passphrase, is how you get the wallet back if you lose this device. KingsAuth keeps no copy.</p>
                  <button className="ka-btn ka-btn-outline ka-btn-block" type="button" id="download-backup" onClick={() => download(`wallet-backup-${wallet.address.slice(0, 8)}.json`, backup.file)}>Download the backup file</button>
                  <button className="ka-btn ka-btn-ghost ka-btn-block" type="button" id="copy-backup" onClick={() => copy(backup.file)}>Copy it as text</button>
                </section>
              ) : null}

              {hasShare === false ? (
                <section className="ka-card" aria-labelledby="rec-h">
                  <h2 className="ka-card-title" id="rec-h">This device does not hold the wallet's key piece</h2>
                  <p className="ka-card-text">Put the backup file and its passphrase here. The wallet keeps its address, and gets a new device piece and a new backup.</p>
                  <form className="ka-stack" onSubmit={recover}>
                    <label className="ka-field"><span className="ka-label">Backup file (paste its text)</span><textarea className="ka-input" name="file" rows={4} required ref={fileInput} spellCheck={false} /></label>
                    <label className="ka-field"><span className="ka-label">Backup passphrase</span><input className="ka-input" name="passphrase" type="password" autoComplete="off" required /></label>
                    <label className="ka-field"><span className="ka-label">New backup passphrase</span><input className="ka-input" name="next" type="password" autoComplete="new-password" minLength={12} required /></label>
                    <button className="ka-btn ka-btn-block" type="submit" id="recover" disabled={!!busy}>{busy === "recover" ? "Recovering" : "Recover the wallet"}</button>
                  </form>
                </section>
              ) : null}

              {hasShare ? (
                <section className="ka-card" aria-labelledby="send-h">
                  <h2 className="ka-card-title" id="send-h">Send {chain.symbol}</h2>
                  <form className="ka-stack" onSubmit={send}>
                    <label className="ka-field"><span className="ka-label">To (any address)</span><input className="ka-input mono" name="to" required pattern="0x[0-9a-fA-F]{40}" placeholder="0x..." autoComplete="off" spellCheck={false} /></label>
                    <label className="ka-field"><span className="ka-label">Amount ({chain.symbol})</span><input className="ka-input" name="amount" required inputMode="decimal" defaultValue="0.001" autoComplete="off" /></label>
                    <button className="ka-btn ka-btn-block" type="submit" id="send" disabled={!!busy}>{busy === "send" ? "Sending" : "Send"}</button>
                  </form>
                  {sent ? (
                    <div className="ka-callout" role="status" id="sent">
                      <span className="ka-callout-title">Sent</span>
                      <div className="ka-callout-body">
                        {sent.hash ? <>Transaction <code>{short(sent.hash)}</code>. {sent.explorerUrl ? <a href={sent.explorerUrl} target="_blank" rel="noreferrer" id="explorer-link">See it on the explorer</a> : null}</> : "Sent. Waiting for the network to include it."}
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}

              <section className="ka-card" aria-labelledby="dev-h">
                <h2 className="ka-card-title" id="dev-h">Try a new device</h2>
                <p className="ka-card-text">This browser keeps your wallet's device piece. To see recovery, pretend this is a new phone. Its piece is set aside, and you get the wallet back with your backup file.</p>
                {device === 1
                  ? <button className="ka-btn ka-btn-outline ka-btn-block" type="button" id="new-device" onClick={() => newDevice(device + 1)}>Pretend this is a new device</button>
                  : <button className="ka-btn ka-btn-outline ka-btn-block" type="button" id="old-device" onClick={() => newDevice(1)}>Go back to the first device</button>}
              </section>
            </>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
