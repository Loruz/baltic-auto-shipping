"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function StaffSignOut() {
  const router = useRouter();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="text-white hover:bg-white/10 hover:text-white"
      onClick={async () => {
        await authClient.signOut();
        router.push("/admin/sign-in");
      }}
    >
      <LogOut strokeWidth={1.75} />
      Sign out
    </Button>
  );
}
