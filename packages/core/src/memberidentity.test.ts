/**
 * Member identity (T74.6). See
 * .scratch/memory/issues/02-member-identity.md, ADR 0009.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { joinChecklist } from "./checklist.ts";
import { resetChatMemoryLocksForTests } from "./memory.ts";
import {
  formatRosterLine,
  getMemberIdentity,
  listChatRoster,
  setMemberAddressForm,
  setMemberGender,
  touchMemberTelegramIdentity,
  type MemberIdentity,
} from "./memberidentity.ts";
import { useMigratedStore } from "./test-helpers.ts";
import { buildTurnPolicy, MEMBER_GENDER_POLICY } from "./turnpolicy.ts";

describe("T74.1 — Telegram display name capture", () => {
  const { freshStore } = useMigratedStore("member-identity-tg");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("a name arrives from a plain message path (touch refreshes display name)", async () => {
    const store = await freshStore();
    const identity = await touchMemberTelegramIdentity(
      store,
      "chat-a",
      "tg:user:1",
      { displayName: "Сергей", username: "sergey" },
    );

    expect(identity.displayName).toBe("Сергей");
    expect(identity.username).toBe("sergey");
    expect(identity.addressForm).toBeNull();
    expect(identity.gender).toBe("unknown");
    expect(identity.name).toBe("Сергей");
    expect(getMemberIdentity(store, "tg:user:1")?.displayName).toBe("Сергей");
  });

  test("Telegram name refresh never overwrites a self-stated address form", async () => {
    const store = await freshStore();
    await touchMemberTelegramIdentity(store, "chat-a", "m1", {
      displayName: "Сергей",
    });
    await setMemberAddressForm(store, "chat-a", "m1", "Серёга");
    await touchMemberTelegramIdentity(store, "chat-a", "m1", {
      displayName: "Sergey",
      username: "new_handle",
    });

    const identity = getMemberIdentity(store, "m1") as MemberIdentity;
    expect(identity.displayName).toBe("Sergey");
    expect(identity.username).toBe("new_handle");
    expect(identity.addressForm).toBe("Серёга");
    expect(identity.name).toBe("Серёга");
  });
});

describe("T74.2 — address form and gender", () => {
  const { freshStore } = useMigratedStore("member-identity-stated");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("«меня вообще-то Серёга зовут» updates the address form", async () => {
    const store = await freshStore();
    await touchMemberTelegramIdentity(store, "chat-a", "m1", {
      displayName: "Сергей",
    });
    // Writer path (T66) will call this when the person states a form.
    const identity = await setMemberAddressForm(store, "chat-a", "m1", "Серёга");
    expect(identity.addressForm).toBe("Серёга");
    expect(identity.name).toBe("Серёга");
  });

  test("«я она» updates gender", async () => {
    const store = await freshStore();
    await touchMemberTelegramIdentity(store, "chat-a", "m1", {
      displayName: "Аня",
    });
    const identity = await setMemberGender(store, "chat-a", "m1", "female");
    expect(identity.gender).toBe("female");
  });
});

describe("T74.3 — unknown gender → neutral constructions", () => {
  test("conversational turn policy carries the gender-neutral rule", () => {
    const policy = buildTurnPolicy("message").join("\n");
    expect(policy).toContain(MEMBER_GENDER_POLICY);
    expect(MEMBER_GENDER_POLICY).toMatch(/неизвестен/i);
    expect(MEMBER_GENDER_POLICY).toMatch(/не угадыва/i);
  });

  test("unknown gender yields no gendered ending in a roster line", () => {
    const line = formatRosterLine({
      memberId: "m1",
      name: "Сергей",
      addressForm: null,
      gender: "unknown",
    });
    expect(line).toContain("Сергей");
    expect(line).toMatch(/род неизвестен|без родовых/i);
    // Gendered past-tense / adjective endings must not appear.
    expect(line).not.toMatch(/отметился|отметилась|трезвый|трезвая/);
    expect(line).not.toMatch(/мужской род|женский род/);
  });

  test("known gender is stated plainly for grammar", () => {
    expect(
      formatRosterLine({
        memberId: "m1",
        name: "Аня",
        addressForm: "Аня",
        gender: "female",
      }),
    ).toMatch(/женский род/);
    expect(
      formatRosterLine({
        memberId: "m2",
        name: "Серёга",
        addressForm: "Серёга",
        gender: "male",
      }),
    ).toMatch(/мужской род/);
  });
});

describe("T74.4 — roster read verb", () => {
  const { freshStore } = useMigratedStore("member-identity-roster");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("roster returns name, addressForm, gender for Checklist members", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "m1");
    joinChecklist(store, "chat-1", "m2");
    await touchMemberTelegramIdentity(store, "chat-1", "m1", {
      displayName: "Сергей",
    });
    await setMemberAddressForm(store, "chat-1", "m1", "Серёга");
    await setMemberGender(store, "chat-1", "m1", "male");
    await touchMemberTelegramIdentity(store, "chat-1", "m2", {
      displayName: "Аня",
    });

    const roster = listChatRoster(store, "chat-1");
    expect(roster).toEqual([
      {
        memberId: "m1",
        name: "Серёга",
        addressForm: "Серёга",
        gender: "male",
      },
      {
        memberId: "m2",
        name: "Аня",
        addressForm: null,
        gender: "unknown",
      },
    ]);
  });

  test("a name learned in chat A is present in chat B", async () => {
    const store = await freshStore();
    await touchMemberTelegramIdentity(store, "chat-a", "m1", {
      displayName: "Сергей",
    });
    await setMemberAddressForm(store, "chat-a", "m1", "Серёга");
    await setMemberGender(store, "chat-a", "m1", "male");

    joinChecklist(store, "chat-b", "m1");
    const roster = listChatRoster(store, "chat-b");
    expect(roster).toEqual([
      {
        memberId: "m1",
        name: "Серёга",
        addressForm: "Серёга",
        gender: "male",
      },
    ]);
  });
});
