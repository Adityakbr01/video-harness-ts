/**
 * Project configuration schema (project.config.json).
 *
 * This is the ONLY place brand/channel/network specifics come from.
 * Nothing brand-specific is hardcoded in src/.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PATHS } from "./paths";

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export const StoreSchema = z.object({
  label: z.string().min(1, "store.label is required"),
  /** Must contain {{query}} and/or {{slug}}. Anything else is passed through. */
  urlTemplate: z
    .string()
    .url("store.urlTemplate must be a valid URL")
    .refine((v) => v.startsWith("http://") || v.startsWith("https://"), {
      message: "store.urlTemplate must start with http:// or https://",
    })
    .refine((v) => v.includes("{{query}}") || v.includes("{{slug}}"), {
      message: "store.urlTemplate must contain {{query}} and/or {{slug}}",
    }),
});

export const CategorySchema = z.object({
  id: z.string().regex(ID_PATTERN, "category.id must be lowercase letters, digits, - or _"),
  label: z.string().min(1, "category.label is required"),
  weight: z.number().positive("category.weight must be > 0"),
  stores: z.array(z.string().min(1)).min(1, "category.stores needs at least one store id"),
  querySuffix: z.string().max(80).optional(),
  avoidTerms: z.array(z.string().min(1)).default([]),
});

export const ChannelSchema = z.object({
  name: z.string().min(1, "channel.name is required"),
  handle: z.string().min(1, "channel.handle is required"),
  niche: z.string().min(1, "channel.niche is required"),
  bioUrl: z.string().url("channel.bioUrl must be a valid URL").optional(),
  /**
   * Bio CTA shown in Shorts descriptions/comments. Shorts links are NOT
   * clickable, so use a code viewers can match on the bio page, e.g.
   * "Full link is in my channel bio — look for {{id}}".
   */
  bioCtaTemplate: z
    .string()
    .min(1, "channel.bioCtaTemplate is required")
    .refine((v) => v.includes("{{id}}") || v.includes("{{handle}}"), {
      message: "channel.bioCtaTemplate must include {{id}} and/or {{handle}}",
    }),
  disclosure: z.string().min(1, "channel.disclosure is required"),
});

export const DefaultsSchema = z.object({
  tags: z.array(z.string().min(1)).default([]),
  language: z.string().min(2).default("en"),
  youtubeCategoryId: z.string().regex(/^\d+$/).default("22"),
  privacyStatus: z.enum(["public", "unlisted", "private"]).default("public"),
  includeAffiliateLinkInDescription: z.boolean().default(true),
});

export const ProjectConfigSchema = z
  .object({
    channel: ChannelSchema,
    defaults: DefaultsSchema.default({
      tags: [],
      language: "en",
      youtubeCategoryId: "22",
      privacyStatus: "public",
      includeAffiliateLinkInDescription: true,
    }),
    categories: z.array(CategorySchema).min(1, "at least one category is required"),
    stores: z.record(z.string().regex(ID_PATTERN), StoreSchema),
  })
  .superRefine((cfg, ctx) => {
    const catIds = new Set<string>();
    for (const cat of cfg.categories) {
      if (catIds.has(cat.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["categories"],
          message: `duplicate category id: ${cat.id}`,
        });
      }
      catIds.add(cat.id);
      for (const storeId of cat.stores) {
        if (!cfg.stores[storeId]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["categories", cat.id, "stores"],
            message: `category "${cat.id}" references unknown store "${storeId}"`,
          });
        }
      }
    }
    if (Object.keys(cfg.stores).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stores"],
        message: "at least one store is required",
      });
    }
  });

export type StoreConfig = z.infer<typeof StoreSchema>;
export type CategoryConfig = z.infer<typeof CategorySchema>;
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;

/** Thrown for user-actionable configuration problems (shown verbatim by MCP tools). */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function formatZodIssues(prefix: string, error: z.ZodError): string {
  const lines = error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
  return `${prefix}:\n${lines.join("\n")}`;
}

export function parseProjectConfig(raw: unknown, source = "project.config.json"): ProjectConfig {
  const parsed = ProjectConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(formatZodIssues(`Invalid ${source}`, parsed.error));
  }
  return parsed.data;
}

/** Load and validate project.config.json from the repo root (or PROJECT_CONFIG path). */
export function loadProjectConfig(): ProjectConfig {
  const filePath = PATHS.projectConfig;
  if (!fs.existsSync(filePath)) {
    throw new ConfigError(
      `Project config not found at ${filePath}.\n` +
        `Copy project.config.example.json to project.config.json and edit it for your channel.`
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    throw new ConfigError(
      `Could not parse ${filePath} as JSON: ${(err as Error).message}\n` +
        `Fix the JSON syntax and run "npm run doctor" to verify.`
    );
  }
  return parseProjectConfig(raw, path.basename(filePath));
}
