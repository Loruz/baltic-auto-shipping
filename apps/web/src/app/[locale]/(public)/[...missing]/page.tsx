import { notFound } from "next/navigation";

/**
 * Any address no other page matches. It lands here so the 404 shows inside the site header and
 * footer ((public)/not-found.tsx), not the bare [locale]/not-found.tsx.
 */
export default function MissingPage() {
  notFound();
}
