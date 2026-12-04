import type { Metadata } from "next";
import { fontVariables } from "../fonts";
import "../globals.css";

export const metadata: Metadata = {
  title: "Test page · Baltic Auto Shipping",
  robots: { index: false },
};

// Stand-ins for the Stripe checkout and the Ondato ID check (plan §6 "Local and demo environment").
// The pages 404 unless the matching fake provider is selected, so they never exist in production.
export default function FakeLayout({ children }: LayoutProps<"/fake">) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="bg-surface-sunken">
        <p className="bg-warning-soft px-4 py-2 text-center text-body-s text-warning">
          Test page. No real money is charged and no real ID check is made.
        </p>
        <main className="mx-auto max-w-md px-4 py-12">{children}</main>
      </body>
    </html>
  );
}
