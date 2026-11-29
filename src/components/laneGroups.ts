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

/** Rows a sidebar list renders before offering "Show more"; keeps 10k+-lane repos responsive. */
export const SIDEBAR_PAGE = 200;
/** Rows each "Show more" click adds. */
export const SIDEBAR_PAGE_STEP = 500;

/**
 * The first `limit` items, plus any selected item past the limit so the current selection
 * stays visible. `hidden` counts the items left out.
 */
export function pageWithSelection<T>(
  items: T[],
  limit: number,
  isSelected: (item: T) => boolean,
): { shown: T[]; hidden: number } {
  if (items.length <= limit) return { shown: items, hidden: 0 };
  const shown = items.slice(0, limit);
  for (let i = limit; i < items.length; i++) {
    if (isSelected(items[i])) shown.push(items[i]);
  }
  return { shown, hidden: items.length - shown.length };
}

/**
 * Lanes whose display name or any of their refs contains every whitespace-separated term of
 * `query`, ignoring case. An empty query keeps every lane.
 */
export function filterLanes(lanes: BranchContainer[], query: string): BranchContainer[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return lanes;
  return lanes.filter((lane) => {
    const haystack = [lane.display_name, ...(lane.refs ?? [])].join("\n").toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
}
