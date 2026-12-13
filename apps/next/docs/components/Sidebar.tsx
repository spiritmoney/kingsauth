import Link from "next/link";
import { nav, pages } from "../lib/content.ts";

const two = (n: number) => String(n).padStart(2, "0");

/** The menu: one numbered level of groups, the current page marked. */
export function Sidebar({ current }: { current: string }) {
  return (
    <nav className="nav" id="nav" aria-label="Documentation">
      {nav.map((g, gi) => (
        <div className="nav-group" key={g.name}>
          <h2 className="ka-label">{`${two(gi + 1)} / ${g.name}`}</h2>
          <ul>
            {g.pages.map((p) => (
              <li key={p}>
                <Link href={pages.get(p)!.url} aria-current={p === current ? "page" : undefined}>{pages.get(p)!.title}</Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
