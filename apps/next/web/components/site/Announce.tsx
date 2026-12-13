"use client";
import { usePathname } from "next/navigation";
import { AnnouncementBar } from "../ds/index.tsx";

/** The announcement bar, on the landing page only. */
export function Announce() {
  if (usePathname() !== "/") return null;
  return <AnnouncementBar href="/docs" linkText="Read the docs →">KingsAuth MVP is here.</AnnouncementBar>;
}
