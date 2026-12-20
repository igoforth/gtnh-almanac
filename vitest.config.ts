import { defineConfig } from "vitest/config";

// Workspace packages resolve to their TypeScript sources through the `source` export condition.
const conditions = ["source", "module", "node", "development|production"];

export default defineConfig({
	resolve: { conditions },
	ssr: { resolve: { conditions, externalConditions: ["source"] } },
	test: {
		include: ["packages/*/tests/**/*.test.ts"],
		exclude: ["**/node_modules/**", "**/*.e2e.test.ts"],
	},
});
