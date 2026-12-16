import { NotFoundContent } from "@/components/site/NotFoundContent";

/** A lot or page that doesn't exist, inside the site header and footer. */
export default function NotFound() {
  return (
    <main className="bas-wrap py-16">
      <NotFoundContent />
    </main>
  );
}
