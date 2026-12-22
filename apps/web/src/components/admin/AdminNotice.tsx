import { Alert, AlertDescription } from "@/components/ui/alert";
import { fill } from "@/lib/fill";
import { adminI18n } from "@/server/admin-i18n";

/** The ?error= and ?done= codes the admin actions send back (plan §4.6, §5), in the staff's language. */
export async function AdminNotice({ error, done }: { error?: unknown; done?: unknown }) {
  const { t } = await adminI18n();
  const errors: Record<string, string> = t.errors;
  const dones: Record<string, string> = t.done;
  if (typeof error === "string") {
    return (
      <Alert variant="destructive" className="max-w-3xl">
        <AlertDescription>
          {errors[error] ?? fill(t.somethingWrong, { code: error })}
        </AlertDescription>
      </Alert>
    );
  }
  if (typeof done === "string" && dones[done]) {
    return (
      <Alert variant="success" className="max-w-3xl">
        <AlertDescription>{dones[done]}</AlertDescription>
      </Alert>
    );
  }
  return null;
}
