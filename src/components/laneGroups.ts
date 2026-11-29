import type { BranchContainer } from "../types/gitmap";

export interface LaneGroup {
  key: string;
  label: string;
  lanes: BranchContainer[];
}

/**
 * Groups sidebar lanes that share a display name (e.g. a long-lived `main` merged into `dev`
 * a hundred times yields a hundred `main` lanes). Lanes named from a SHA fallback are unique by
 * construction but carry no information, so they share one "Unnamed" group. Groups keep the
 * order of their first lane.
 */
export function groupLanesByName(lanes: BranchContainer[]): LaneGroup[] {
  const groups = new Map<string, LaneGroup>();
  for (const lane of lanes) {
    const unnamed = lane.name_source === "Fallback";
    const key = unnamed ? "\u0000unnamed" : lane.display_name;
    let group = groups.get(key);
    if (!group) {
      group = { key, label: unnamed ? "Unnamed branches" : lane.display_name, lanes: [] };
      groups.set(key, group);
    }
    group.lanes.push(lane);
  }
  return [...groups.values()];
}
