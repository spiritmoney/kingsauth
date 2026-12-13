"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Mark } from "./Mark.tsx";
import { Search } from "./Search.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

export function TopBar() {
  const home = usePathname() === "/";
  const [open, setOpen] = useState(false);
  return (
    <header className="ka-topbar">
      <Link className="ka-logo" href="/" aria-label="kingsauth docs, start">
        <Mark />
        <span className="ka-logo-word">kingsauth</span>
      </Link>
      <Search />
      <nav aria-label="Site">
        <button
          className="menu-button navlink"
          type="button"
          aria-expanded={open}
          aria-controls="nav"
          onClick={() => {
            const next = document.body.classList.toggle("nav-open");
            setOpen(next);
          }}
        >
          menu
        </button>
        <Link href="/" aria-current={home ? "page" : undefined}>docs</Link>
        <a href="/llms.txt">llms.txt</a>
        <ThemeToggle />
      </nav>
    </header>
  );
}
