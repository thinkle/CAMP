import type { ActivityPreference, StudentPreferences } from "../../types";

/**
 * Group preferences let a spreadsheet say "students in group G get weight W
 * for activity A", without editing each student's row.
 *
 * Two modes:
 *  - "override": replaces the student's own weight for that activity, even if
 *    they requested it (e.g. a conduct hold banning off-campus trips).
 *  - "default": applies only when the student did not list that activity
 *    (e.g. fallback choices for every senior). Universal Preferences are
 *    treated as a default-mode group that every student belongs to.
 *
 * Resolution order for each activity: override > student's own > group
 * default > universal default. Within one mode, if several of a student's
 * groups give the same activity different weights, the lowest weight wins
 * (so a ban can never be cancelled out by another group's bonus) and a
 * warning is reported.
 *
 * The result has at most one entry per activity per student, which the
 * scheduler relies on: scoring and heuristics use the first matching entry.
 */
export type GroupPreferenceMode = "override" | "default";

export type GroupPreference = {
  group: string;
  activity: string;
  weight: number;
  mode: GroupPreferenceMode;
};

export type GroupMembership = {
  student: string;
  group: string;
};

export type ApplyGroupPreferencesInput = {
  students: StudentPreferences[];
  universal: ActivityPreference[];
  memberships: GroupMembership[];
  groupPreferences: GroupPreference[];
  /** Students whose activity was forced by the manual override column. */
  manuallyPlaced?: Set<string>;
};

export type ApplyGroupPreferencesResult = {
  students: StudentPreferences[];
  warnings: string[];
};

const MAX_EXAMPLES = 10;

const summarize = (label: string, items: string[]): string | null => {
  if (items.length === 0) return null;
  const shown = items.slice(0, MAX_EXAMPLES);
  const more =
    items.length > MAX_EXAMPLES ? ` (+${items.length - MAX_EXAMPLES} more)` : "";
  return `${label} (${items.length}): ${shown.join("; ")}${more}`;
};

export const applyGroupPreferences = ({
  students,
  universal,
  memberships,
  groupPreferences,
  manuallyPlaced = new Set(),
}: ApplyGroupPreferencesInput): ApplyGroupPreferencesResult => {
  const warnings: string[] = [];

  const groupsByStudent = new Map<string, string[]>();
  for (const { student, group } of memberships) {
    const list = groupsByStudent.get(student) ?? [];
    if (!list.includes(group)) list.push(group);
    groupsByStudent.set(student, list);
  }

  const prefsByGroup = new Map<string, GroupPreference[]>();
  for (const pref of groupPreferences) {
    const list = prefsByGroup.get(pref.group) ?? [];
    list.push(pref);
    prefsByGroup.set(pref.group, list);
  }

  const overriddenRequests: string[] = [];
  const conflicts: string[] = [];
  const manualConflicts: string[] = [];
  const duplicateOwn: string[] = [];

  const result = students.map((student) => {
    const groups = groupsByStudent.get(student.identifier) ?? [];

    // Collect this student's group weights per mode, lowest weight wins.
    const collect = (mode: GroupPreferenceMode) => {
      const chosen = new Map<string, { weight: number; group: string }>();
      for (const group of groups) {
        for (const pref of prefsByGroup.get(group) ?? []) {
          if (pref.mode !== mode) continue;
          const existing = chosen.get(pref.activity);
          if (!existing) {
            chosen.set(pref.activity, { weight: pref.weight, group });
            continue;
          }
          if (existing.weight !== pref.weight) {
            conflicts.push(
              `${student.identifier}: "${pref.activity}" is ${existing.weight} in ${existing.group} but ${pref.weight} in ${group} (${mode}); using ${Math.min(existing.weight, pref.weight)}`
            );
          }
          if (pref.weight < existing.weight) {
            chosen.set(pref.activity, { weight: pref.weight, group });
          }
        }
      }
      return chosen;
    };
    const overrides = collect("override");
    const defaults = collect("default");

    const activity: ActivityPreference[] = [];
    const seen = new Set<string>();
    const isManual = manuallyPlaced.has(student.identifier);

    for (const own of student.activity) {
      if (seen.has(own.activity)) {
        duplicateOwn.push(`${student.identifier}: "${own.activity}"`);
        continue;
      }
      seen.add(own.activity);
      const override = overrides.get(own.activity);
      if (override && isManual) {
        // A placement typed into the override column is a deliberate human
        // decision: keep it, but make the conflict visible.
        manualConflicts.push(
          `${student.identifier} is manually placed in "${own.activity}", which ${override.group} sets to ${override.weight}; keeping the manual placement`
        );
        activity.push({ ...own });
      } else if (override) {
        if (override.weight !== own.weight) {
          overriddenRequests.push(
            `${student.identifier} asked for "${own.activity}" (${own.weight}); ${override.group} sets it to ${override.weight}`
          );
        }
        activity.push({ activity: own.activity, weight: override.weight });
      } else {
        activity.push({ ...own });
      }
    }

    for (const [name, { weight }] of overrides) {
      if (seen.has(name)) continue;
      seen.add(name);
      activity.push({ activity: name, weight });
    }
    for (const [name, { weight }] of defaults) {
      if (seen.has(name)) continue;
      seen.add(name);
      activity.push({ activity: name, weight });
    }
    for (const pref of universal) {
      if (!pref.activity || seen.has(pref.activity)) continue;
      seen.add(pref.activity);
      activity.push({ ...pref });
    }

    return { ...student, activity };
  });

  for (const line of [
    summarize(
      "Group overrides replaced students' own requests",
      overriddenRequests
    ),
    summarize("Manual placements conflict with group overrides", manualConflicts),
    summarize("Groups disagree about an activity's weight", conflicts),
    summarize(
      "Students listed the same activity more than once; only the first counts",
      duplicateOwn
    ),
  ]) {
    if (line) warnings.push(line);
  }

  return { students: result, warnings };
};

/**
 * Parse a mode cell. Blank means "default" (the same behavior as Universal
 * Preferences). Returns null for anything unrecognized.
 */
export const parseGroupMode = (value: unknown): GroupPreferenceMode | null => {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "" || text === "default") return "default";
  if (text === "override") return "override";
  return null;
};
