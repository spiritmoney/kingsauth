import Link from "next/link";

export default function NotFound() {
  return (
    <main className="notfound" id="content" tabIndex={-1}>
      <h1>That page is not here</h1>
      <p>Try the <Link href="/">start</Link>, the <Link href="/docs">docs</Link> or the <Link href="/dashboard">dashboard</Link>.</p>
    </main>
  );
}
