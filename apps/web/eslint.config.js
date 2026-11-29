import base from "@bas/config/eslint";
import nextPlugin from "@next/eslint-plugin-next";
import globals from "globals";

export default [
  ...base,
  {
    plugins: { "@next/next": nextPlugin },
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      // `cn` must come from @/lib/utils, which knows the design-system type styles. shadcn's CLI
      // writes `from "cn"` into new components; change it after `shadcn add`.
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "cn", message: 'Import { cn } from "@/lib/utils" instead.' }],
          // Kept from @bas/config/eslint (this rule replaces it rather than merging).
          patterns: ["@bas/web", "@bas/web/*", "@bas/worker", "@bas/worker/*"],
        },
      ],
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
    },
  },
];
