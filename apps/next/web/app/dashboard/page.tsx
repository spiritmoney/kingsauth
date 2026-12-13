import { Suspense } from "react";
import { Home } from "@/components/dashboard/Home";

export default function Page() {
  return <Suspense><Home /></Suspense>;
}
