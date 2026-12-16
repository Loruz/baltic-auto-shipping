import { Button } from "@/components/ui/button";
import { fakeBidManagerSignInAction } from "@/server/fake-bidmanager-actions";

/** Typing the code by hand, as customers can in the real app. */
export function SignInForm({ next, error }: { next?: string; error?: boolean }) {
  return (
    <form action={fakeBidManagerSignInAction} className="space-y-3">
      <input type="hidden" name="next" value={next ?? ""} />
      <label className="block text-label" htmlFor="code">
        Login code
      </label>
      <input
        id="code"
        name="code"
        required
        autoComplete="off"
        placeholder="7Q4K-M2XD"
        className="h-11 w-full rounded-md border border-line bg-surface px-3 font-mono uppercase"
      />
      {error && <p className="text-body-s text-danger">No customer has this code.</p>}
      <Button className="w-full">Sign in</Button>
    </form>
  );
}
