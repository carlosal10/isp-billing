import {
  accountKeys,
  buildCustomerByAccountIndex,
  buildCustomerByStaticIpIndex,
  buildPaymentMetaByCustomerId,
  buildPaymentsChartData,
  computeDashboardCounters,
  computeDueSoon,
  computeExpired,
  deriveCreatedAt,
  enrichOnlineSessions,
} from "./dashboardUtils";

describe("dashboardUtils", () => {
  test("normalizes account keys including compact variants", () => {
    const keys = accountKeys("ACC-001");
    expect(keys).toEqual(expect.arrayContaining(["ACC-001", "acc-001", "ACC001", "acc001"]));
    expect(accountKeys("")).toEqual([]);
  });

  test("derives creation timestamp from explicit createdAt or ObjectId", () => {
    const explicit = deriveCreatedAt({ createdAt: "2026-06-01T00:00:00Z" });
    expect(explicit.toISOString()).toBe("2026-06-01T00:00:00.000Z");

    const fromId = deriveCreatedAt({ _id: "65f000000000000000000001" });
    expect(fromId).toBeInstanceOf(Date);
    expect(fromId.getUTCFullYear()).toBe(2024);
  });

  test("enriches online sessions across PPPoE, Hotspot, and Static sources", () => {
    const customers = [
      {
        _id: "c1",
        name: "Alice",
        accountNumber: "ACC-10",
        accountAliases: ["alice-ppp"],
        phone: "0700111222",
        status: "active",
        plan: { name: "Fiber 20M" },
      },
      {
        _id: "c2",
        name: "Bob",
        accountNumber: "ACC-20",
        phone: "0700333444",
        status: "suspended",
        connectionType: "static",
        staticConfig: { ip: "10.10.0.2" },
        plan: { name: "Static 50M" },
      },
    ];

    const byAcct = buildCustomerByAccountIndex(customers);
    const byIp = buildCustomerByStaticIpIndex(customers);

    const sessions = enrichOnlineSessions({
      pppoeSessions: [{ username: "alice-ppp", address: "10.254.0.2", bytesIn: "1024", bytesOut: "2048" }],
      hotspotSessions: [{ username: "hs-guest", address: "10.0.0.5" }],
      staticSessions: [{ address: "10.10.0.2", bytesIn: 500, bytesOut: 700 }],
      showHotspot: false,
      showStatic: true,
      customerByAccount: byAcct,
      customerByStaticIp: byIp,
    });

    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({
      source: "PPPoE",
      accountNumber: "ACC-10",
      name: "Alice",
      planName: "Fiber 20M",
      bytesIn: 1024,
      bytesOut: 2048,
      isDisabled: false,
    });
    expect(sessions[1]).toMatchObject({
      source: "Static",
      accountNumber: "ACC-20",
      name: "Bob",
      isDisabled: true,
    });
  });

  test("online PPPoE actions don't infer disabled from inactive billing", () => {
    const customerByAccount = buildCustomerByAccountIndex([{ _id: "c1", accountNumber: "TEST-1", status: "inactive", connectionType: "pppoe" }]);
    const sessions = enrichOnlineSessions({
      pppoeSessions: [{ username: "TEST-1" }, { username: "TEST-1", disabled: true }],
      customerByAccount,
    });
    expect(sessions[0].isDisabled).toBe(false);
    expect(sessions[1].isDisabled).toBe(true);
  });

  test("preserves real zero but doesn't report missing usage as zero", () => {
    const rows = enrichOnlineSessions({ pppoeSessions: [
      {username:'known', 'bytes-in': '0', 'bytes-out': '12345678'},
      {username:'unknown', 'bytes-in': null, 'bytes-out': ''},
    ] });
    expect(rows[0]).toMatchObject({bytesIn:0, bytesOut:12345678});
    expect(rows[1]).toMatchObject({bytesIn:null, bytesOut:null});
  });

  test("retains recorded account usage on PPPoE rows without treating static usage as RADIUS",()=>{
    const usage={quality:"radius_recorded",uploadBytes:"123",downloadBytes:"456",intervals:2};
    const rows=enrichOnlineSessions({pppoeSessions:[{username:"p1",rollingUsage:usage}], staticSessions:[{address:"10.0.0.2",rollingUsage:usage}]});
    expect(rows[0].rollingUsage).toEqual(usage);
    expect(rows[1].rollingUsage).toBeNull();
  });

  test("computes due soon, expired, counters, and 14-day payment chart", () => {
    const now = new Date("2026-10-10T12:00:00Z").getTime();
    const customers = [
      { _id: "c1", accountNumber: "A1", name: "Due Soon", connectionType: "pppoe", status: "active" },
      { _id: "c2", accountNumber: "A2", name: "Expired", connectionType: "static", status: "inactive" },
    ];
    const payments = [
      {
        customer: "c1",
        amount: 2000,
        createdAt: "2026-10-09T10:00:00Z",
        expiryDate: "2026-10-12T12:00:00Z",
      },
      {
        customer: { _id: "c2" },
        amount: 3500,
        createdAt: "2026-10-09T14:00:00Z",
        expiryDate: "2026-10-05T12:00:00Z",
      },
    ];

    const meta = buildPaymentMetaByCustomerId(payments);
    const dueSoon = computeDueSoon(customers, meta, now);
    const expired = computeExpired(customers, meta, now);
    const counters = computeDashboardCounters({
      enrichedOnline: [{ accountNumber: "A1" }],
      dueSoon,
      expired,
      customers,
    });

    expect(dueSoon).toHaveLength(1);
    expect(dueSoon[0].accountNumber).toBe("A1");
    expect(expired).toHaveLength(1);
    expect(expired[0].accountNumber).toBe("A2");
    expect(counters).toEqual({
      onlineCount: 1,
      dueCount: 1,
      expiredCount: 1,
      totalCustomers: 2,
      staticInactiveCount: 1,
    });

    const chart = buildPaymentsChartData(payments, new Date("2026-10-10T12:00:00Z"));
    expect(chart.labels).toHaveLength(14);
    const idx = chart.labels.indexOf("2026-10-09");
    expect(chart.datasets[0].data[idx]).toBe(5500);
  });
});
