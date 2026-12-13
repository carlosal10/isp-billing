import {
  buildPaymentExportRows,
  formatCurrency,
  formatJsonBlock,
  formatTokenLabel,
  getErrMsg,
  getGatewayResolutionTargetType,
  getGatewayStatusTone,
  summarizeGatewayStatuses,
} from "./paymentFormatters";

describe("paymentFormatters", () => {
  test("resolves gateway resolution target types accurately", () => {
    expect(getGatewayResolutionTargetType({ provider: "mpesa", kind: "stk-callback" })).toBe("payment");
    expect(getGatewayResolutionTargetType({ provider: "stripe", kind: "webhook" })).toBe("payment");
    expect(getGatewayResolutionTargetType({ provider: "mpesa", kind: "c2b-confirmation" })).toBe("customer");
    expect(getGatewayResolutionTargetType({ provider: "paypal", kind: "webhook" })).toBeNull();
  });

  test("formats token labels, status tones, and currency", () => {
    expect(formatTokenLabel("stk-callback")).toBe("Stk Callback");
    expect(formatTokenLabel("partially_paid")).toBe("Partially Paid");
    expect(getGatewayStatusTone("processed")).toBe("success");
    expect(getGatewayStatusTone("unmatched")).toBe("warning");
    expect(getGatewayStatusTone("rejected")).toBe("danger");
    expect(getGatewayStatusTone("received")).toBe("info");
    expect(getGatewayStatusTone("other")).toBe("neutral");
    expect(formatCurrency(1500, "KES")).toBe("1500.00 KES");
    expect(formatCurrency("bad")).toBe("-");
  });

  test("summarizes gateway event statuses and shapes export rows", () => {
    const summary = summarizeGatewayStatuses([
      { eventStatus: "processed" },
      { eventStatus: "Processed" },
      { eventStatus: "unmatched" },
    ]);
    expect(summary).toEqual({ processed: 2, unmatched: 1 });

    const rows = buildPaymentExportRows([
      {
        _id: "pay-1",
        customer: { name: "Jane Doe", accountNumber: "ACC-01" },
        plan: { name: "Home 10M" },
        amount: 2500,
        method: "mpesa",
        status: "Validated",
      },
    ]);
    expect(rows[0]).toMatchObject({
      "Payment ID": "pay-1",
      "Account #": "ACC-01",
      Customer: "Jane Doe",
      Plan: "Home 10M",
      "Amount (KES)": "2500.00",
      Method: "mpesa",
      Status: "Validated",
    });
  });

  test("extracts error messages and formats JSON safely", () => {
    expect(getErrMsg({ response: { data: { error: "Bad request" } } })).toBe("Bad request");
    expect(getErrMsg(new Error("Boom"))).toBe("Boom");
    expect(getErrMsg(null, "Fallback")).toBe("Fallback");
    expect(formatJsonBlock({ ok: true })).toContain('"ok": true');
  });
});
