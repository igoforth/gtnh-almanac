import { describe, expect, it } from "vitest";
import { jdkFor } from "../src/jdk.ts";

describe("JDK choice", () => {
	it.each([
		[17, 17],
		[20, 17],
		[21, 21],
		[24, 21],
		[25, 25],
		[26, 25],
		[30, 25],
	])("maxJavaVersion %i → JDK %i", (maxJava, jdk) => {
		expect(jdkFor(maxJava)).toBe(jdk);
	});

	it("has no JDK below 17", () => {
		expect(jdkFor(16)).toBeNull();
	});
});
