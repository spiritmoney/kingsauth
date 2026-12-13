import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Breadcrumbs, PrevNext, SidebarGroups } from "@/components/ds";
import { PageTools } from "@/components/docs/PageTools";
import { Toc } from "@/components/docs/Toc";
import { GITHUB, nav, ordered, pageByUrl, pages } from "@/lib/content";

type Params = { slug?: string[] };
const urlFor = (slug?: string[]) => (slug?.length ? `/docs/${slug.join("/")}` : "/docs");

export const dynamicParams = false;
export function generateStaticParams(): Params[] {
  return [...pages.values()].map((p) => ({ slug: p.url === "/docs" ? [] : p.url.slice("/docs/".length).split("/") }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const page = pageByUrl.get(urlFor((await params).slug));
  if (!page) return {};
  return { title: page.src === "README.md" ? { absolute: "KingsAuth docs" } : page.title, description: page.summary, alternates: { types: { "text/markdown": `/docs/${page.src}` } } };
}

export default async function DocsPage({ params }: { params: Promise<Params> }) {
  const page = pageByUrl.get(urlFor((await params).slug));
  if (!page) notFound();
  const toc = page.headings.filter((h) => h.depth === 2).map((h) => ({ id: h.id, text: h.text }));
  const md = `/docs/${page.src}`;
  const i = ordered.findIndex((p) => p.src === page.src);
  const prev = i > 0 ? ordered[i - 1] : null;
  const next = i >= 0 && i < ordered.length - 1 ? ordered[i + 1] : null;
  const crumbs = [{ label: "Docs", href: "/docs" }, ...(page.url === "/docs" ? [] : [{ label: page.group }]), ...(page.url === "/docs" ? [] : [{ label: page.title }])];
  const groups = nav.map((g) => ({ title: g.name, items: g.pages.map((s) => ({ label: pages.get(s)!.title, href: pages.get(s)!.url })) }));
  return (
    <div className="layout">
      <aside className="nav desktop-only"><SidebarGroups groups={groups} current={page.url} /></aside>
      <main id="content" tabIndex={-1} className="docs-main">
        <Breadcrumbs items={crumbs} />
        <PageTools markdownPath={md} pageUrl={page.url} editUrl={`${GITHUB}/edit/main/docs/${page.src}`} />
        <article dangerouslySetInnerHTML={{ __html: page.body }} />
        <PrevNext prev={prev && { href: prev.url, title: prev.title }} next={next && { href: next.url, title: next.title }} />
        <footer className="page-foot">
          <a href={md}>View this page as Markdown</a>
          <span aria-hidden="true">/</span>
          <a href="/llms.txt">llms.txt</a>
        </footer>
      </main>
      {toc.length > 1 ? <Toc items={toc} /> : <div />}
    </div>
  );
}
