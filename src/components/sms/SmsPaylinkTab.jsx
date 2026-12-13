import React from "react";
import { MdContentCopy } from "react-icons/md";
import { resolveCustomerPlan } from "./smsSettingsUtils";

export function SmsPaylinkTab({
  customers,
  plans,
  pick,
  onChangePick,
  shortLink,
  longLink,
  sendMsg,
  onCreatePaylink,
  onSendPaymentLink,
  onCopyLink,
}) {
  return (
    <div className="sms-section">
      <div className="ps-grid">
        <div>
          <label className="ps-subtitle" htmlFor="plCustomer">
            Customer
          </label>
          <select
            id="plCustomer"
            className="ps-input"
            value={pick.customerId}
            onChange={(e) => onChangePick((p) => ({ ...p, customerId: e.target.value }))}
          >
            <option value="">Select customer</option>
            {customers.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name} ({c.accountNumber})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="ps-subtitle">Plan (from customer)</label>
          <div className="ps-input sms-readonly">
            {resolveCustomerPlan(customers, plans, pick.customerId, pick.planId)}
          </div>
        </div>

        <div>
          <label className="ps-subtitle" htmlFor="plDue">
            Due Date
          </label>
          <input
            id="plDue"
            type="date"
            className="ps-input"
            value={pick.dueAt}
            onChange={(e) => onChangePick((p) => ({ ...p, dueAt: e.target.value }))}
          />
        </div>
      </div>

      <div className="sms-actions">
        <button
          className="ps-tab"
          type="button"
          onClick={onCreatePaylink}
          disabled={!pick.customerId || !pick.planId}
        >
          Create Paylink
        </button>
        <button
          className="ps-submit"
          type="button"
          onClick={onSendPaymentLink}
          disabled={!pick.customerId || !pick.planId}
        >
          Send via SMS
        </button>
      </div>

      {shortLink && (
        <div className="sms-card">
          <div className="sms-muted">Paylink</div>
          <div className="sms-break" title={shortLink}>
            {shortLink}
          </div>
          <div className="sms-card-actions">
            <button type="button" className="ps-tab" onClick={() => onCopyLink(shortLink)}>
              <MdContentCopy size={16} /> Copy short link
            </button>
            {longLink && longLink !== shortLink && (
              <button type="button" className="ps-tab ghost" onClick={() => onCopyLink(longLink)}>
                Copy full URL
              </button>
            )}
          </div>
        </div>
      )}

      {sendMsg && (
        <div className={`ps-msg ${/sent/i.test(sendMsg) ? "ok" : "err"}`}>{sendMsg}</div>
      )}
    </div>
  );
}
