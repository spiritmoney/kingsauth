import { ProjectPage } from "@/components/Project";
import { notFound } from "next/navigation";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^prj[0-9a-f]+$/.test(id)) notFound();
  return <ProjectPage id={id} />;
}
