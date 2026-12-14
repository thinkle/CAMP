import { describe, expect, it } from "vitest";
import { applyGroupPreferences, parseGroupMode } from "./groupPreferences";
import { scoreSchedule } from "../scoring/scoreSchedule";
import type { StudentPreferences } from "../../types";

const student = (
  identifier: string,
  activity: [string, number][] = []
): StudentPreferences => ({
  identifier,
  activity: activity.map(([a, weight]) => ({ activity: a, weight })),
  peer: [],
});

const weightOf = (s: StudentPreferences, activity: string) =>
  s.activity.filter((a) => a.activity === activity).map((a) => a.weight);

describe("applyGroupPreferences", () => {
  it("with no groups, matches the old universal-preferences behavior", () => {
    const { students, warnings } = applyGroupPreferences({
      students: [student("A", [["Trip", 50]]), student("B", [["Cooking", 20]])],
      universal: [
        { activity: "Trip", weight: -10000 },
        { activity: "Cooking", weight: 0 },
      ],
      memberships: [],
      groupPreferences: [],
    });
    expect(weightOf(students[0], "Trip")).toEqual([50]);
    expect(weightOf(students[0], "Cooking")).toEqual([0]);
    expect(weightOf(students[1], "Trip")).toEqual([-10000]);
    expect(weightOf(students[1], "Cooking")).toEqual([20]);
    expect(warnings).toEqual([]);
  });

  it("override replaces a requested activity and adds unrequested ones", () => {
    const { students, warnings } = applyGroupPreferences({
      students: [student("A", [["Iceland", 150], ["Cooking", 60]])],
      universal: [{ activity: "Iceland", weight: -10000 }],
      memberships: [{ student: "A", group: "No Off Campus" }],
      groupPreferences: [
        { group: "No Off Campus", activity: "Iceland", weight: -50000, mode: "override" },
        { group: "No Off Campus", activity: "Fishing", weight: -50000, mode: "override" },
      ],
    });
    const a = students[0];
    expect(weightOf(a, "Iceland")).toEqual([-50000]);
    expect(weightOf(a, "Fishing")).toEqual([-50000]);
    expect(weightOf(a, "Cooking")).toEqual([60]);
    expect(warnings.join("\n")).toContain('A asked for "Iceland"');
  });

  it("the scorer actually sees the ban for a requested trip", () => {
    const { students } = applyGroupPreferences({
      students: [student("A", [["Iceland", 150]])],
      universal: [],
      memberships: [{ student: "A", group: "Ban" }],
      groupPreferences: [
        { group: "Ban", activity: "Iceland", weight: -50000, mode: "override" },
      ],
    });
    const activities = [{ activity: "Iceland", capacity: 10 }];
    const score = scoreSchedule(
      [{ student: "A", activity: "Iceland" }],
      students,
      undefined,
      activities as any
    );
    expect(score).toBeLessThan(-40000);
  });

  it("default only fills activities the student didn't list, and beats universal", () => {
    const { students } = applyGroupPreferences({
      students: [student("S", [["Opt-Out", 5]]), student("T")],
      universal: [
        { activity: "Opt-Out", weight: 0 },
        { activity: "Makerspace", weight: 0 },
      ],
      memberships: [
        { student: "S", group: "Seniors" },
        { student: "T", group: "Seniors" },
      ],
      groupPreferences: [
        { group: "Seniors", activity: "Opt-Out", weight: 20, mode: "default" },
      ],
    });
    expect(weightOf(students[0], "Opt-Out")).toEqual([5]);
    expect(weightOf(students[1], "Opt-Out")).toEqual([20]);
    expect(weightOf(students[1], "Makerspace")).toEqual([0]);
  });

  it("multiple groups: override beats default, lowest wins within a mode", () => {
    const { students, warnings } = applyGroupPreferences({
      students: [student("A")],
      universal: [],
      memberships: [
        { student: "A", group: "Seniors" },
        { student: "A", group: "No Overnight" },
        { student: "A", group: "No Off Campus" },
      ],
      groupPreferences: [
        { group: "Seniors", activity: "Maine", weight: 30, mode: "default" },
        { group: "No Overnight", activity: "Maine", weight: -10000, mode: "override" },
        { group: "No Off Campus", activity: "Maine", weight: -50000, mode: "override" },
      ],
    });
    expect(weightOf(students[0], "Maine")).toEqual([-50000]);
    expect(warnings.join("\n")).toContain("Groups disagree");
  });

  it("keeps a manual placement but warns about the conflict", () => {
    const { students, warnings } = applyGroupPreferences({
      students: [student("A", [["Iceland", 1000]])],
      universal: [],
      memberships: [{ student: "A", group: "Ban" }],
      groupPreferences: [
        { group: "Ban", activity: "Iceland", weight: -50000, mode: "override" },
      ],
      manuallyPlaced: new Set(["A"]),
    });
    expect(weightOf(students[0], "Iceland")).toEqual([1000]);
    expect(warnings.join("\n")).toContain("manually placed");
  });

  it("never emits duplicate activities", () => {
    const { students } = applyGroupPreferences({
      students: [student("A", [["X", 10], ["X", 5]])],
      universal: [{ activity: "X", weight: 1 }],
      memberships: [{ student: "A", group: "G" }],
      groupPreferences: [{ group: "G", activity: "X", weight: 2, mode: "default" }],
    });
    expect(weightOf(students[0], "X")).toEqual([10]);
  });

  it("does not mutate its input", () => {
    const input = [student("A", [["Trip", 50]])];
    applyGroupPreferences({
      students: input,
      universal: [],
      memberships: [{ student: "A", group: "Ban" }],
      groupPreferences: [{ group: "Ban", activity: "Trip", weight: -1, mode: "override" }],
    });
    expect(input[0].activity).toEqual([{ activity: "Trip", weight: 50 }]);
  });
});

describe("parseGroupMode", () => {
  it("treats blank as default and rejects unknown text", () => {
    expect(parseGroupMode("")).toBe("default");
    expect(parseGroupMode(" Override ")).toBe("override");
    expect(parseGroupMode("DEFAULT")).toBe("default");
    expect(parseGroupMode("first")).toBeNull();
  });
});
