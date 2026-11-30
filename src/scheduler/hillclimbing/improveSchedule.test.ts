import { describe, it, expect } from "vitest";
import { improveSchedule, improveLeastHappyWithSwaps, improveByMovingCohorts, improveByMovingWholeGroups } from "./improveSchedule";
import type { Schedule, StudentPreferences, Activity } from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import { scoreSchedule, validateSchedule } from "../scoring/scoreSchedule";

describe("improveSchedule", () => {
  const quartetFixture = () => {
    const activities = ["A", "B", "C"].map((activity) => ({ activity, capacity: 4, minSize: 4 }));
    const prefs = Array.from({ length: 8 }, (_, i) => ({
      identifier: `s${i}`,
      activity: [{ activity: "A", weight: 10 }, { activity: "B", weight: i === 0 ? 20 : 10 }, { activity: "C", weight: 30 }],
      peer: [],
    }));
    const schedule = prefs.map((student, i) => ({ student: student.identifier, activity: i < 4 ? "A" : "B" }));
    return { activities, prefs, schedule };
  };

  it("continues to a valid quartet swap after rejecting a better-scoring invalid move", () => {
    const { activities, prefs, schedule } = quartetFixture();
    const snapshot = JSON.stringify(prefs);
    const result = improveLeastHappyWithSwaps(schedule, prefs, activities, DEFAULT_SCORING_OPTIONS);
    expect(result.improved).toBe(true);
    expect(validateSchedule(result.schedule, activities)).toBeNull();
    expect(scoreSchedule(result.schedule, prefs)).toBe(90);
    expect(JSON.stringify(prefs)).toBe(snapshot);
  });

  it("can change the topic of an intact quartet to an unused topic", () => {
    const { activities, prefs, schedule } = quartetFixture();
    const result = improveByMovingWholeGroups(schedule, prefs, activities, DEFAULT_SCORING_OPTIONS);
    expect(result.improved).toBe(true);
    expect(validateSchedule(result.schedule, activities)).toBeNull();
    expect(scoreSchedule(result.schedule, prefs)).toBe(160);
    expect(new Set(result.schedule.filter(s => s.activity === "C").map(s => s.student))).toEqual(new Set(["s0", "s1", "s2", "s3"]));
  });

  it("does not get trapped in its original topics when improving exact-size groups", () => {
    const { activities, prefs, schedule } = quartetFixture();
    const result = improveSchedule(schedule, prefs, activities);
    expect(validateSchedule(result, activities)).toBeNull();
    expect(scoreSchedule(result, prefs)).toBeGreaterThanOrEqual(160);
    expect(result).toHaveLength(schedule.length);
  });

  it("finds the actual top choice for cohorts without depending on column order", () => {
    const { activities, prefs, schedule } = quartetFixture();
    const cohortPrefs: StudentPreferences[] = prefs.map((student, i) => ({
      ...student,
      peer: i < 4 ? [{ peer: `s${(i + 1) % 4}`, weight: 12 }] : [],
    }));
    const result = improveByMovingCohorts(schedule, cohortPrefs, activities, DEFAULT_SCORING_OPTIONS);
    expect(result.improved).toBe(true);
    expect(validateSchedule(result.schedule, activities)).toBeNull();
    expect(result.schedule.filter(s => s.activity === "C")).toHaveLength(4);
  });

  it("rejects cohort moves that split exact-size groups", () => {
    const { activities, prefs, schedule } = quartetFixture();
    const cohortPrefs: StudentPreferences[] = prefs.map((student, i) => ({
      ...student,
      peer: i === 0 ? [{ peer: "s1", weight: 12 }] : [],
    }));
    const result = improveByMovingCohorts(schedule, cohortPrefs, activities, DEFAULT_SCORING_OPTIONS);
    expect(result.improved).toBe(false);
    expect(result.schedule).toEqual(schedule);
  });

  it("swaps between non-full activities when a direct move would violate minimum size", () => {
    const activities = [{ activity: "A", capacity: 3, minSize: 2 }, { activity: "B", capacity: 3, minSize: 2 }];
    const prefs: StudentPreferences[] = Array.from({ length: 4 }, (_, i) => ({
      identifier: `s${i}`, peer: [],
      activity: [{ activity: "A", weight: i === 0 ? 0 : 10 }, { activity: "B", weight: 10 }],
    }));
    const schedule = prefs.map((student, i) => ({ student: student.identifier, activity: i < 2 ? "A" : "B" }));
    const result = improveLeastHappyWithSwaps(schedule, prefs, activities, DEFAULT_SCORING_OPTIONS);
    expect(result.improved).toBe(true);
    expect(validateSchedule(result.schedule, activities)).toBeNull();
    expect(scoreSchedule(result.schedule, prefs)).toBe(40);
  });

  it("should improve the schedule when possible (by activity preference)", () => {
    const schedule: Schedule = [
      { student: "student1", activity: "activity1" },
      { student: "student2", activity: "activity2" },
    ];

    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "student1",
        activity: [{ activity: "activity2", weight: 10 }],
        peer: [],
      },
      {
        identifier: "student2",
        activity: [{ activity: "activity1", weight: 10 }],
        peer: [],
      },
    ];

    const activities: Activity[] = [
      { activity: "activity1", capacity: 1 },
      { activity: "activity2", capacity: 1 },
    ];

    const improvedSchedule = improveSchedule(
      schedule,
      studentPreferences,
      activities
    );

    expect(improvedSchedule).toEqual([
      { student: "student1", activity: "activity2" },
      { student: "student2", activity: "activity1" },
    ]);
  });

  it("should improve the schedule when possible (by peer preference)", () => {
    const schedule: Schedule = [
      { student: "a1", activity: "activity1" },
      { student: "a2", activity: "activity2" },
      { student: "b1", activity: "activity1" },
      { student: "b2", activity: "activity2" },
    ];
    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "a1",
        activity: [
          { activity: "activity1", weight: 5 },
          { activity: "activity2", weight: 4 },
        ],
        peer: [{ peer: "a2", weight: 10 }],
      },
      {
        identifier: "a2",
        activity: [
          { activity: "activity1", weight: 4 },
          { activity: "activity2", weight: 5 },
        ],
        peer: [{ peer: "a1", weight: 10 }],
      },
      {
        identifier: "b1",
        activity: [
          { activity: "activity1", weight: 5 },
          { activity: "activity2", weight: 4 },
        ],
        peer: [{ peer: "b2", weight: 10 }],
      },
      {
        identifier: "b2",
        activity: [
          { activity: "activity1", weight: 4 },
          { activity: "activity2", weight: 5 },
        ],
        peer: [{ peer: "b1", weight: 10 }],
      },
    ];
    const activities: Activity[] = [
      { activity: "activity1", capacity: 2 },
      { activity: "activity2", capacity: 2 },
    ];
    const improvedSchedule = improveSchedule(
      schedule,
      studentPreferences,
      activities
    );
    let a1Activity = improvedSchedule.find((s) => s.student === "a1")?.activity;
    let a2Activity = improvedSchedule.find((s) => s.student === "a2")?.activity;
    let b1Activity = improvedSchedule.find((s) => s.student === "b1")?.activity;
    let b2Activity = improvedSchedule.find((s) => s.student === "b2")?.activity;
    expect(
      a1Activity,
      "Should put peers together who want to be together"
    ).toBe(a2Activity);
    expect(
      b1Activity,
      "Should put peers together who want to be together"
    ).toBe(b2Activity);
    expect(a1Activity, "Should respect limits").not.toBe(b1Activity);
  });

  it("Should honor negative weights", () => {
    const schedule: Schedule = [
      { student: "a1", activity: "activity1" },
      { student: "a2", activity: "activity1" },
      { student: "b1", activity: "activity2" },
      { student: "b2", activity: "activity2" },
    ];
    const activities: Activity[] = [
      { activity: "activity1", capacity: 2 },
      { activity: "activity2", capacity: 2 },
    ];
    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "a1",
        activity: [
          { activity: "activity1", weight: 5 },
          { activity: "activity2", weight: 4 },
        ],
        peer: [{ peer: "a2", weight: -10 }],
      },
      {
        identifier: "a2",
        activity: [
          { activity: "activity1", weight: 4 },
          { activity: "activity2", weight: 5 },
        ],
        peer: [{ peer: "a1", weight: -10 }],
      },
      {
        identifier: "b1",
        activity: [
          { activity: "activity1", weight: 5 },
          { activity: "activity2", weight: 4 },
        ],
        peer: [{ peer: "b2", weight: -10 }],
      },
      {
        identifier: "b2",
        activity: [
          { activity: "activity1", weight: 4 },
          { activity: "activity2", weight: 5 },
        ],
        peer: [{ peer: "b1", weight: -10 }],
      },
    ];
    const improvedSchedule = improveSchedule(
      schedule,
      studentPreferences,
      activities
    );
    let a1Activity = improvedSchedule.find((s) => s.student === "a1")?.activity;
    let a2Activity = improvedSchedule.find((s) => s.student === "a2")?.activity;
    let b1Activity = improvedSchedule.find((s) => s.student === "b1")?.activity;
    let b2Activity = improvedSchedule.find((s) => s.student === "b2")?.activity;
    console.log("kept peers apart?", improvedSchedule);
    expect(a1Activity, "Should keep apart peers w/ negative weights").not.toBe(
      a2Activity
    );
    expect(b1Activity, "Should keep apart peers w/ negative weights").not.toBe(
      b2Activity
    );
  });

  it("should not change the schedule if no improvements are possible", () => {
    const schedule: Schedule = [
      { student: "student1", activity: "activity1" },
      { student: "student2", activity: "activity2" },
    ];

    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "student1",
        activity: [{ activity: "activity2", weight: 10 }],
        peer: [],
      },
      {
        identifier: "student2",
        activity: [{ activity: "activity2", weight: 10 }],
        peer: [],
      },
    ];

    const activities: Activity[] = [
      { activity: "activity1", capacity: 2 },
      { activity: "activity2", capacity: 1 },
    ];

    const improvedSchedule = improveSchedule(
      schedule,
      studentPreferences,
      activities
    );

    expect(improvedSchedule).toEqual(schedule);
  });
});
