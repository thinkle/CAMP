import { describe, test, expect } from "vitest";
import {
  validateActivityTypes,
  validateActivityReferences,
  validatePeerReferences,
  validateCapacity,
  validateWeights,
  validateData,
} from "./validateData";
import type { Activity, StudentPreferences } from "../../types";

describe("validateActivityTypes", () => {
  test("should detect type mismatch between activities and preferences", () => {
    const activities: any[] = [
      { activity: 201, capacity: 10 }, // number
      { activity: 202, capacity: 10 },
    ];

    const studentPreferences: any[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "201", weight: 10 }, // string
          { activity: "202", weight: 5 },
        ],
        peer: [],
      },
    ];

    const warnings = validateActivityTypes(activities, studentPreferences);
    expect(warnings.length).toBe(1);
    expect(warnings[0].type).toBe("type-mismatch");
    expect(warnings[0].severity).toBe("error");
    expect(warnings[0].message).toContain("number");
    expect(warnings[0].message).toContain("string");
  });

  test("should not warn when types match", () => {
    const activities: Activity[] = [
      { activity: "201", capacity: 10 },
      { activity: "202", capacity: 10 },
    ];

    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "201", weight: 10 },
          { activity: "202", weight: 5 },
        ],
        peer: [],
      },
    ];

    const warnings = validateActivityTypes(activities, studentPreferences);
    expect(warnings.length).toBe(0);
  });
});

describe("validateActivityReferences", () => {
  test("should detect unknown activity references", () => {
    const activities: Activity[] = [
      { activity: "201", capacity: 10 },
      { activity: "202", capacity: 10 },
    ];

    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "201", weight: 10 },
          { activity: "999", weight: 5 }, // doesn't exist!
        ],
        peer: [],
      },
    ];

    const warnings = validateActivityReferences(activities, studentPreferences);
    expect(warnings.length).toBe(1);
    expect(warnings[0].type).toBe("unknown-activity");
    expect(warnings[0].severity).toBe("error");
    expect(warnings[0].details.unknownActivities).toContain("999");
  });

  test("should not warn when all activities exist", () => {
    const activities: Activity[] = [
      { activity: "201", capacity: 10 },
      { activity: "202", capacity: 10 },
    ];

    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "201", weight: 10 },
          { activity: "202", weight: 5 },
        ],
        peer: [],
      },
    ];

    const warnings = validateActivityReferences(activities, studentPreferences);
    expect(warnings.length).toBe(0);
  });
});

describe("validatePeerReferences", () => {
  test("should detect unknown peer references", () => {
    const studentPreferences: StudentPreferences[] = [
      {
        identifier: "Student1",
        activity: [],
        peer: [
          { peer: "Student2", weight: 50 },
          { peer: "NonExistent", weight: 30 }, // doesn't exist!
        ],
      },
      {
        identifier: "Student2",
        activity: [],
        peer: [],
      },
    ];

    const warnings = validatePeerReferences(studentPreferences);
    expect(warnings.length).toBe(1);
    expect(warnings[0].type).toBe("unknown-peer");
    expect(warnings[0].severity).toBe("warning");
    expect(warnings[0].details.unknownPeers).toContain("NonExistent");
  });
});

describe("validateCapacity", () => {
  test("should detect insufficient capacity", () => {
    const activities: Activity[] = [
      { activity: "201", capacity: 5 },
      { activity: "202", capacity: 5 },
    ];

    const studentPreferences: StudentPreferences[] = Array.from(
      { length: 15 },
      (_, i) => ({
        identifier: `Student${i}`,
        activity: [],
        peer: [],
      })
    );

    const warnings = validateCapacity(activities, studentPreferences);
    expect(warnings.length).toBe(1);
    expect(warnings[0].type).toBe("capacity-insufficient");
    expect(warnings[0].severity).toBe("error");
    expect(warnings[0].details.shortage).toBe(5);
  });
});

describe("validateWeights", () => {
  test("should detect #N/A string weights from spreadsheet errors", () => {
    const studentPreferences: any[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "Art", weight: "#N/A" },
          { activity: "Music", weight: 10 },
        ],
        peer: [
          { peer: "Student2", weight: "#N/A" },
        ],
      },
      {
        identifier: "Student2",
        activity: [
          { activity: "Art", weight: 5 },
        ],
        peer: [],
      },
    ];

    const warnings = validateWeights(studentPreferences);
    expect(warnings.length).toBe(2);

    const activityWarning = warnings.find(w => w.message.includes("activity"));
    expect(activityWarning).toBeDefined();
    expect(activityWarning!.severity).toBe("error");
    expect(activityWarning!.details.count).toBe(1);

    const peerWarning = warnings.find(w => w.message.includes("peer"));
    expect(peerWarning).toBeDefined();
    expect(peerWarning!.severity).toBe("error");
    expect(peerWarning!.details.count).toBe(1);
  });

  test("should detect NaN weights", () => {
    const studentPreferences: any[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "Art", weight: NaN },
        ],
        peer: [],
      },
    ];

    const warnings = validateWeights(studentPreferences);
    expect(warnings.length).toBe(1);
    expect(warnings[0].type).toBe("invalid-weight");
  });

  test("should not warn when all weights are valid numbers", () => {
    const studentPreferences: any[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "Art", weight: 10 },
          { activity: "Music", weight: -100 },
        ],
        peer: [
          { peer: "Student2", weight: 5 },
        ],
      },
    ];

    const warnings = validateWeights(studentPreferences);
    expect(warnings.length).toBe(0);
  });
});

describe("validateData (comprehensive)", () => {
  test("should catch the numeric activity bug", () => {
    // Simulating the real-world bug
    const activities: any[] = [
      { activity: 201, capacity: 10 },
      { activity: 202, capacity: 10 },
    ];

    const studentPreferences: any[] = [
      {
        identifier: "Student1",
        activity: [
          { activity: "201", weight: 10 },
          { activity: "202", weight: 5 },
        ],
        peer: [],
      },
    ];

    const warnings = validateData(activities, studentPreferences);

    // Should detect the type mismatch
    const typeMismatchWarning = warnings.find(
      (w) => w.type === "type-mismatch"
    );
    expect(typeMismatchWarning).toBeDefined();
    expect(typeMismatchWarning!.severity).toBe("error");

    // Should also detect that the activity references don't match
    const unknownActivityWarning = warnings.find(
      (w) => w.type === "unknown-activity"
    );
    expect(unknownActivityWarning).toBeDefined();
    expect(unknownActivityWarning!.severity).toBe("error");
  });
});
