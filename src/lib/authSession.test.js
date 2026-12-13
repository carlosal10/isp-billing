import {
  getActiveAccessToken,
  getActiveAuth,
  getActiveIspId,
  persistTenantSession,
  removeCustomerSession,
  removePlatformSession,
  removeTenantSession,
  saveCustomerSession,
  savePlatformSession,
  setActiveMode,
} from "./authSession";

describe("authSession store", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  test("persists and resolves multi-tenant sessions and falls back on removal", () => {
    persistTenantSession("tenant-a", {
      accessToken: "tok-a",
      refreshToken: "ref-a",
      user: { id: "u1" },
    });
    persistTenantSession("tenant-b", {
      accessToken: "tok-b",
      refreshToken: "ref-b",
      user: { id: "u2" },
    });

    expect(getActiveAuth()).toMatchObject({
      mode: "tenant",
      tenantId: "tenant-b",
      ispId: "tenant-b",
      accessToken: "tok-b",
    });
    expect(getActiveAccessToken()).toBe("tok-b");
    expect(getActiveIspId()).toBe("tenant-b");

    removeTenantSession("tenant-b");
    expect(getActiveAuth()).toMatchObject({
      mode: "tenant",
      tenantId: "tenant-a",
      accessToken: "tok-a",
    });

    removeTenantSession("tenant-a");
    expect(getActiveAuth()).toBeNull();
    expect(getActiveAccessToken()).toBeNull();
    expect(getActiveIspId()).toBeNull();
  });

  test("honors active realm mode and withholds ispId outside tenant mode", () => {
    persistTenantSession("tenant-a", {
      accessToken: "tok-tenant",
      refreshToken: "ref-tenant",
    });
    savePlatformSession({ accessToken: "tok-platform", user: { role: "platform-admin" } });
    saveCustomerSession({ accessToken: "tok-customer", user: { role: "customer" } });

    setActiveMode("platform");
    expect(getActiveAuth()).toMatchObject({ mode: "platform", accessToken: "tok-platform" });
    expect(getActiveIspId()).toBeNull();

    setActiveMode("customer");
    expect(getActiveAuth()).toMatchObject({ mode: "customer", accessToken: "tok-customer" });
    expect(getActiveIspId()).toBeNull();

    removeCustomerSession();
    expect(getActiveAuth()).toMatchObject({ mode: "tenant", accessToken: "tok-tenant" });
    expect(getActiveIspId()).toBe("tenant-a");

    removePlatformSession();
    removeTenantSession("tenant-a");
    expect(getActiveAuth()).toBeNull();
  });

  test("ignores malformed storage values safely", () => {
    localStorage.setItem("auth.sessions.v1", "{bad-json");
    expect(getActiveAuth()).toBeNull();
  });
});
