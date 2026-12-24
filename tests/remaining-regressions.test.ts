import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NERD_ICONS } from "../icons.ts";
import { isStaleExtensionContextError, shouldShowStartupWelcome } from "../lifecycle.ts";
import { __resetCurrencyRatesForTest, __setCurrencyRatesForTest } from "../currency-rates.ts";
import { renderSegment } from "../segments.ts";
import type { SegmentContext } from "../types.ts";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf-8");
const originalNerdFonts = process.env.POWERLINE_NERD_FONTS;
process.env.POWERLINE_NERD_FONTS = "0";

test.after(() => {
  if (originalNerdFonts === undefined) {
    delete process.env.POWERLINE_NERD_FONTS;
  } else {
    process.env.POWERLINE_NERD_FONTS = originalNerdFonts;
  }
});

function plainThemeText(_color: string, text: string): string {
  return text;
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, "");
}

function createSegmentContext(overrides: Partial<SegmentContext> = {}): SegmentContext {
  return {
    model: { id: "claude-sonnet-4", name: "Claude Sonnet 4" },
    thinkingLevel: "off",
    sessionId: undefined,
    cwd: "/tmp/project",
    usageStats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, subagentCost: 0 },
    contextTokens: 0,
    contextPercent: 0,
    contextWindow: 0,
    contextApproximate: false,
    autoCompactEnabled: true,
    customCompactionEnabled: false,
    usingSubscription: false,
    sessionStartTime: Date.now(),
    shellModeActive: false,
    shellRunning: false,
    shellName: null,
    shellCwd: null,
    git: { branch: null, staged: 0, unstaged: 0, untracked: 0 },
    extensionStatuses: new Map(),
    hiddenExtensionStatusKeys: new Set(),
    customItemsById: new Map(),
    options: {},
    theme: { fg: plainThemeText },
    colors: {},
    ...overrides,
  };
}

test("session segment shows the current display name when available", () => {
  const rendered = renderSegment("session", createSegmentContext({
    sessionId: "12345678-abcdef",
    sessionName: "My working session",
  }));

  assert.equal(stripAnsi(rendered.content).endsWith("My working session"), true);
  assert.equal(rendered.content.includes("12345678"), false);
  assert.equal(rendered.visible, true);
});

test("session segment falls back to the short ID or new when unnamed", () => {
  const unnamed = renderSegment("session", createSegmentContext({ sessionId: "12345678-abcdef" }));
  const emptyName = renderSegment("session", createSegmentContext({ sessionId: "12345678-abcdef", sessionName: "" }));
  const newSession = renderSegment("session", createSegmentContext());

  assert.equal(stripAnsi(unnamed.content).endsWith("12345678"), true);
  assert.equal(emptyName.content, unnamed.content);
  assert.equal(stripAnsi(newSession.content).endsWith("new"), true);
  assert.equal(unnamed.visible, true);
  assert.equal(newSession.visible, true);
});

test("model segment can show provider-qualified ids", () => {
  const normal = renderSegment("model", createSegmentContext());
  const qualified = renderSegment("model", createSegmentContext({
    model: { id: "claude-sonnet-4", name: "Claude Sonnet 4", provider: "anthropic" },
    options: { model: { display: "qualified" } },
  }));
  const alreadyQualified = renderSegment("model", createSegmentContext({
    model: { id: "openai/gpt-4.1", name: "GPT 4.1", provider: "openai" },
    options: { model: { display: "qualified" } },
  }));
  const nestedId = renderSegment("model", createSegmentContext({
    model: { id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", provider: "commandcode" },
    options: { model: { display: "qualified" } },
  }));

  assert.equal(stripAnsi(normal.content), "Sonnet 4");
  assert.equal(stripAnsi(qualified.content), "anthropic/claude-sonnet-4");
  assert.equal(stripAnsi(alreadyQualified.content), "openai/gpt-4.1");
  assert.equal(stripAnsi(nestedId.content), "commandcode/deepseek/deepseek-v4-flash");
});

test("self-colored custom items preserve ANSI resets and skip configured color", () => {
  const status = "\x1b[32m50%\x1b[0m";
  const rendered = renderSegment("custom:usage", createSegmentContext({
    extensionStatuses: new Map([["usage", status]]),
    customItemsById: new Map([[
      "usage",
      {
        id: "usage",
        statusKey: "usage",
        position: "right",
        color: "warning",
        selfColorize: true,
        hideWhenMissing: true,
        excludeFromExtensionStatuses: true,
      },
    ]]),
    theme: { fg: (color, text) => `<${color}>${text}</${color}>` },
  }));

  assert.equal(rendered.content, status);
  assert.equal(rendered.visible, true);
});

test("extension statuses use one padded dot separator", () => {
  const rendered = renderSegment("extension_statuses", createSegmentContext({
    extensionStatuses: new Map([["first", "ready"], ["second", "waiting"]]),
  }));

  assert.equal(stripAnsi(rendered.content), "ready · waiting");
  assert.equal(rendered.visible, true);
});

test("extension statuses isolate colors from separators and subsequent statuses", () => {
  for (const ending of ["\x1b[0m", "\x1b[39m", ""]) {
    const rendered = renderSegment("extension_statuses", createSegmentContext({
      extensionStatuses: new Map([
        ["mcp", `\x1b[36mMCP${ending}`],
        ["tempo", "Time"],
        ["sync", "\x1b[32mSync\x1b[0m"],
      ]),
    }));
    assert.equal(rendered.content,
      "\x1b[0m\x1b[36mMCP\x1b[0m · \x1b[0mTime\x1b[0m · \x1b[0m\x1b[32mSync\x1b[0m");
    assert.equal(stripAnsi(rendered.content), "MCP · Time · Sync");
  }
});

test("cost segment supports subscription display modes and converted currencies", () => {
  __setCurrencyRatesForTest({ CNY: 7.2 });

  const subscription = renderSegment("cost", createSegmentContext({
    usingSubscription: true,
    usageStats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.42, subagentCost: 0 },
  }));
  const reportedCost = renderSegment("cost", createSegmentContext({
    usingSubscription: true,
    usageStats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.42, subagentCost: 0 },
    options: { cost: { subscriptionDisplay: "reported-cost" } },
  }));
  const both = renderSegment("cost", createSegmentContext({
    usingSubscription: true,
    usageStats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.42, subagentCost: 0 },
    options: { cost: { subscriptionDisplay: "both" } },
  }));
  const zeroReported = renderSegment("cost", createSegmentContext({
    usingSubscription: true,
    options: { cost: { subscriptionDisplay: "reported-cost" } },
  }));
  const zeroBoth = renderSegment("cost", createSegmentContext({
    usingSubscription: true,
    options: { cost: { subscriptionDisplay: "both" } },
  }));
  const withSubagentCost = renderSegment("cost", createSegmentContext({
    usageStats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.42, subagentCost: 0.58 },
  }));
  const convertedCurrency = renderSegment("cost", createSegmentContext({
    usageStats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 1, subagentCost: 0.25 },
    options: { cost: { currency: "CNY" } },
  }));

  __resetCurrencyRatesForTest();

  assert.deepEqual(subscription, { content: "(sub)", visible: true });
  assert.deepEqual(reportedCost, { content: "$0.42", visible: true });
  assert.deepEqual(both, { content: "$0.42 (sub)", visible: true });
  assert.deepEqual(zeroReported, { content: "(sub)", visible: true });
  assert.deepEqual(zeroBoth, { content: "(sub)", visible: true });
  assert.deepEqual(withSubagentCost, { content: "$1.00", visible: true });
  assert.deepEqual(convertedCurrency, { content: "¥9.00", visible: true });
});

test("context segment shows used tokens, maximum, and percentage", () => {
  const context = renderSegment("context_pct", createSegmentContext({
    contextTokens: 4_500,
    contextPercent: 1.7,
    contextWindow: 272_000,
  }));

  assert.equal(stripAnsi(context.content), "◫ 4.5k/272k (1.7%) AC");
  assert.equal(context.visible, true);
});

test("Nerd Font context icon uses stable database glyph", () => {
  assert.equal(NERD_ICONS.context, "\uF1C0");
});

test("startup welcome predicate respects powerline.welcome false", () => {
  assert.equal(shouldShowStartupWelcome("startup", true, "tui"), true);
  assert.equal(shouldShowStartupWelcome("startup", false, "tui"), false);
  assert.equal(shouldShowStartupWelcome("resume", true, "tui"), false);
  assert.match(source, /setupCustomEditor\(ctx\);\r?\n\s+if \(shouldShowStartupWelcome\(event\.reason, config\.welcome, ctx\.mode\)\)/);
});

test("stale ctx guard handles old and new Pi messages on agent_end", () => {
  assert.equal(isStaleExtensionContextError(new Error("This extension instance is stale after session replacement or reload.")), true);
  assert.equal(isStaleExtensionContextError(new Error("This extension ctx is stale after session replacement or reload.")), true);
  assert.equal(isStaleExtensionContextError(new Error("ctx.hasUI failed for another reason")), false);
  assert.match(source, /let hasUI = false;\r?\n\s+try \{\r?\n\s+hasUI = Boolean\(ctx\.hasUI\);/);
  assert.match(source, /if \(!isStaleExtensionContextError\(error\)\) throw error;\r?\n\s+currentCtx = null;\r?\n\s+return;/);
});

test("queue delivery tracks acknowledgement and requeues unstarted messages on shutdown", () => {
  assert.match(source, /trackPendingQueueDelivery\(item, deliveryText\);\r?\n\s+if \(deliverAs\) \{/);
  assert.match(source, /function requeuePendingQueueDeliveries\(error: string\): void \{/);
  assert.match(source, /requeuePendingQueueDeliveries\("Session ended before queued message started"\);/);
  assert.match(source, /finishPendingQueueDelivery\(event\.prompt, ctx\);/);
  assert.match(source, /finishPendingQueueDelivery\(getPromptHistoryText\(message\.content\), ctx\);/);
});

test("editor-adjacent widgets cache queue and last-prompt work", () => {
  assert.match(source, /const QUEUE_SUMMARY_CACHE_TTL_MS = 250;/);
  assert.match(source, /queueSummaryCache = null;\r?\n\s+requestImmediateStatusRender/);
  assert.match(source, /lastPromptRenderCache\.source === lastUserPrompt/);
});

test("unknown context estimates are event-scoped and cleared before compaction", () => {
  assert.match(source, /approximateContextUsage = event\.reason === "reload" \? estimateUnknownContextUsage\(ctx\) : null;/);
  assert.match(source, /unknownCoreFallback: approximateContextUsage,/);
  assert.match(source, /contextApproximate = coreContextUsage\?\.contextTokens === null && approximateContextUsage !== null;/);
  assert.match(source, /pi\.on\("session_before_compact", async \(_event, ctx\) => \{\r?\n\s+powerlineCompacting = true;\r?\n\s+currentCtx = ctx;\r?\n\s+isStreaming = false;\r?\n\s+liveAssistantUsage = null;\r?\n\s+approximateContextUsage = null;\r?\n\s+coreContextUsageCache\.reset\(\);/);
  assert.match(source, /pi\.on\("session_compact", async \(event, ctx\) => \{\r?\n\s+powerlineCompacting = false;\r?\n\s+currentCtx = ctx;\r?\n\s+isStreaming = false;\r?\n\s+liveAssistantUsage = null;\r?\n\s+approximateContextUsage = estimateUnknownContextUsage\(ctx\);\r?\n\s+coreContextUsageCache\.reset\(\);/);
});

function renderFullPath(home: string, cwd: string): string {
  const originalHome = process.env.HOME;
  process.env.HOME = home;
  try {
    const context = createSegmentContext({ cwd, options: { path: { mode: "full" } } });
    return stripAnsi(renderSegment("path", context).content);
  } finally {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
  }
}

test("path segment abbreviates the home directory only at a path boundary", () => {
  assert.match(renderFullPath("/home/ann", "/home/ann"), / ~$/);
  assert.match(renderFullPath("/home/ann", "/home/ann/project"), / ~\/project$/);
  assert.match(renderFullPath("C:\\Users\\ann", "C:\\Users\\ann\\project"), / ~\\project$/);
  assert.match(renderFullPath("/home/ann", "/home/annie/project"), / \/home\/annie\/project$/);
  assert.match(renderFullPath("/home/ann", "/home/ann-backup"), / \/home\/ann-backup$/);
  assert.match(renderFullPath("C:\\Users\\ann", "C:\\Users\\annie"), / C:\\Users\\annie$/);
});

test("path segment ignores a trailing separator on the home directory", () => {
  assert.match(renderFullPath("/home/ann/", "/home/ann"), / ~$/);
  assert.match(renderFullPath("/home/ann/", "/home/ann/project"), / ~\/project$/);
  assert.match(renderFullPath("C:\\Users\\ann\\", "C:\\Users\\ann\\project"), / ~\\project$/);
  assert.match(renderFullPath("/", "/"), / ~$/);
  assert.match(renderFullPath("/", "/etc"), / \/etc$/);
});
