/** Weighted category + store picker. */
import type { CategoryConfig, ProjectConfig, StoreConfig } from "../../config/project";
import { buildStoreUrl } from "./urlBuilder";

export interface PickedCategory {
  category: CategoryConfig;
  storeId: string;
  store: StoreConfig;
  suggestedQuery: string;
  sampleUrl: string;
}

export interface PickOptions {
  /** Category ids to skip this time (e.g. the previous video's category). */
  excludeCategoryIds?: string[];
  /** Store ids to skip this time. */
  excludeStoreIds?: string[];
  /** Injectable RNG for deterministic tests. */
  random?: () => number;
}

function pickWeighted<T>(items: T[], weightOf: (item: T) => number, random: () => number): T {
  const total = items.reduce((sum, item) => sum + weightOf(item), 0);
  if (items.length === 0 || total <= 0) {
    throw new Error("No candidates available for weighted selection");
  }
  let roll = random() * total;
  for (const item of items) {
    roll -= weightOf(item);
    if (roll < 0) return item;
  }
  // Floating point fallback: last item.
  return items[items.length - 1] as T;
}

export function pickCategory(
  config: ProjectConfig,
  options: PickOptions = {}
): PickedCategory {
  const random = options.random ?? Math.random;
  const excludedCats = new Set(options.excludeCategoryIds ?? []);
  const excludedStores = new Set(options.excludeStoreIds ?? []);

  const categories = config.categories.filter((c) => !excludedCats.has(c.id));
  if (categories.length === 0) {
    throw new Error(
      `No categories left after exclusions (${[...excludedCats].join(", ") || "none"}). ` +
        `Check project.config.json categories.`
    );
  }

  const category = pickWeighted(categories, (c) => c.weight, random);
  const storeIds = category.stores.filter((id) => !excludedStores.has(id) && config.stores[id]);
  if (storeIds.length === 0) {
    throw new Error(
      `Category "${category.id}" has no usable stores after exclusions. ` +
        `Check project.config.json stores.`
    );
  }
  const storeId = storeIds[Math.floor(random() * storeIds.length)] as string;
  const store = config.stores[storeId] as StoreConfig;

  const suggestedQuery = [category.label, category.querySuffix].filter(Boolean).join(" ").trim();
  const sampleUrl = buildStoreUrl(store, { productName: suggestedQuery });

  return { category, storeId, store, suggestedQuery, sampleUrl };
}

/** Returns the most recent category id (newest record first), if any. */
export function lastCategoryId(categories: string[]): string | undefined {
  // Kept as a tiny helper for callers that want to avoid repeating the last pick.
  return categories.length ? categories[categories.length - 1] : undefined;
}
