import { EmptyState } from "@/components/ds";
import { ButtonLink } from "@/components/ui";

export default function NotFound() {
  return <EmptyState title="Page not found" text="It may have been moved, or you may not be on the team." action={<ButtonLink href="/dashboard">Back to projects</ButtonLink>} />;
}
