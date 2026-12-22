import type { RateTableProblem } from "@bas/pricing";
import { fill } from "@/lib/fill";
import type { AdminMessages } from "./admin-i18n";

/** One problem of an uploaded rate table, worded in the staff member's console language. */
export function rateProblemText(problem: RateTableProblem, t: AdminMessages): string {
  const m = t.rates.csv;
  switch (problem.kind) {
    case "columns":
      return fill(m.columns, { columns: problem.columns.join(", ") });
    case "repeats":
      return fill(m.repeats, { line: problem.line, earlier: problem.earlier });
    case "overlap":
      return fill(m.overlap, { fee: problem.fee, from: problem.from, next: problem.next });
    case "more":
      return fill(m.more, { count: problem.count });
    case "cell": {
      const { issue } = problem;
      let text: string;
      if (issue.code === "invalid") {
        const expected =
          issue.expected.kind === "oneOf"
            ? fill(m.expected.oneOf, { options: issue.expected.options.join(", ") })
            : m.expected[issue.expected.kind];
        text = fill(m.issues.invalid, { value: issue.value, expected });
      } else if (issue.code === "unknownYard") {
        text = fill(m.issues.unknownYard, { auction: issue.auction, yardCode: issue.yardCode });
      } else {
        text = m.issues[issue.code];
      }
      return fill(m.cell, { line: problem.line, column: problem.column, issue: text });
    }
  }
}
