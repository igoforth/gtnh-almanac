import { describe, expect, it } from "vitest";
import { jdkFor } from "../src/jdk.ts";
import {
	channelOf,
	compareVersions,
	lineOf,
	parseVersion,
	slugId,
	versionId,
} from "../src/version.ts";

const id = (label: string) => {
	const version = parseVersion(label);
	if (version === null) throw new Error(`${label} did not parse`);
	return versionId(version);
};

describe("release ids", () => {
	it.each([
		["2.9.3", "2.9.3"],
		["2.5.0-RC1", "2.5.0-rc-1"],
		["2.9.0-RC-1", "2.9.0-rc-1"],
		["2.8.0-rc-1", "2.8.0-rc-1"],
		["2.9.0-beta-3", "2.9.0-beta-3"],
		["2.7.0-RC-3", "2.7.0-rc-3"],
		["2.10.0-beta-1", "2.10.0-beta-1"],
	])("%s → %s", (label, expected) => {
		expect(id(label)).toBe(expected);
	});

	it.each([
		"April fools 2025",
		"2.6.0-beta-1-2",
		"2.2.0.1",
		"daily",
		"2.9.3-pre1",
	])("%s is not a version", (label) => {
		expect(parseVersion(label)).toBeNull();
	});

	it("slugs labels that are not versions", () => {
		expect(slugId("April fools 2025")).toBe("april-fools-2025");
		expect(slugId("  Weird -- Label! ")).toBe("weird-label");
	});
});

describe("version order", () => {
	it("orders numerically, then beta < rc < stable, then by number", () => {
		const expected = [
			"2.4.0",
			"2.4.1",
			"2.5.0-beta-1",
			"2.5.0-rc-1",
			"2.5.0",
			"2.9.0-beta-2",
			"2.9.0-beta-3",
			"2.9.0-rc-1",
			"2.9.0-rc-2",
			"2.9.0",
			"2.9.3",
			"2.10.0-beta-1",
			"2.10.0",
		];
		const shuffled = [...expected].reverse();
		shuffled.push(shuffled.splice(3, 1)[0] as string);
		const sorted = shuffled
			.map((label) => parseVersion(label))
			.flatMap((v) => (v === null ? [] : [v]))
			.sort(compareVersions)
			.map(versionId);
		expect(sorted).toEqual(expected);
	});
});

describe("channel and line", () => {
	it("takes the channel from the version string, not the site title", () => {
		const v = parseVersion("2.4.1");
		expect(v && channelOf(v)).toBe("stable");
		const rc = parseVersion("2.9.0-RC-1");
		expect(rc && channelOf(rc)).toBe("beta");
		expect(rc && lineOf(rc)).toBe("2.9");
	});
});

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
