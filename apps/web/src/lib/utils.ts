import { createCn } from "cn/config";

/**
 * Design-system type styles (`text-heading-m`, `text-body-strong`, …) are font sizes, not colours.
 * Without this, class merging would treat them like `text-foreground` and silently drop one of the
 * two. Kept in step with design-tokens.json by utils.test.ts (listed here so the JSON isn't bundled).
 */
export const TYPE_STYLES = [
  "display-l",
  "heading-l",
  "heading-m",
  "heading-s",
  "body-l",
  "body",
  "body-strong",
  "body-s",
  "label",
  "figure-xl",
  "figure-m",
  "data",
];

export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: [...TYPE_STYLES] }] } },
});
