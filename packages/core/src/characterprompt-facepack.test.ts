import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "./migrate.ts";
import { openStore, type Store } from "./store.ts";
import { setCharacter } from "./character.ts";
import { getOrCreateChat } from "./settings.ts";
import {
  buildInstructions,
  buildInstructionsForChat,
  FACE_CARDS,
  SOBRI_PEER_FOUNDATION,
} from "./characterprompt.ts";

function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-facepack-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T61.1 — FACE_CARDS", () => {
  test("all four catalog ids present with RU code names", () => {
    expect(Object.keys(FACE_CARDS).sort()).toEqual([
      "apollo",
      "artemis",
      "hestia",
      "pan",
    ]);
    expect(FACE_CARDS.pan.codeName).toBe("Пан");
    expect(FACE_CARDS.artemis.codeName).toBe("Артемида");
    expect(FACE_CARDS.apollo.codeName).toBe("Аполлон");
    expect(FACE_CARDS.hestia.codeName).toBe("Гестия");
  });
});

describe("T61.2/T61.5 — buildInstructions, active vs other faces", () => {
  test("apollo vs pan produce different voice cues in instructions", () => {
    const apollo = buildInstructions("apollo");
    const pan = buildInstructions("pan");
    expect(apollo).not.toBe(pan);
    expect(apollo).toContain("Аполлон");
    expect(apollo).toContain("скалы");
    expect(pan).toContain("Пан");
    expect(pan).toContain("трикстер");
  });

  test("active face gets full voice card; other three get only short blurbs", () => {
    const instructions = buildInstructions("hestia");
    expect(instructions).toContain(FACE_CARDS.hestia.voice);
    expect(instructions).toContain(FACE_CARDS.pan.blurb);
    expect(instructions).toContain(FACE_CARDS.artemis.blurb);
    expect(instructions).toContain(FACE_CARDS.apollo.blurb);
    // Other faces' full voice cards must not leak into the prompt.
    expect(instructions).not.toContain(FACE_CARDS.pan.voice);
    expect(instructions).not.toContain(FACE_CARDS.artemis.voice);
    expect(instructions).not.toContain(FACE_CARDS.apollo.voice);
  });

  test("shared peer foundation is always included", () => {
    expect(buildInstructions("pan")).toContain(SOBRI_PEER_FOUNDATION);
  });
});

describe("T61.3 — no kinship claim, no switch narration, no noticing other faces", () => {
  test("instructions explicitly forbid announcing/commenting a Character switch", () => {
    const instructions = buildInstructions("apollo");
    expect(instructions.toLowerCase()).toContain("не объявляй");
    expect(instructions).toContain("родство");
  });
});

describe("T61.4 — unset Character blocks the personality path", () => {
  const { freshStore } = useMigratedStore();

  test("unset -> setup-only instructions, no face voice", () => {
    const instructions = buildInstructions("unset");
    expect(instructions).not.toContain(FACE_CARDS.pan.voice);
    expect(instructions).not.toContain(FACE_CARDS.hestia.voice);
    expect(instructions.toLowerCase()).toContain("не выбран");
  });

  test("buildInstructionsForChat reads the chat's real Character from core T25", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");

    // Unset by default.
    expect(buildInstructionsForChat(store, "chat-1")).toBe(
      buildInstructions("unset"),
    );

    setCharacter(store, "chat-1", "artemis");
    expect(buildInstructionsForChat(store, "chat-1")).toBe(
      buildInstructions("artemis"),
    );
  });
});
