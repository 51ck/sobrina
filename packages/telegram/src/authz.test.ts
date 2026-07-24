import { describe, expect, test } from "bun:test";
import { isAuthorizedAdmin, resolveIsAuthorized } from "./authz.ts";

describe("T38.2 — isAuthorizedAdmin", () => {
  test("env allowlist grants access even if not a chat admin", () => {
    expect(isAuthorizedAdmin(1, new Set([1]), new Set())).toBe(true);
  });

  test("chat admin grants access even if not in env allowlist", () => {
    expect(isAuthorizedAdmin(1, new Set(), new Set([1]))).toBe(true);
  });

  test("neither -> rejected", () => {
    expect(isAuthorizedAdmin(1, new Set([9]), new Set([8]))).toBe(false);
  });

  test("undefined userId -> rejected", () => {
    expect(isAuthorizedAdmin(undefined, new Set([1]), new Set([1]))).toBe(
      false,
    );
  });
});

describe("T38.5 — resolveIsAuthorized", () => {
  test("env allowlist short-circuits before calling the API", async () => {
    let called = false;
    const api = {
      async getChatAdministrators() {
        called = true;
        return [];
      },
    };
    const authorized = await resolveIsAuthorized(api, -1, 1, new Set([1]));
    expect(authorized).toBe(true);
    expect(called).toBe(false);
  });

  test("falls back to getChatAdministrators when not in env allowlist", async () => {
    const api = {
      async getChatAdministrators() {
        return [{ user: { id: 5 } }, { user: { id: 6 } }];
      },
    };
    expect(await resolveIsAuthorized(api, -1, 5, new Set())).toBe(true);
    expect(await resolveIsAuthorized(api, -1, 7, new Set())).toBe(false);
  });
});
