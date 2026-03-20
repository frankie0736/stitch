import "dotenv/config";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { chromium } from "playwright";

import {
  StitchWorkflow,
  saveJson,
  type CreativeRange,
  type DeviceType,
  type ModelId,
  type OutputEnvelope,
  type StitchScreen,
  type VariantAspect,
} from "./stitch-workflow.js";

const docs = [
  "https://stitch.withgoogle.com/docs/sdk/tutorial/",
  "https://stitch.withgoogle.com/docs/sdk/ai-sdk/",
  "https://stitch.withgoogle.com/docs/sdk/agent-workflows/",
  "https://stitch.withgoogle.com/docs/sdk/download-artifacts/",
  "https://github.com/google-labs-code/stitch-sdk",
];

const runStamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputDir = path.resolve(
  process.env.STITCH_OUTPUT_DIR ?? path.join("runs", runStamp),
);

const config = {
  projectTitle: process.env.STITCH_PROJECT_TITLE ?? `Stitch Closed Loop ${runStamp}`,
  deviceType: (process.env.STITCH_DEVICE_TYPE as DeviceType | undefined) ?? "DESKTOP",
  modelId: (process.env.STITCH_MODEL_ID as ModelId | undefined) ?? "GEMINI_3_FLASH",
  variantCount: Number(process.env.STITCH_VARIANT_COUNT ?? "3"),
  creativeRange: (process.env.STITCH_CREATIVE_RANGE as CreativeRange | undefined) ?? "EXPLORE",
  aspects: (
    process.env.STITCH_VARIANT_ASPECTS?.split(",").map((value) => value.trim()).filter(Boolean) as
      | VariantAspect[]
      | undefined
  ) ?? ["LAYOUT", "COLOR_SCHEME", "TEXT_FONT"],
  prompts: {
    generate:
      process.env.STITCH_GENERATE_PROMPT ??
      "A desktop SaaS analytics dashboard with sidebar, revenue chart, KPI cards, and recent activity table. Make it feel premium and editorial rather than generic enterprise.",
    edit:
      process.env.STITCH_EDIT_PROMPT ??
      "Switch to a dark executive mode, tighten spacing, and make KPI scanning faster while preserving the same information architecture.",
    variants:
      process.env.STITCH_VARIANTS_PROMPT ??
      "Explore alternate visual directions for the same dashboard without losing the analytics use case.",
  },
};

function requirePrimaryScreen(step: string, envelope: OutputEnvelope): StitchScreen {
  const screen = envelope.screens[0];
  if (screen) {
    return screen;
  }

  throw new Error(
    `${step} did not return a design screen. text=${JSON.stringify(
      envelope.text,
    )} suggestions=${JSON.stringify(envelope.suggestions)}`,
  );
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

function renderReport(summary: Record<string, unknown>): string {
  const data = summary as {
    project: { id: string; title?: string };
    tools: { name: string }[];
    findings: string[];
    verification: {
      projectVisibleAfterCreate: boolean;
      screenCountByGetScreen: number;
      listScreensCount: number;
      generatedIds: string[];
      artifactRoots: string[];
    };
    runDir: string;
  };

  return `# Stitch 探索报告

## 1. invariant
- 远端 \`project\` / \`screen\` 是唯一真相。
- 本地只做归一化、落盘和浏览器验证，不复制业务状态。
- 闭环必须覆盖项目创建、屏幕生成、编辑、变体、回读、artifact 导出、浏览器预览。

## 2. failure in current design
- 官方 \`@google/stitch-sdk@0.0.3\` 的高层 \`project.generate()\` / \`screen.edit()\` 假设设计结果总在 \`outputComponents[0]\`。
- 真实响应会混入 \`text\` / \`suggestion\` 组件，顺序不稳定，导致高层封装偶发取空。
- HTML artifact 对 \`curl -I\` 不稳定，不能把 HEAD 成功当成下载判定。

## 3. minimal structural fix
- 所有写操作直接走 \`callTool\`，再从 \`outputComponents[].design.screens[]\` 统一抽取屏幕。
- 所有读操作回落到 \`get_project\` / \`list_projects\` / \`list_screens\` / \`get_screen\` 做验证。
- artifact 下载走 \`fetch\`；Playwright 只负责加载本地 HTML 并截图，验证浏览器可渲染。

## 4. verification
- 远端工具: ${data.tools.map((tool) => tool.name).join(", ")}
- 项目: ${data.project.id}${data.project.title ? ` (${data.project.title})` : ""}
- 新项目可被 \`list_projects\` 回读: ${String(data.verification.projectVisibleAfterCreate)}
- \`get_screen\` 验证到的屏幕数: ${data.verification.screenCountByGetScreen}
- \`list_screens\` 返回的屏幕数: ${data.verification.listScreensCount}
- 生成屏幕: ${data.verification.generatedIds.join(", ")}
- Artifact 目录:
${data.verification.artifactRoots.map((root) => `- ${root}`).join("\n")}

## findings
${data.findings.map((finding) => `- ${finding}`).join("\n")}

## output
- 运行目录: ${data.runDir}
- 来源:
${docs.map((doc) => `- ${doc}`).join("\n")}
`;
}

async function main(): Promise<void> {
  if (!process.env.STITCH_API_KEY) {
    throw new Error("Missing STITCH_API_KEY in environment.");
  }

  await mkdir(outputDir, { recursive: true });

  const workflow = new StitchWorkflow();
  const browser = await chromium.launch({ headless: true });

  try {
    const tools = await workflow.listTools();
    await saveJson(path.join(outputDir, "operations", "tools.json"), tools);

    const projectsBefore = await workflow.listProjects("view=owned");
    await saveJson(path.join(outputDir, "operations", "projects-before.json"), projectsBefore);

    const project = await workflow.createProject(config.projectTitle);
    await saveJson(path.join(outputDir, "operations", "project-created.json"), project.raw);

    const projectDetail = await workflow.getProject(project.id);
    await saveJson(path.join(outputDir, "operations", "project-detail.json"), projectDetail.raw);

    const generated = await workflow.generate(
      project.id,
      config.prompts.generate,
      config.deviceType,
      config.modelId,
    );
    await saveJson(path.join(outputDir, "operations", "generate.json"), generated.raw);
    const generatedSeed = requirePrimaryScreen("generate", generated);
    const generatedScreen = mergeScreens(
      await workflow.getScreen(project.id, generatedSeed.id),
      generatedSeed,
    );

    const edited = await workflow.edit(
      project.id,
      generatedScreen.id,
      config.prompts.edit,
      config.deviceType,
      config.modelId,
    );
    await saveJson(path.join(outputDir, "operations", "edit.json"), edited.raw);
    const editedSeed = requirePrimaryScreen("edit", edited);
    const editedScreen = mergeScreens(
      await workflow.getScreen(project.id, editedSeed.id),
      editedSeed,
    );

    const variants = await workflow.variants(
      project.id,
      editedScreen.id,
      config.prompts.variants,
      {
        variantCount: config.variantCount,
        creativeRange: config.creativeRange,
        aspects: config.aspects,
      },
      config.deviceType,
      config.modelId,
    );
    await saveJson(path.join(outputDir, "operations", "variants.json"), variants.raw);

    if (variants.screens.length === 0) {
      throw new Error("generate_variants returned no design screens.");
    }

    const variantSeeds = new Map(variants.screens.map((screen) => [screen.id, screen]));
    const variantScreens = await Promise.all(
      variants.screens.map(async (screen) =>
        mergeScreens(
          await workflow.getScreen(project.id, screen.id),
          variantSeeds.get(screen.id) ?? screen,
        ),
      ),
    );

    const screensAfter = await workflow.listScreens(project.id);
    await saveJson(path.join(outputDir, "operations", "screens-after.json"), screensAfter);

    const projectsAfter = await workflow.listProjects("view=owned");
    await saveJson(path.join(outputDir, "operations", "projects-after.json"), projectsAfter);

    const originalArtifacts = await workflow.saveScreenArtifacts(
      generatedScreen,
      path.join(outputDir, "screens", "original"),
      browser,
    );
    const editedArtifacts = await workflow.saveScreenArtifacts(
      editedScreen,
      path.join(outputDir, "screens", "edited"),
      browser,
    );
    const variantArtifacts = await Promise.all(
      variantScreens.map((screen, index) =>
        workflow.saveScreenArtifacts(
          screen,
          path.join(outputDir, "screens", `variant-${index + 1}`),
          browser,
        ),
      ),
    );

    const findings = [
      "SDK 高层 `generate/edit` 对 `outputComponents[0]` 有顺序耦合，真实返回存在 `text` / `suggestion` 混排。",
      "远端当前只暴露 8 个 MCP 工具；主题抽取不是独立 tool，而是 `get_screen` / 生成响应里的 `theme` + `designMd`。",
      "`list_screens` 在本次真实项目上返回空对象 `{}`，不能作为闭环完成性的唯一判据。",
      "HTML artifact 用 Node `fetch()` 可直接保存到磁盘；图片 artifact 可直接二进制落盘。",
      "Playwright 能直接加载本地导出的 HTML 并截图，说明导出页面在浏览器侧可独立渲染。",
    ];

    const summary = {
      runDir: outputDir,
      docs,
      config,
      project: {
        id: project.id,
        title: project.title ?? projectDetail.title,
      },
      tools,
      counts: {
        projectsBefore: projectsBefore.length,
        projectsAfter: projectsAfter.length,
        screensAfter: screensAfter.length,
      },
      generated: {
        original: generatedScreen,
        edited: editedScreen,
        variants: variantScreens,
      },
      artifacts: {
        original: originalArtifacts,
        edited: editedArtifacts,
        variants: variantArtifacts,
      },
      rawMessages: {
        generate: {
          text: generated.text,
          suggestions: generated.suggestions,
          sessionId: generated.sessionId,
        },
        edit: {
          text: edited.text,
          suggestions: edited.suggestions,
          sessionId: edited.sessionId,
        },
        variants: {
          text: variants.text,
          suggestions: variants.suggestions,
          sessionId: variants.sessionId,
        },
      },
      findings,
      verification: {
        projectVisibleAfterCreate: projectsAfter.some((item) => item.id === project.id),
        screenCountByGetScreen: 2 + variantScreens.length,
        listScreensCount: screensAfter.length,
        generatedIds: [generatedScreen.id, editedScreen.id, ...variantScreens.map((screen) => screen.id)],
        artifactRoots: [
          originalArtifacts.directory,
          editedArtifacts.directory,
          ...variantArtifacts.map((artifact) => artifact.directory),
        ],
      },
    };

    await saveJson(path.join(outputDir, "summary.json"), summary);
    await writeFile(path.join(outputDir, "report.md"), renderReport(summary));

    console.log(`RUN_DIR ${outputDir}`);
    console.log(`PROJECT ${project.id}`);
    console.log(`SCREENS ${summary.verification.generatedIds.join(",")}`);
  } finally {
    await browser.close();
    await workflow.close();
  }
}

await main();
