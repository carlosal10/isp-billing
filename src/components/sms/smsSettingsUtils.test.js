import {
  DEFAULT_TEMPLATES,
  mergeTemplates,
  normalizeSmsSettings,
  resolveCustomerPlan,
  resolveShortLink,
} from "./smsSettingsUtils";

describe("smsSettingsUtils", () => {
  test("normalizes partial SMS settings with provider and schedule defaults", () => {
    const normalized = normalizeSmsSettings({
      enabled: true,
      primaryProvider: "africastalking",
      africastalking: { username: "isp-live" },
    });
    expect(normalized.enabled).toBe(true);
    expect(normalized.primaryProvider).toBe("africastalking");
    expect(normalized.africastalking.username).toBe("isp-live");
    expect(normalized.africastalking.useSandbox).toBe(false);
    expect(normalized.schedule.dueWarnHours).toBe(4);
  });

  test("merges server templates over defaults without dropping untouched entries", () => {
    const merged = mergeTemplates(DEFAULT_TEMPLATES, [
      { type: "reminder-3", language: "en", body: "Custom reminder", active: false },
      { type: "custom-alert", language: "sw", body: "Habari", active: true },
    ]);
    expect(merged.find((t) => t.type === "reminder-3")).toMatchObject({
      body: "Custom reminder",
      active: false,
    });
    expect(merged.find((t) => t.type === "custom-alert")).toMatchObject({
      language: "sw",
      body: "Habari",
    });
    expect(merged.length).toBe(DEFAULT_TEMPLATES.length + 1);
  });

  test("resolves paylink URLs and customer plan descriptions", () => {
    expect(resolveShortLink({ shortUrl: "https://pay.test/pl/1" })).toBe("https://pay.test/pl/1");
    expect(resolveShortLink({ shortPath: "/pl/abc" }, "https://isp.example/")).toBe(
      "https://isp.example/pl/abc"
    );
    expect(resolveShortLink({ url: "https://isp.example/pay?token=1" })).toBe(
      "https://isp.example/pay?token=1"
    );

    const customers = [{ _id: "c1", plan: { _id: "p1", name: "Fiber 15M", price: 2500 } }];
    expect(resolveCustomerPlan(customers, [], "c1", "p1")).toBe("Fiber 15M (KES 2500)");
    expect(resolveCustomerPlan([], [], "missing", "")).toBe("No plan assigned");
  });
});
