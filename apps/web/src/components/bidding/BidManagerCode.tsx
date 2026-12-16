"use client";

import { useState } from "react";

/** The login code behind "Show code" (C9): only on the customer's own account page. */
export function BidManagerCode({ code, show, hide }: { code: string; show: string; hide: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {visible && (
        <span className="rounded-md bg-surface-sunken px-3 py-2 font-mono text-[18px] tracking-[.08em] select-all">
          {code}
        </span>
      )}
      <button
        type="button"
        aria-expanded={visible}
        onClick={() => setVisible(!visible)}
        className="bas-btn bas-btn--ghost bas-btn--sm"
      >
        {visible ? hide : show}
      </button>
    </div>
  );
}
