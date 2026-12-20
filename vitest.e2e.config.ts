import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["packages/*/tests/**/*.e2e.test.ts"],
		passWithNoTests: true,
		testTimeout: 0,
	},
});
