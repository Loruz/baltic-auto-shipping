import type { ReactNode } from "react";

/** The full-width primary button that ends each sign-in style form (design system "Button"). */
export function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <button type="submit" className="bas-btn bas-btn--primary bas-btn--block" disabled={pending}>
      {children}
    </button>
  );
}
