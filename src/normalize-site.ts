import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { applySiteShell, type SitePageDefinition } from "./site-shell.js";

const siteRoot = path.resolve(process.env.STITCH_SITE_DIR ?? "site");

const pages: SitePageDefinition[] = [
  { slug: "index", label: "Home", title: "Home" },
  { slug: "about", label: "About", title: "About" },
  { slug: "blog", label: "Blog", title: "Blog" },
  { slug: "contact", label: "Contact", title: "Contact" },
];

const targets = [
  { slug: "design-system", title: "Design System", fileName: "design-system.html" },
  ...pages.map((page) => ({
    slug: page.slug,
    title: page.title,
    fileName: page.slug === "index" ? "index.html" : `${page.slug}.html`,
  })),
];

async function detectCompanyName(): Promise<string> {
  try {
    const siteMap = JSON.parse(
      await readFile(path.join(siteRoot, "site-map.json"), "utf8"),
    ) as { companyName?: unknown };

    if (typeof siteMap.companyName === "string" && siteMap.companyName.trim().length > 0) {
      return siteMap.companyName.trim();
    }
  } catch {}

  return "LiyyouVac";
}

async function main(): Promise<void> {
  const companyName = await detectCompanyName();
  const normalized: string[] = [];

  for (const target of targets) {
    const filePath = path.join(siteRoot, target.fileName);

    try {
      const html = await readFile(filePath, "utf8");
      const nextHtml = applySiteShell(html, {
        companyName,
        currentSlug: target.slug,
        title: `${companyName} | ${target.title}`,
        pages,
      });

      await writeFile(filePath, nextHtml);
      normalized.push(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }

      throw error;
    }
  }

  console.log(`NORMALIZED ${normalized.join(",")}`);
}

await main();
