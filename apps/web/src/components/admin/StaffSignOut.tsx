"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export function StaffSignOut({ label }: { label: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex size-9 items-center justify-center rounded-md text-white/75 hover:bg-white/10 hover:text-white"
      onClick={async () => {
        await authClient.signOut();
        router.push("/admin/sign-in");
      }}
    >
      <LogOut className="size-[18px]" strokeWidth={1.75} aria-hidden />
    </button>
  );
}
