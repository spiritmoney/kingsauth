import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Enhance } from "../../components/Enhance.tsx";
import { Sidebar } from "../../components/Sidebar.tsx";
import { pageByUrl, pages } from "../../lib/content.ts";

type Params = { slug?: string[] };
const urlFor = (slug?: string[]) => (slug?.length ? `/${slug.join("/")}/` : "/");

export const dynamicParams = false;
export function generateStaticParams(): Params[] {
  return [...pages.values()].map((p) => ({ slug: p.url === "/" ? [] : p.url.slice(1, -1).split("/") }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const page = pageByUrl.get(urlFor((await params).slug));
  if (!page) return {};
  return { title: page.src === "README.md" ? { absolute: "KingsAuth docs" } : page.title, description: page.summary, alternates: { types: { "text/markdown": `/${page.src}` } } };
}

const two = (n: number) => String(n).padStart(2, "0");
const features = [
  ["Sign-in", "Email, passkeys, KingsChat and company sign-in."],
  ["Permissions", "Organizations, roles and API keys you define."],
  ["Sessions", "Every device listed, with step-up and revoke."],
  ["Wallets", "Split-key wallets that facilitate Espees transactions."],
];

export default async function DocsPage({ params }: { params: Promise<Params> }) {
  const page = pageByUrl.get(urlFor((await params).slug));
  if (!page) notFound();
  const home = page.src === "README.md";
  const toc = page.headings.filter((h) => h.depth === 2);
  const md = `/${page.src}`;
  return (
    <div className="layout">
      <Sidebar current={page.src} />
      <main id="content" tabIndex={-1}>
        {home ? (
          <>
            <p className="display">Authentication for the kingdom.</p>
            <div className="ka-features" role="list">
              {features.map(([t, d], i) => (
                <div className="ka-cell" role="listitem" key={t}>
                  <span className="ka-cell-num">{two(i + 1)}</span>
                  <span className="ka-cell-title">{t}</span>
                  <span className="ka-cell-text">{d}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        <article dangerouslySetInnerHTML={{ __html: page.body }} />
        <footer className="page-foot">
          <a href={md}>View this page as Markdown</a>
          <span aria-hidden="true">/</span>
          <a href="/llms.txt">llms.txt</a>
        </footer>
      </main>
      {toc.length > 2 ? (
        <nav className="toc" aria-label="On this page">
          <h2 className="ka-label">On this page</h2>
          <ul>{toc.map((h) => <li key={h.id}><a href={`#${h.id}`}>{h.text}</a></li>)}</ul>
        </nav>
      ) : null}
      <Enhance pageKey={page.src} />
    </div>
  );
}
