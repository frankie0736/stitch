import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { Browser } from "playwright";
import { StitchToolClient } from "@google/stitch-sdk";

export type JsonObject = Record<string, unknown>;
export type DeviceType =
  | "DEVICE_TYPE_UNSPECIFIED"
  | "MOBILE"
  | "DESKTOP"
  | "TABLET"
  | "AGNOSTIC";
export type ModelId =
  | "MODEL_ID_UNSPECIFIED"
  | "GEMINI_3_PRO"
  | "GEMINI_3_FLASH"
  | "GEMINI_3_1_PRO";
export type VariantAspect =
  | "VARIANT_ASPECT_UNSPECIFIED"
  | "LAYOUT"
  | "COLOR_SCHEME"
  | "IMAGES"
  | "TEXT_FONT"
  | "TEXT_CONTENT";
export type CreativeRange =
  | "CREATIVE_RANGE_UNSPECIFIED"
  | "REFINE"
  | "EXPLORE"
  | "REIMAGINE";

export interface VariantOptions {
  variantCount: number;
  creativeRange: CreativeRange;
  aspects: VariantAspect[];
}

export interface StitchToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: JsonObject;
}

export interface StitchProject {
  id: string;
  name: string;
  title?: string;
  visibility?: string;
  createTime?: string;
  updateTime?: string;
  raw: JsonObject;
}

export interface StitchScreen {
  id: string;
  projectId: string;
  name: string;
  title?: string;
  prompt?: string;
  deviceType?: string;
  width?: number;
  height?: number;
  htmlUrl?: string;
  imageUrl?: string;
  theme?: JsonObject;
  designMd?: string;
  raw: JsonObject;
}

export interface OutputEnvelope {
  screens: StitchScreen[];
  text: string[];
  suggestions: string[];
  sessionId?: string;
  raw: JsonObject;
}

export interface ScreenArtifacts {
  directory: string;
  rawJsonPath: string;
  themeJsonPath?: string;
  designMdPath?: string;
  htmlPath?: string;
  imagePath?: string;
  browserPreviewPath?: string;
}

function asObject(value: unknown): JsonObject | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  return value as JsonObject;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function projectName(projectId: string): string {
  return projectId.startsWith("projects/") ? projectId : `projects/${projectId}`;
}

function screenName(projectId: string, screenId: string): string {
  return `${projectName(projectId)}/screens/${screenId}`;
}

function extractProjectId(value: string | undefined): string {
  if (!value) {
    throw new Error("Project id missing from Stitch response.");
  }

  return value.startsWith("projects/") ? value.slice("projects/".length) : value;
}

function extractScreenId(value: string | undefined): string {
  if (!value) {
    throw new Error("Screen id missing from Stitch response.");
  }

  const marker = "/screens/";
  const index = value.indexOf(marker);
  return index >= 0 ? value.slice(index + marker.length) : value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function extensionFromContentType(contentType: string): string {
  if (contentType.includes("image/png")) {
    return ".png";
  }

  if (contentType.includes("image/jpeg")) {
    return ".jpg";
  }

  if (contentType.includes("image/webp")) {
    return ".webp";
  }

  if (contentType.includes("text/html")) {
    return ".html";
  }

  return ".bin";
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await writeFile(filePath, JSON.stringify(data, null, 2));
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url: string): Promise<Response> {
  let lastError: unknown;

  for (const waitMs of [0, 1_000, 3_000, 5_000]) {
    if (waitMs > 0) {
      await sleep(waitMs);
    }

    try {
      return await fetch(url, {
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetchWithRetry(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch text artifact: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

async function fetchBinary(
  url: string,
): Promise<{ buffer: Buffer; contentType: string }> {
  const response = await fetchWithRetry(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch binary artifact: ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get("content-type") ?? "application/octet-stream";
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    contentType,
  };
}

function extractTheme(rawScreen: JsonObject): JsonObject | undefined {
  const directTheme = asObject(rawScreen.theme);
  if (directTheme) {
    return directTheme;
  }

  const designSystem = asObject(rawScreen.designSystem);
  const nestedDesignSystem = asObject(designSystem?.designSystem);
  return asObject(nestedDesignSystem?.theme);
}

function normalizeProject(raw: JsonObject): StitchProject {
  const rawName = asString(raw.name) ?? asString(raw.projectId);
  const id = extractProjectId(rawName);
  const name = projectName(id);

  return {
    id,
    name,
    title: asString(raw.title),
    visibility: asString(raw.visibility),
    createTime: asString(raw.createTime),
    updateTime: asString(raw.updateTime),
    raw,
  };
}

function normalizeScreen(projectId: string, raw: JsonObject): StitchScreen {
  const id = extractScreenId(asString(raw.id) ?? asString(raw.name));
  const name = asString(raw.name) ?? screenName(projectId, id);
  const theme = extractTheme(raw);

  return {
    id,
    projectId,
    name,
    title: asString(raw.title),
    prompt: asString(raw.prompt),
    deviceType: asString(raw.deviceType),
    width: asNumber(raw.width),
    height: asNumber(raw.height),
    htmlUrl: asString(asObject(raw.htmlCode)?.downloadUrl),
    imageUrl: asString(asObject(raw.screenshot)?.downloadUrl),
    theme,
    designMd: asString(theme?.designMd),
    raw,
  };
}

function extractOutputEnvelope(projectId: string, raw: JsonObject): OutputEnvelope {
  const screens: StitchScreen[] = [];
  const text: string[] = [];
  const suggestions: string[] = [];

  const outputComponents = Array.isArray(raw.outputComponents)
    ? raw.outputComponents
    : [];

  for (const component of outputComponents) {
    const entry = asObject(component);
    if (!entry) {
      continue;
    }

    const maybeText = asString(entry.text);
    if (maybeText) {
      text.push(maybeText);
    }

    const maybeSuggestion = asString(entry.suggestion);
    if (maybeSuggestion) {
      suggestions.push(maybeSuggestion);
    }

    const design = asObject(entry.design);
    const designScreens = Array.isArray(design?.screens) ? design.screens : [];
    for (const screen of designScreens) {
      const rawScreen = asObject(screen);
      if (rawScreen) {
        screens.push(normalizeScreen(projectId, rawScreen));
      }
    }
  }

  return {
    screens,
    text,
    suggestions,
    sessionId: asString(raw.sessionId),
    raw,
  };
}

export class StitchWorkflow {
  readonly client: StitchToolClient;

  constructor() {
    this.client = new StitchToolClient();
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  async listTools(): Promise<StitchToolDescriptor[]> {
    const { tools } = await this.client.listTools();
    return tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: asObject(tool.inputSchema),
    }));
  }

  async listProjects(filter?: string): Promise<StitchProject[]> {
    const raw = asObject(
      await this.client.callTool("list_projects", filter ? { filter } : {}),
    );
    const projects = Array.isArray(raw?.projects) ? raw.projects : [];
    return projects
      .map((project) => asObject(project))
      .filter((project): project is JsonObject => Boolean(project))
      .map(normalizeProject);
  }

  async createProject(title: string): Promise<StitchProject> {
    const raw = asObject(await this.client.callTool("create_project", { title }));
    if (!raw) {
      throw new Error("create_project returned an empty payload.");
    }

    return normalizeProject(raw);
  }

  async getProject(projectId: string): Promise<StitchProject> {
    const raw = asObject(
      await this.client.callTool("get_project", { name: projectName(projectId) }),
    );
    if (!raw) {
      throw new Error("get_project returned an empty payload.");
    }

    return normalizeProject(raw);
  }

  async listScreens(projectId: string): Promise<StitchScreen[]> {
    const raw = asObject(await this.client.callTool("list_screens", { projectId }));
    const screens = Array.isArray(raw?.screens) ? raw.screens : [];
    return screens
      .map((screen) => asObject(screen))
      .filter((screen): screen is JsonObject => Boolean(screen))
      .map((screen) => normalizeScreen(projectId, screen));
  }

  async getScreen(projectId: string, screenId: string): Promise<StitchScreen> {
    const raw = asObject(
      await this.client.callTool("get_screen", {
        name: screenName(projectId, screenId),
        projectId,
        screenId,
      }),
    );

    if (!raw) {
      throw new Error("get_screen returned an empty payload.");
    }

    return normalizeScreen(projectId, raw);
  }

  async generate(
    projectId: string,
    prompt: string,
    deviceType?: DeviceType,
    modelId?: ModelId,
  ): Promise<OutputEnvelope> {
    const raw = asObject(
      await this.client.callTool("generate_screen_from_text", {
        projectId,
        prompt,
        deviceType,
        modelId,
      }),
    );

    if (!raw) {
      throw new Error("generate_screen_from_text returned an empty payload.");
    }

    return extractOutputEnvelope(projectId, raw);
  }

  async edit(
    projectId: string,
    screenId: string,
    prompt: string,
    deviceType?: DeviceType,
    modelId?: ModelId,
  ): Promise<OutputEnvelope> {
    const raw = asObject(
      await this.client.callTool("edit_screens", {
        projectId,
        selectedScreenIds: [screenId],
        prompt,
        deviceType,
        modelId,
      }),
    );

    if (!raw) {
      throw new Error("edit_screens returned an empty payload.");
    }

    return extractOutputEnvelope(projectId, raw);
  }

  async variants(
    projectId: string,
    screenId: string,
    prompt: string,
    variantOptions: VariantOptions,
    deviceType?: DeviceType,
    modelId?: ModelId,
  ): Promise<OutputEnvelope> {
    const raw = asObject(
      await this.client.callTool("generate_variants", {
        projectId,
        selectedScreenIds: [screenId],
        prompt,
        variantOptions,
        deviceType,
        modelId,
      }),
    );

    if (!raw) {
      throw new Error("generate_variants returned an empty payload.");
    }

    return extractOutputEnvelope(projectId, raw);
  }

  async saveScreenArtifacts(
    screen: StitchScreen,
    directory: string,
    browser?: Browser,
  ): Promise<ScreenArtifacts> {
    await mkdir(directory, { recursive: true });

    const rawJsonPath = path.join(directory, "screen.json");
    await writeJson(rawJsonPath, screen.raw);

    let themeJsonPath: string | undefined;
    let designMdPath: string | undefined;
    let htmlPath: string | undefined;
    let imagePath: string | undefined;
    let browserPreviewPath: string | undefined;

    if (screen.theme) {
      themeJsonPath = path.join(directory, "theme.json");
      await writeJson(themeJsonPath, screen.theme);
    }

    if (screen.designMd) {
      designMdPath = path.join(directory, "DESIGN.md");
      await writeFile(designMdPath, screen.designMd);
    }

    if (screen.htmlUrl) {
      htmlPath = path.join(directory, "screen.html");
      await writeFile(htmlPath, await fetchText(screen.htmlUrl));
    }

    if (screen.imageUrl) {
      const { buffer, contentType } = await fetchBinary(screen.imageUrl);
      imagePath = path.join(directory, `screen${extensionFromContentType(contentType)}`);
      await writeFile(imagePath, buffer);
    }

    if (browser && htmlPath) {
      browserPreviewPath = path.join(directory, "preview.png");
      await this.capturePreview(browser, htmlPath, browserPreviewPath, screen.width);
    }

    return {
      directory,
      rawJsonPath,
      themeJsonPath,
      designMdPath,
      htmlPath,
      imagePath,
      browserPreviewPath,
    };
  }

  private async capturePreview(
    browser: Browser,
    htmlPath: string,
    screenshotPath: string,
    width?: number,
  ): Promise<void> {
    const page = await browser.newPage({
      viewport: {
        width: clamp(width ?? 1440, 390, 1600),
        height: 1100,
      },
    });

    try {
      await page.goto(pathToFileURL(htmlPath).href, {
        waitUntil: "load",
        timeout: 120_000,
      });
      await page.waitForTimeout(1_000);
      await page.screenshot({ path: screenshotPath, fullPage: true });
    } finally {
      await page.close();
    }
  }
}

export async function saveJson(filePath: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeJson(filePath, data);
}
