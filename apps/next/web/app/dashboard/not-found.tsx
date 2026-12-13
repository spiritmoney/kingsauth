import { ButtonLink } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="card">
      <h1>Project not found</h1>
      <p>It may have been deleted, or you may not be on its team.</p>
      <ButtonLink href="/dashboard">Back to projects</ButtonLink>
    </div>
  );
}
