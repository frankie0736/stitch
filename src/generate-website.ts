import "dotenv/config";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "playwright";

import {
  StitchWorkflow,
  saveJson,
  type DeviceType,
  type ModelId,
  type StitchScreen,
} from "./stitch-workflow.js";
import { applySiteShell, pageFileName, type SitePageDefinition } from "./site-shell.js";

interface PageDefinition extends SitePageDefinition {
  prompt: (context: PromptContext) => string;
}

interface PromptContext {
  companyName: string;
  brief: string;
  designReference: string;
}

const runStamp = new Date().toISOString().replace(/[:.]/g, "-");
const siteRoot = path.resolve(process.env.STITCH_SITE_DIR ?? "site");
const runDir = path.resolve(
  process.env.STITCH_WEBSITE_RUN_DIR ?? path.join("runs", `website-${runStamp}`),
);

const config = {
  briefPath: path.resolve(process.env.STITCH_BRIEF_PATH ?? "docs/about.md"),
  projectTitle:
    process.env.STITCH_WEBSITE_PROJECT_TITLE ?? `Website Foundation ${runStamp}`,
  deviceType: (process.env.STITCH_WEBSITE_DEVICE_TYPE as DeviceType | undefined) ?? "DESKTOP",
  modelId: (process.env.STITCH_WEBSITE_MODEL_ID as ModelId | undefined) ?? "GEMINI_3_1_PRO",
};

function cleanBrief(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }

  return trimmed;
}

function extractCompanyName(brief: string): string {
  const match = brief.match(/##\s+About\s+([^\n]+)/i);
  return match?.[1]?.trim() || "The Company";
}

function requirePrimaryScreen(step: string, screens: StitchScreen[]): StitchScreen {
  const screen = screens[0];
  if (!screen) {
    throw new Error(`${step} did not return a design screen.`);
  }

  return screen;
}

function mergeScreens(primary: StitchScreen, fallback: StitchScreen): StitchScreen {
  return {
    ...fallback,
    ...primary,
    htmlUrl: primary.htmlUrl ?? fallback.htmlUrl,
    imageUrl: primary.imageUrl ?? fallback.imageUrl,
    theme: primary.theme ?? fallback.theme,
    designMd: primary.designMd ?? fallback.designMd,
    raw: {
      ...fallback.raw,
      ...primary.raw,
    },
  };
}

function buildDesignReference(screen: StitchScreen): string {
  if (screen.designMd) {
    return screen.designMd.slice(0, 7_500);
  }

  if (screen.theme) {
    return JSON.stringify(screen.theme, null, 2).slice(0, 4_000);
  }

  return "";
}

function pageDefinitions(): PageDefinition[] {
  return [
    {
      slug: "index",
      label: "Home",
      title: "Home",
      prompt: ({ companyName, brief, designReference }) => `
Create the Home page for ${companyName}, a Chinese OEM/ODM industrial vacuum cleaner manufacturer targeting procurement managers and brand managers in Belt and Road markets.

Use the same design system already established in this project.

Design system reference:
${designReference}

Source brief:
${brief}

Requirements:
- Desktop-first corporate marketing page with a polished industrial B2B feel
- Top navigation with exactly these items: Home, About, Blog, Contact
- Hero focused on OEM/ODM manufacturing credibility
- Trust metrics: 12+ years, 8 production lines, > USD 5M annual procurement buyers
- Capability section covering plastics, copper motors, HEPA, lithium batteries, aluminum alloy
- Quality/compliance section covering CE, CB, UL, RoHS, REACH, Energy Star
- Process or factory workflow section
- Buyer pain points and procurement outcomes section
- Strong RFQ / contact CTA near the end
- Footer with navigation repeated

Avoid generic startup visuals. Make it feel export-ready, technical, and credible.
`.trim(),
    },
    {
      slug: "about",
      label: "About",
      title: "About",
      prompt: ({ companyName, brief, designReference }) => `
Create the About page for ${companyName}.

Use the same design system already established in this project.

Design system reference:
${designReference}

Source brief:
${brief}

Requirements:
- Top navigation with exactly these items: Home, About, Blog, Contact
- Company overview and manufacturing positioning
- 12+ years OEM/ODM story
- 8 production lines and quality control workflow
- Materials and manufacturing methods
- Certifications and compliance credibility
- Section explaining who the typical buyer is and what they care about
- Clear CTA to contact the factory or request an OEM/ODM consultation
- Footer with navigation repeated

This page should feel like a trustworthy supplier profile, not a consumer brand story.
`.trim(),
    },
    {
      slug: "blog",
      label: "Blog",
      title: "Blog",
      prompt: ({ companyName, brief, designReference }) => `
Create the Blog listing page for ${companyName}.

Use the same design system already established in this project.

Design system reference:
${designReference}

Source brief:
${brief}

Requirements:
- Top navigation with exactly these items: Home, About, Blog, Contact
- Editorial blog / insights page for procurement and brand managers
- Featured article plus at least 6 article cards
- Topics should be realistic: OEM/ODM sourcing, HEPA filtration, certification compliance, motor durability, production QA, supplier evaluation
- Include category pills, publish dates, and a CTA for contacting the factory after reading
- Footer with navigation repeated

The tone should be technical and credible, aligned with industrial manufacturing buyers.
`.trim(),
    },
    {
      slug: "contact",
      label: "Contact",
      title: "Contact",
      prompt: ({ companyName, brief, designReference }) => `
Create the Contact page for ${companyName}.

Use the same design system already established in this project.

Design system reference:
${designReference}

Source brief:
${brief}

Requirements:
- Top navigation with exactly these items: Home, About, Blog, Contact
- Procurement-focused contact hero
- RFQ / inquiry form with fields for company, country, annual volume, product interest, compliance requirements, message
- Factory contact cards for email, phone/WhatsApp, manufacturing inquiry
- FAQ block focused on OEM/ODM lead times, certification, MOQ, customization, testing
- CTA framing the next step as supplier evaluation / quotation
- Footer with navigation repeated

Keep the page clean, practical, and conversion-oriented for B2B buyers.
`.trim(),
    },
  ];
}

async function captureFinalPreview(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  htmlPath: string,
  outputPath: string,
): Promise<void> {
  const page = await browser.newPage({
    viewport: {
      width: 1440,
      height: 1100,
    },
  });

  try {
    await page.goto(pathToFileURL(htmlPath).href, {
      waitUntil: "load",
      timeout: 120_000,
    });
    await page.waitForTimeout(1_000);
    await page.screenshot({ path: outputPath, fullPage: true });
  } finally {
    await page.close();
  }
}

async function main(): Promise<void> {
  if (!process.env.STITCH_API_KEY) {
    throw new Error("Missing STITCH_API_KEY in environment.");
  }

  const rawBrief = await readFile(config.briefPath, "utf8");
  const brief = cleanBrief(rawBrief);
  const companyName = extractCompanyName(brief);
  const pages = pageDefinitions();

  await mkdir(runDir, { recursive: true });
  await mkdir(siteRoot, { recursive: true });

  const workflow = new StitchWorkflow();
  const browser = await chromium.launch({ headless: true });

  try {
    await saveJson(path.join(runDir, "brief.json"), {
      companyName,
      briefPath: config.briefPath,
      brief,
    });

    const project = await workflow.createProject(config.projectTitle);
    await saveJson(path.join(runDir, "project.json"), project.raw);

    const designSystemEnvelope = await workflow.generate(
      project.id,
      `
Create a website design system / style guide page for ${companyName}, a Chinese industrial vacuum cleaner OEM/ODM manufacturer.

Use this company brief as the source of truth:
${brief}

Requirements:
- Create a high-fidelity desktop design system page
- Establish the website's visual identity for a premium B2B industrial manufacturer
- Include color palette, typography, spacing, buttons, cards, forms, trust badges, data tables, article cards, CTA treatments
- Include a compact header navigation with exactly these labels: Home, About, Blog, Contact
- The brand should feel industrial, export-ready, technical, and credible for procurement decision-makers
- Avoid consumer e-commerce styling and avoid generic SaaS cliches
      `.trim(),
      config.deviceType,
      config.modelId,
    );
    await saveJson(
      path.join(runDir, "operations-design-system.json"),
      designSystemEnvelope.raw,
    );

    const designSystemSeed = requirePrimaryScreen(
      "design-system",
      designSystemEnvelope.screens,
    );
    const designSystemScreen = mergeScreens(
      await workflow.getScreen(project.id, designSystemSeed.id),
      designSystemSeed,
    );

    const designSystemArtifacts = await workflow.saveScreenArtifacts(
      designSystemScreen,
      path.join(runDir, "design-system"),
      browser,
    );
    const designSystemHtmlPath = path.join(siteRoot, "design-system.html");
    const designSystemPreviewPath = path.join(siteRoot, "previews", "design-system.png");

    if (designSystemArtifacts.htmlPath) {
      let designSystemHtml = await readFile(designSystemArtifacts.htmlPath, "utf8");
      designSystemHtml = applySiteShell(designSystemHtml, {
        companyName,
        currentSlug: "design-system",
        title: `${companyName} | Design System`,
        pages,
      });
      await writeFile(designSystemHtmlPath, designSystemHtml);
      await mkdir(path.dirname(designSystemPreviewPath), { recursive: true });
      await captureFinalPreview(browser, designSystemHtmlPath, designSystemPreviewPath);
    }

    const designReference = buildDesignReference(designSystemScreen);

    const generatedPages: Array<{
      definition: PageDefinition;
      screen: StitchScreen;
      artifacts: Awaited<ReturnType<StitchWorkflow["saveScreenArtifacts"]>>;
      finalHtmlPath: string;
      finalPreviewPath: string;
    }> = [];

    for (const definition of pages) {
      const envelope = await workflow.generate(
        project.id,
        definition.prompt({
          companyName,
          brief,
          designReference,
        }),
        config.deviceType,
        config.modelId,
      );

      await saveJson(
        path.join(runDir, `${definition.slug}-operation.json`),
        envelope.raw,
      );

      const seed = requirePrimaryScreen(definition.slug, envelope.screens);
      const screen = mergeScreens(
        await workflow.getScreen(project.id, seed.id),
        seed,
      );

      const artifacts = await workflow.saveScreenArtifacts(
        screen,
        path.join(runDir, "pages", definition.slug),
        browser,
      );

      if (!artifacts.htmlPath) {
        throw new Error(`${definition.slug} page did not export HTML.`);
      }

      const outputHtmlPath = path.join(siteRoot, pageFileName(definition.slug));
      const previewPath = path.join(siteRoot, "previews", `${definition.slug}.png`);

      let html = await readFile(artifacts.htmlPath, "utf8");
      html = applySiteShell(html, {
        companyName,
        currentSlug: definition.slug,
        title: `${companyName} | ${definition.title}`,
        pages,
      });
      await writeFile(outputHtmlPath, html);

      await mkdir(path.dirname(previewPath), { recursive: true });
      await captureFinalPreview(browser, outputHtmlPath, previewPath);

      generatedPages.push({
        definition,
        screen,
        artifacts,
        finalHtmlPath: outputHtmlPath,
        finalPreviewPath: previewPath,
      });
    }

    if (designSystemScreen.designMd) {
      await writeFile(path.join(siteRoot, "DESIGN.md"), designSystemScreen.designMd);
    }

    if (designSystemScreen.theme) {
      await saveJson(path.join(siteRoot, "theme.json"), designSystemScreen.theme);
    }

    await writeFile(path.join(siteRoot, "about-source.md"), brief);

    const siteMap = {
      companyName,
      projectId: project.id,
      generatedAt: new Date().toISOString(),
      designSystem: {
        screenId: designSystemScreen.id,
        htmlPath: designSystemArtifacts.htmlPath,
        previewPath: designSystemArtifacts.browserPreviewPath,
        finalHtmlPath: designSystemArtifacts.htmlPath ? designSystemHtmlPath : undefined,
        finalPreviewPath: designSystemArtifacts.htmlPath
          ? designSystemPreviewPath
          : undefined,
      },
      pages: generatedPages.map((page) => ({
        slug: page.definition.slug,
        label: page.definition.label,
        screenId: page.screen.id,
        html: page.finalHtmlPath,
        preview: page.finalPreviewPath,
      })),
    };

    await saveJson(path.join(siteRoot, "site-map.json"), siteMap);
    await saveJson(path.join(runDir, "summary.json"), {
      companyName,
      briefPath: config.briefPath,
      projectId: project.id,
      designSystemScreenId: designSystemScreen.id,
      modelId: config.modelId,
      siteRoot,
      runDir,
      designSystem: {
        finalHtmlPath: designSystemArtifacts.htmlPath ? designSystemHtmlPath : undefined,
        finalPreviewPath: designSystemArtifacts.htmlPath
          ? designSystemPreviewPath
          : undefined,
      },
      pages: generatedPages.map((page) => ({
        slug: page.definition.slug,
        screenId: page.screen.id,
        finalHtmlPath: page.finalHtmlPath,
        finalPreviewPath: page.finalPreviewPath,
      })),
    });

    const report = `# Website Generation Report

## 1. invariant
- \`docs/about.md\` 是网站内容基础。
- Stitch 项目与屏幕是唯一设计真相。
- 本地只负责导出和组装静态页面。

## 2. failure in current design
- 官方高层 SDK 不足以稳定支撑多页面网站生成，必须走 \`callTool\` 归一化。
- 页面导出后默认导航链接不可靠，需要本地注入轻量路由修正。

## 3. minimal structural fix
- 先生成设计系统页，再提取 \`DESIGN.md\` / \`theme\` 作为后续页面约束。
- 对 Home / About / Contact / Blog 分别生成独立页面。
- 把 Stitch 导出的 HTML 组装到 \`site/\` 下，并注入统一站点路由修正脚本。

## 4. verification
- 项目 ID: ${project.id}
- 设计系统屏幕: ${designSystemScreen.id}
- 设计系统页面: ${designSystemArtifacts.htmlPath ? designSystemHtmlPath : "not exported"}
- 页面:
${generatedPages
  .map(
    (page) =>
      `- ${page.definition.label}: ${page.screen.id} -> ${page.finalHtmlPath}`,
  )
  .join("\n")}
- 站点根目录: ${siteRoot}
- 运行目录: ${runDir}
`;

    await writeFile(path.join(runDir, "report.md"), report);

    console.log(`RUN_DIR ${runDir}`);
    console.log(`SITE_DIR ${siteRoot}`);
    console.log(`PROJECT ${project.id}`);
    console.log(
      `PAGES ${generatedPages.map((page) => `${page.definition.slug}:${page.screen.id}`).join(",")}`,
    );
  } finally {
    await browser.close();
    await workflow.close();
  }
}

await main();
