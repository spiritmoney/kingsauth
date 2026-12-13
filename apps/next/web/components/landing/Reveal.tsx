"use client";
import { useEffect } from "react";

/** Fades sections in as they scroll into view. Does nothing when the reader prefers less motion. */
export function Reveal() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const els = [...document.querySelectorAll<HTMLElement>("[data-reveal]")];
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { (e.target as HTMLElement).dataset.reveal = "in"; io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -8% 0px" });
    for (const el of els) { if (el.getBoundingClientRect().top > innerHeight) { el.dataset.reveal = "out"; io.observe(el); } }
    return () => io.disconnect();
  }, []);
  return null;
}
