import { BadgeCheck, X } from "lucide-react";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/server/access";
import { fakeKycAction } from "@/server/fake-actions";
import { fakeKycEnabled } from "@/server/providers";

/** The fake ID check (KYC_PROVIDER=fake): decides the session through the KYC webhook path. */
export default async function FakeKycPage({
  params,
  searchParams,
}: PageProps<"/fake/kyc/[sessionId]">) {
  if (!fakeKycEnabled()) notFound();
  const { sessionId } = await params;
  const back = safeNextPath(String((await searchParams).back ?? ""), "/");
  const decide = (
    status: "approved" | "declined",
    label: React.ReactNode,
    variant: "default" | "destructive",
  ) => (
    <form action={fakeKycAction}>
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="back" value={back} />
      <Button variant={variant} className="w-full">
        {label}
      </Button>
    </form>
  );
  return (
    <Card className="[--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle>
          <h1 className="text-heading-m">Identity check</h1>
        </CardTitle>
        <CardDescription>
          In real use the customer photographs an ID document and takes a selfie here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {decide(
          "approved",
          <>
            <BadgeCheck strokeWidth={1.75} /> Approve
          </>,
          "default",
        )}
        {decide(
          "declined",
          <>
            <X strokeWidth={1.75} /> Decline
          </>,
          "destructive",
        )}
      </CardContent>
    </Card>
  );
}
