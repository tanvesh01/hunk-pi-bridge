import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";

const SELECTION_RELATIVE_PATH = ".hunk/pi-selection.json";
const POLL_INTERVAL_MS = 700;

interface PiSelectionPayload {
  version: 1;
  source: "hunk";
  createdAt: string;
  repoRoot?: string;
  selectionPath: string;
  changesetTitle: string;
  filePath: string;
  previousPath?: string;
  hunkIndex: number;
  oldRange: [number, number];
  newRange: [number, number];
  patch: string;
  prompt: string;
}

interface BridgeState {
  cwd?: string;
  lastPublishedFingerprint?: string;
  lastValidationErrorKey?: string;
  pollTimer?: ReturnType<typeof setInterval>;
}

/** Resolve the bridge file path from the active Pi working directory. */
function selectionPath(cwd: string) {
  return resolve(cwd, SELECTION_RELATIVE_PATH);
}

/** Return a stable identity for payload de-duplication across polling ticks. */
function payloadFingerprint(payload: PiSelectionPayload) {
  return `${payload.createdAt}|${payload.filePath}|${payload.hunkIndex}|${payload.patch}`;
}

/** Ensure we only process the schema written by Hunk's selection export flow. */
function isPiSelectionPayload(value: unknown): value is PiSelectionPayload {
  if (!value || typeof value !== "object") {
    return false;
  }

  const payload = value as Partial<PiSelectionPayload>;
  return (
    payload.version === 1 &&
    payload.source === "hunk" &&
    typeof payload.createdAt === "string" &&
    typeof payload.selectionPath === "string" &&
    typeof payload.changesetTitle === "string" &&
    typeof payload.filePath === "string" &&
    typeof payload.hunkIndex === "number" &&
    Array.isArray(payload.oldRange) &&
    payload.oldRange.length === 2 &&
    Array.isArray(payload.newRange) &&
    payload.newRange.length === 2 &&
    typeof payload.patch === "string" &&
    typeof payload.prompt === "string"
  );
}

/** Read and parse the current selection payload from disk if it exists. */
function readSelectionPayload(cwd: string) {
  const path = selectionPath(cwd);
  if (!existsSync(path)) {
    return null;
  }

  const raw = readFileSync(path, "utf8").trim();
  if (!raw) {
    return null;
  }

  return { path, raw, json: JSON.parse(raw) as unknown };
}

/** Convert a published Hunk selection into a real user message for Pi. */
function forwardSelectionToPi(pi: ExtensionAPI, ctx: ExtensionContext, payload: PiSelectionPayload) {
  const message = `Hunk published the current selection:\n\n${payload.prompt.trimEnd()}`;

  if (ctx.isIdle()) {
    pi.sendUserMessage(message);
    return;
  }

  // Avoid interrupting an in-flight turn; queue bridge messages as follow-ups.
  pi.sendUserMessage(message, { deliverAs: "followUp" });
}

export default function (pi: ExtensionAPI) {
  const state: BridgeState = {};
  let activeCtx: ExtensionContext | undefined;

  /** Stop the current watcher loop before attaching to another session/cwd. */
  function stopBridge() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = undefined;
    }
  }

  /** Poll the bridge file, validate schema, and publish only new selections. */
  function consumeSelection(emitMessage: boolean) {
    if (!activeCtx || !state.cwd) {
      return;
    }

    try {
      const parsed = readSelectionPayload(state.cwd);
      if (!parsed) {
        return;
      }

      if (!isPiSelectionPayload(parsed.json)) {
        const errorKey = `schema:${parsed.raw}`;
        if (state.lastValidationErrorKey !== errorKey && activeCtx.hasUI) {
          activeCtx.ui.notify("Ignored invalid .hunk/pi-selection.json payload", "warning");
        }
        state.lastValidationErrorKey = errorKey;
        return;
      }

      const fingerprint = payloadFingerprint(parsed.json);
      const isDuplicate = state.lastPublishedFingerprint === fingerprint;
      state.lastValidationErrorKey = undefined;
      state.lastPublishedFingerprint = fingerprint;

      if (!emitMessage || isDuplicate) {
        return;
      }

      forwardSelectionToPi(pi, activeCtx, parsed.json);
      if (activeCtx.hasUI) {
        activeCtx.ui.notify(
          `Imported Hunk selection: ${parsed.json.filePath} (hunk ${parsed.json.hunkIndex + 1})`,
          "info"
        );
      }
    } catch (error) {
      const errorKey = `json:${String(error)}`;
      if (state.lastValidationErrorKey !== errorKey && activeCtx?.hasUI) {
        activeCtx.ui.notify(`Failed to parse .hunk/pi-selection.json: ${String(error)}`, "warning");
      }
      state.lastValidationErrorKey = errorKey;
    }
  }

  /** Begin watching the active cwd for fresh Hunk selection exports. */
  function startBridge(ctx: ExtensionContext) {
    stopBridge();
    activeCtx = ctx;
    state.cwd = ctx.cwd;
    state.lastPublishedFingerprint = undefined;
    state.lastValidationErrorKey = undefined;

    // Prime with any existing file so stale exports are not replayed on startup.
    consumeSelection(false);
    state.pollTimer = setInterval(() => consumeSelection(true), POLL_INTERVAL_MS);

    if (ctx.hasUI) {
      ctx.ui.notify(`Watching ${selectionPath(ctx.cwd)}`, "info");
    }
  }

  pi.on("session_start", async (_event, ctx) => {
    startBridge(ctx);
  });

  pi.on("session_switch", async (_event, ctx) => {
    startBridge(ctx);
  });

  pi.on("session_shutdown", async () => {
    stopBridge();
  });
}
