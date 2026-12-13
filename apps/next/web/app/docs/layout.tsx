import { Search } from "@/components/docs/Search";
import "../docs.css";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="docs">
      <div className="docs-search"><Search /></div>
      {children}
    </div>
  );
}
