/**
 * The limit a customer picked on the plans page, carried to the access page in the URL:
 * `?plan=<preset id>` or `?limit=<whole US dollars>`. No imports, so client components can use it.
 */
export type LimitChoice = { planId: number } | { limitUsd: number };

export function parseLimitChoice(params: {
  plan?: string | string[];
  limit?: string | string[];
}): LimitChoice | null {
  const planId = Number(params.plan);
  if (Number.isSafeInteger(planId) && planId > 0) return { planId };
  const limitUsd = Number(params.limit);
  if (Number.isSafeInteger(limitUsd) && limitUsd > 0) return { limitUsd };
  return null;
}

export function limitChoiceQuery(choice: LimitChoice): string {
  return "planId" in choice ? `plan=${choice.planId}` : `limit=${choice.limitUsd}`;
}
