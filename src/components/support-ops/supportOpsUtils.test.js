import {
  EMPTY_TICKET_FORM,
  EMPTY_WORK_ORDER_FORM,
  statusBadge,
  ticketPayloadFromForm,
  ticketToFormValues,
  workOrderPayloadFromForm,
} from "./supportOpsUtils";

describe("supportOpsUtils", () => {
  test("builds create and update ticket payloads with tags and notes", () => {
    const createPayload = ticketPayloadFromForm(
      { ...EMPTY_TICKET_FORM, title: "LOS red light", tags: "fiber, urgent", note: "Customer called" },
      false
    );
    expect(createPayload.tags).toEqual(["fiber", "urgent"]);
    expect(createPayload.notes).toEqual([{ body: "Customer called" }]);
    expect(createPayload.note).toBeUndefined();

    const updatePayload = ticketPayloadFromForm(
      { ...EMPTY_TICKET_FORM, title: "LOS red light", note: "Dispatched tech" },
      true
    );
    expect(updatePayload.note).toBe("Dispatched tech");
    expect(updatePayload.notes).toBeUndefined();
  });

  test("hydrates ticket edit values and builds work order payloads", () => {
    const form = ticketToFormValues({
      title: "Slow speeds",
      priority: "high",
      tags: ["pppoe", "qos"],
      customer: { _id: "c1", name: "Alice", accountNumber: "ACC-1" },
    });
    expect(form.customerQuery).toBe("Alice (ACC-1)");
    expect(form.tags).toBe("pppoe, qos");

    const orderPayload = workOrderPayloadFromForm({
      ...EMPTY_WORK_ORDER_FORM,
      summary: "Replace ONU",
      customerId: "c1",
    });
    expect(orderPayload).toMatchObject({ summary: "Replace ONU", customerId: "c1", ticketId: null });
    expect(statusBadge("resolved").color).toBe("#166534");
    expect(statusBadge("urgent").color).toBe("#1d4ed8");
  });
});
