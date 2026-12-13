import { notFound } from "next/navigation";
import { ProjectPage } from "@/components/dashboard/ProjectView";

const tabs = new Set(["", "keys", "usage", "plan", "team", "settings"]);

export default async function Page({ params }: { params: Promise<{ id: string; tab?: string[] }> }) {
  const { id, tab } = await params;
  if (!/^prj[0-9a-f]+$/.test(id) || (tab?.length ?? 0) > 1 || !tabs.has(tab?.[0] ?? "")) notFound();
  return <ProjectPage id={id} tab={tab?.[0] ?? ""} />;
}
