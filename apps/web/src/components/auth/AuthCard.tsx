import type { ReactNode } from "react";

/**
 * The form column of the "Sign in" and "Create account" screens: the page's heading, one line
 * under it (often a link to the other screen), then the form. Sits inside AuthShell.
 */
export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="m-0 mb-1.5 font-display text-[30px] leading-9 font-bold tracking-[-0.015em]">
          {title}
        </h1>
        {description && <p className="m-0 text-ink-muted">{description}</p>}
      </div>
      {children}
    </div>
  );
}
