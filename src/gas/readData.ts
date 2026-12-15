import type {
  ActivityPreference,
  PeerPreference,
  StudentPreferences,
  Activity,
  PreferenceMode,
  PreferenceData,
  ScoringOptions,
} from "../types";
import { DEFAULT_SCORING_OPTIONS } from "../types";

// Import sheet getters from your setupSheets module:
import {
  getActivitiesSheet,
  getPreferencesSheet,
  getUniversalPrefsData,
  getGroupsData,
  getScoringSettingsSheet,
  ID_HEADER,
  IDCOL,
  OVERRIDE_COL,
  STARTER_COLS,
} from "./setupSheets";
import { activityColumnName, peerColumnName } from "./constants";
import { applyGroupPreferences } from "../scheduler/utils/groupPreferences";

/**
 * Reads data from the "Activities" sheet and the "Preferences" sheet,
 * returning them in a structured format for further processing.
 *
 * @returns {{ activities: Activity[], studentPreferences: StudentPreferences[] }}
 */
export function readData(keepEmpty = false): PreferenceData {
  const warnings: string[] = [];
  const warn = (message: string, details?: string[]) => {
    if (details && details.length > 0) {
      console.warn(message, details);
      warnings.push(`${message} ${details.join("; ")}`);
    } else {
      console.warn(message);
      warnings.push(message);
    }
  };
  // --------------------------------------
  // 1. Read and parse data from Activities sheet
  // --------------------------------------
  const activitiesSheet = getActivitiesSheet();
  const activitiesData = activitiesSheet.getDataRange().getValues();
  const activityHeaderRow = activitiesData[0] ?? [];
  const activityHeaderNormalized = activityHeaderRow.map((cell) =>
    typeof cell === "string" ? cell.trim().toLowerCase() : ""
  );
  const expectedActivityHeaders = ["activity", "capacity", "minimum"];
  const activityHeaderMismatches = expectedActivityHeaders
    .map((expected, idx) => {
      const actual = activityHeaderNormalized[idx] ?? "";
      return actual !== expected
        ? `col ${idx + 1}: expected "${expected}", got "${actual || "(blank)"}"`
        : "";
    })
    .filter(Boolean);
  if (activityHeaderMismatches.length > 0) {
    warn(
      "readData: Activities sheet headers do not match expected layout.",
      activityHeaderMismatches
    );
  }

  const activities: Activity[] = [];
  // Skip header row (assumed row 1)
  for (let row = 1; row < activitiesData.length; row++) {
    const [activityName, capacityValue, minSizeValue] = activitiesData[row];

    // If the activity name cell is empty, we assume we've reached the end of data
    if (!activityName) break;

    const capacity = Number(capacityValue) || 0;
    const minSize = Number(minSizeValue) || 0;
    const activity = String(activityName).trim();
    if (!activity) break;
    activities.push({ activity, capacity, minSize });
  }
  const validActivities = new Set(activities.map((a) => a.activity));

  // --------------------------------------
  // 2. Read and parse data from Preferences sheet
  // --------------------------------------
  const preferencesSheet = getPreferencesSheet();
  const prefValues = preferencesSheet.getDataRange().getValues();
  if (prefValues.length === 0) {
    // No data found on Preferences sheet
    return {
      activities,
      studentPreferences: [],
      preferenceMode: "activities-and-peers",
      scoringOptions: DEFAULT_SCORING_OPTIONS,
      warnings,
    };
  }

  // We’ll use the first row as column headers
  const headers = prefValues[0];
  const normalizedHeaders = headers.map((cell) =>
    typeof cell === "string" ? cell.trim() : ""
  );
  const headerIndex = new Map<string, number>();
  normalizedHeaders.forEach((cell, idx) => {
    if (cell) {
      headerIndex.set(cell.toLowerCase(), idx);
    }
  });

  const expectedHeaderMismatches = STARTER_COLS.map((expected, idx) => {
    const actual = normalizedHeaders[idx] ?? "";
    return actual.toLowerCase() !== expected.toLowerCase()
      ? `col ${idx + 1}: expected "${expected}", got "${actual || "(blank)"}"`
      : "";
  }).filter(Boolean);

  if (expectedHeaderMismatches.length > 0) {
    warn(
      "readData: Preferences sheet headers do not match expected layout.",
      expectedHeaderMismatches
    );
  }

  const idColumnIndex = headerIndex.get(IDCOL.toLowerCase());
  if (idColumnIndex === undefined) {
    throw new Error(
      `readData: Missing required "${IDCOL}" header in Preferences sheet.`
    );
  }
  const overrideColumnIndex = headerIndex.get(OVERRIDE_COL.toLowerCase());
  if (overrideColumnIndex === undefined) {
    warn(
      `readData: "${OVERRIDE_COL}" column not found; override values will be ignored.`
    );
  }
  const preferenceStartIndex = (() => {
    const activityPrefix = activityColumnName.toLowerCase();
    const peerPrefix = peerColumnName.toLowerCase();
    const preferenceHeaderPattern = /^(activity\s*(preference)?|peer)\s*\d+/i;
    const idx = normalizedHeaders.findIndex((cell, index) => {
      if (!cell) return false;
      if (index < STARTER_COLS.length) return false;
      const value = cell.toLowerCase();
      if (preferenceHeaderPattern.test(value)) {
        return true;
      }
      return (
        (value.startsWith(activityPrefix) ||
          value.startsWith(peerPrefix)) &&
        /\d/.test(value)
      );
    });
    if (idx === -1) {
      warn(
        "readData: Could not locate Activity/Peer preference columns by header; falling back to default starter column count."
      );
      return STARTER_COLS.length;
    }
    warn(
      `readData: using preference columns starting at col ${idx + 1} (${normalizedHeaders[idx]})`
    );
    return idx;
  })();

  let studentPreferences: StudentPreferences[] = [];
  const manuallyPlaced = new Set<string>();
  let sawActivityPreferenceColumn = false;
  let invalidPeerCount = 0;
  let invalidActivityCount = 0;
  const invalidPeers = new Set<string>();
  const invalidActivities = new Set<string>();
  const invalidPeerDetails: string[] = [];
  const invalidActivityDetails: string[] = [];
  const peerMetaByStudent = new Map<
    string,
    { peer: string; row: number; col: number; header: string }[]
  >();

  // Start reading from row 2 (index = 1)
  for (let row = 1; row < prefValues.length; row++) {
    const thisRow = prefValues[row];
    const identifier = thisRow[idColumnIndex];

    if (!identifier) {
      // Reached an empty row—assume end of data
      break;
    }
    const identifierValue = String(identifier).trim();

    const override =
      overrideColumnIndex === undefined
        ? null
        : thisRow[overrideColumnIndex]; // this is the "override" column which will just force the student into this activity
    const overrideValue =
      override === null || override === undefined
        ? null
        : String(override).trim();

    // Initialize preference arrays
    const activityPrefs: ActivityPreference[] = [];
    const peerPrefs: PeerPreference[] = [];

    // We skip header columns with ID, assignment, etc
    let colIndex = preferenceStartIndex;

    while (colIndex < thisRow.length - 1) {
      // Column headers should align with either "Activity Preference #"
      // or "Peer #", followed by a "wght" column. For example:
      //  columns: [ <identifier>, <activity_col>, <override_col>,
      //             "Activity Preference 1", "wght",
      //             "Activity Preference 2", "wght",
      //             "Peer 1", "wght",
      //             "Peer 2", "wght", ... ]

      const nameHeader = headers[colIndex];
      // Next column should be the weight, but confirm length
      if (colIndex + 1 >= thisRow.length) break;

      const preferenceName = thisRow[colIndex];
      const weightValue = thisRow[colIndex + 1];
      const weight = Number(weightValue) || 0;
      const headerLabel =
        typeof nameHeader === "string" ? nameHeader.trim() : "";
      const preferenceValue =
        preferenceName === null || preferenceName === undefined
          ? ""
          : typeof preferenceName === "string"
            ? preferenceName.trim()
            : String(preferenceName).trim();

      // If there's a blank name, no need to push an empty preference
      if (!preferenceValue) {
        colIndex += 2;
        continue;
      }

      // Distinguish between an "Activity" vs. "Peer" based on header or naming convention
      if (
        typeof nameHeader === "string" &&
        nameHeader.toLowerCase().includes("peer") &&
        preferenceValue
      ) {
        // It's a peer preference
        peerPrefs.push({ peer: preferenceValue, weight });
        const metaList = peerMetaByStudent.get(identifierValue) ?? [];
        metaList.push({
          peer: preferenceValue,
          row: row + 1,
          col: colIndex + 1,
          header: headerLabel,
        });
        peerMetaByStudent.set(identifierValue, metaList);
      } else if (preferenceName) {
        // Otherwise, treat it as an activity preference
        sawActivityPreferenceColumn = true;
        if (!validActivities.has(preferenceValue)) {
          invalidActivityCount += 1;
          invalidActivities.add(preferenceValue);
          invalidActivityDetails.push(
            `row ${row + 1}, col ${colIndex + 1} (${headerLabel || "?"}): "${preferenceValue}"`
          );
        } else {
          activityPrefs.push({
            activity: preferenceValue,
            weight,
            rank: activityPrefs.length + 1,
          });
        }
      }

      colIndex += 2; // Move to the next preference pair
    }

    if (overrideValue && validActivities.has(overrideValue)) {
      // Placed by hand: keep their real preferences (so scores are real) and
      // pin them; every search treats the pin as a hard rule.
      manuallyPlaced.add(identifierValue);
      studentPreferences.push({
        identifier: identifierValue,
        activity: activityPrefs,
        peer: peerPrefs,
        fixed: overrideValue,
      });
    } else {
      if (overrideValue) {
        warn(`readData: override "${overrideValue}" for ${identifierValue} is not an activity; ignored.`);
      }
      studentPreferences.push({
        identifier: identifierValue,
        activity: activityPrefs,
        peer: peerPrefs,
      });
    }
  }

  const preferenceMode: PreferenceMode = sawActivityPreferenceColumn
    ? "activities-and-peers"
    : "peer-only";

  const allIdentifiers = new Set(studentPreferences.map((s) => s.identifier));
  if (!keepEmpty) {
    studentPreferences = studentPreferences.filter(
      (student) => student.activity.length > 0 || student.peer.length > 0
    );
  }

  // Now since we may have removed students, we may have preferences for non-existent peers.
  // Let's remove them...
  const validIdentifiers = new Set(studentPreferences.map((s) => s.identifier));
  for (let student of studentPreferences) {
    const metaList = peerMetaByStudent.get(student.identifier) ?? [];
    const nextPeers: PeerPreference[] = [];
    for (let i = 0; i < student.peer.length; i++) {
      const pref = student.peer[i];
      const isValid = validIdentifiers.has(pref.peer);
      if (!isValid && pref.peer) {
        invalidPeerCount += 1;
        invalidPeers.add(String(pref.peer));
        const meta = metaList[i];
        if (meta) {
          invalidPeerDetails.push(
            `row ${meta.row}, col ${meta.col} (${meta.header || "?"}): "${meta.peer}"`
          );
        }
      } else {
        nextPeers.push(pref);
      }
    }
    student.peer = nextPeers;
  }
  for (let student of studentPreferences) {
    const originalLength = student.activity.length;
    student.activity = student.activity.filter((a) => {
      const isValid = validActivities.has(a.activity);
      if (!isValid && a.activity) {
        invalidActivities.add(String(a.activity));
      }
      return isValid;
    });
    invalidActivityCount += originalLength - student.activity.length;
  }

  if (invalidPeerCount > 0 || invalidActivityCount > 0) {
    const maxList = 25;
    const peerList = Array.from(invalidPeers);
    const activityList = Array.from(invalidActivities);
    warn(
      `readData: removed ${invalidPeerCount} invalid peer preferences and ${invalidActivityCount} invalid activity preferences`
    );
    if (invalidPeerCount > 0) {
      warn(
        `readData: invalid peers (${peerList.length} unique)`,
        [
          ...peerList.slice(0, maxList),
          peerList.length > maxList ? `(+${peerList.length - maxList} more)` : "",
        ].filter(Boolean)
      );
      if (invalidPeerDetails.length > 0) {
        warn(
          "readData: invalid peers (examples)",
          invalidPeerDetails.slice(0, maxList)
        );
      }
    }
    if (invalidActivityCount > 0) {
      warn(
        `readData: invalid activities (${activityList.length} unique)`,
        [
          ...activityList.slice(0, maxList),
          activityList.length > maxList
            ? `(+${activityList.length - maxList} more)`
            : "",
        ].filter(Boolean)
      );
      if (invalidActivityDetails.length > 0) {
        warn(
          "readData: invalid activities (examples)",
          invalidActivityDetails.slice(0, maxList)
        );
      }
    }
  }

  // Universal + group preferences. Applied after empty students are dropped,
  // so a group never pulls in a student who hasn't responded.
  const { memberships, groupPreferences } = getGroupsData(warnings);
  if (preferenceMode !== "peer-only") {
    const universalPreferences = getUniversalPrefsData(warnings);
    const unknownGroupActivities = [
      ...new Set(
        groupPreferences
          .map((p) => p.activity)
          .filter((a) => !activities.some((act) => act.activity === a))
      ),
    ];
    if (unknownGroupActivities.length) {
      warn(
        "Group Preferences: activities not on the Activities sheet (rows skipped)",
        unknownGroupActivities
      );
    }
    const knownGroupPreferences = groupPreferences.filter(
      (p) => !unknownGroupActivities.includes(p.activity)
    );
    const unknownMembers = [
      ...new Set(
        memberships
          .map((m) => m.student)
          .filter((name) => !allIdentifiers.has(name))
      ),
    ];
    if (unknownMembers.length) {
      warn(
        `Groups: ${unknownMembers.length} name(s) not found in Preferences`,
        unknownMembers.slice(0, 10)
      );
    }
    const definedGroups = new Set(knownGroupPreferences.map((p) => p.group));
    const undefinedGroups = [
      ...new Set(
        memberships.map((m) => m.group).filter((g) => !definedGroups.has(g))
      ),
    ];
    if (undefinedGroups.length) {
      warn("Groups: groups with no rows in Group Preferences", undefinedGroups);
    }
    const applied = applyGroupPreferences({
      students: studentPreferences,
      universal: universalPreferences,
      memberships,
      groupPreferences: knownGroupPreferences,
      manuallyPlaced,
    });
    studentPreferences = applied.students;
    applied.warnings.forEach((w) => warn(w));
    // A hand placement beats a group's "never" for that activity: score it as
    // neutral rather than as a forbidden placement.
    for (const s of studentPreferences) {
      if (!s.fixed) continue;
      const pref = s.activity.find((a) => a.activity === s.fixed);
      if (pref && Number(pref.weight) <= -10000) pref.weight = 0;
    }
  } else if (groupPreferences.length) {
    warn(
      "Group Preferences are ignored in peer-only mode (there are no activity preferences)."
    );
  }

  const scoringOptions = readScoringSettings();

  return {
    activities,
    studentPreferences,
    preferenceMode,
    scoringOptions,
    warnings,
  };
}

function readScoringSettings(): ScoringOptions {
  const sheet = getScoringSettingsSheet();
  const data = sheet.getDataRange().getValues();
  const map = new Map<string, string>();
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const key = row[0];
    const value = row[1];
    if (key) {
      map.set(String(key), String(value));
    }
  }

  const toNumber = (key: keyof ScoringOptions): number => {
    const raw = map.get(key);
    if (raw === undefined || raw === "") {
      return DEFAULT_SCORING_OPTIONS[key];
    }
    const parsed = Number(raw);
    return isNaN(parsed) ? DEFAULT_SCORING_OPTIONS[key] : parsed;
  };

  // Log it if we have an unexpected key
  for (let key of map.keys()) {
    if (!(key in DEFAULT_SCORING_OPTIONS)) {
      console.log(`Warning: Unrecognized scoring option key "${key}"`);
    }
  }

  // Build return value with all default keys, overriding with spreadsheet values
  const returnValue: ScoringOptions = {
    ...DEFAULT_SCORING_OPTIONS,
  };
  for (let key of Object.keys(DEFAULT_SCORING_OPTIONS) as (keyof ScoringOptions)[]) {
    returnValue[key] = toNumber(key);
  }
  return returnValue;
}
