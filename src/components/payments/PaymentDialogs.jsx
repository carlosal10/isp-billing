import React from "react";
import { MdClose } from "react-icons/md";
import { Field } from "../ui/Field";
import { Modal } from "../ui/Modal";

export function PaymentDialogs({
  editOpen,
  editPayment,
  editSaving,
  onChangeEditPayment,
  onCloseEdit,
  onSaveEdit,
  lifecycle,
  lifecycleReason,
  lifecycleError,
  runningPaymentActionId,
  onChangeLifecycleReason,
  onCloseLifecycle,
  onConfirmLifecycle,
  confirm,
  onCloseConfirm,
  onConfirmDelete,
}) {
  return (
    <>
      {editOpen && editPayment && (
        <div className="drawer-overlay" onMouseDown={(e) => e.target === e.currentTarget && onCloseEdit()}>
          <div className="drawer">
            <button className="drawer-close" onClick={onCloseEdit} aria-label="Close">
              <MdClose size={18} />
            </button>
            <h3>Edit Payment</h3>
            <form onSubmit={onSaveEdit} className="stacked-form">
              <div className="field">
                <label>Transaction ID</label>
                <input
                  type="text"
                  value={editPayment.transactionId}
                  onChange={(e) => onChangeEditPayment((p) => ({ ...p, transactionId: e.target.value }))}
                  required
                />
              </div>
              <div className="field">
                <label>Amount (KES)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editPayment.amount}
                  onChange={(e) => onChangeEditPayment((p) => ({ ...p, amount: e.target.value }))}
                />
              </div>
              <div className="field">
                <label>Method</label>
                <Field label="Manual">
                  <select
                    value={editPayment.method}
                    onChange={(e) => onChangeEditPayment((p) => ({ ...p, method: e.target.value }))}
                  >
                    <option value="manual">Manual</option>
                    <option value="mpesa">M-Pesa</option>
                    <option value="stripe">Stripe</option>
                    <option value="paypal">PayPal</option>
                  </select>
                </Field>
              </div>
              <div className="field">
                <label>Status</label>
                <Field label="Validated">
                  <select
                    value={editPayment.status}
                    onChange={(e) => onChangeEditPayment((p) => ({ ...p, status: e.target.value }))}
                  >
                    <option value="Validated">Validated</option>
                    <option value="Pending">Pending</option>
                    <option value="Failed">Failed</option>
                    <option value="Refunded">Refunded</option>
                    <option value="Reversed">Reversed</option>
                    <option value="Chargeback">Chargeback</option>
                  </select>
                </Field>
              </div>
              <div className="field">
                <label>Notes</label>
                <Field label="Optional notes / reason for edit">
                  <textarea
                    rows={4}
                    value={editPayment.notes}
                    onChange={(e) => onChangeEditPayment((p) => ({ ...p, notes: e.target.value }))}
                    placeholder="Optional notes / reason for edit"
                  />
                </Field>
              </div>

              <fieldset className="field">
                <legend>Backdate & Extension</legend>
                <label>
                  Validated At
                  <input
                    type="datetime-local"
                    value={editPayment.validatedAt}
                    onChange={(e) => onChangeEditPayment((p) => ({ ...p, validatedAt: e.target.value }))}
                  />
                </label>
                <label>
                  Backdate To
                  <input
                    type="date"
                    value={editPayment.backdateTo}
                    onChange={(e) => onChangeEditPayment((p) => ({ ...p, backdateTo: e.target.value }))}
                  />
                </label>
                <label>
                  Expiry Override
                  <input
                    type="date"
                    value={editPayment.expiryDate}
                    onChange={(e) => onChangeEditPayment((p) => ({ ...p, expiryDate: e.target.value }))}
                  />
                </label>
                <label>
                  Extend Days
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={editPayment.extendDays}
                    onChange={(e) => onChangeEditPayment((p) => ({ ...p, extendDays: e.target.value }))}
                  />
                </label>
              </fieldset>

              <div className="drawer-actions">
                <button type="button" className="secondary" onClick={onCloseEdit}>
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={editSaving}>
                  {editSaving ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <Modal
        open={!!lifecycle}
        title="Record payment adjustment"
        onClose={() => {
          if (!runningPaymentActionId) onCloseLifecycle();
        }}
      >
        {lifecycle && (
          <form className="statement-form" onSubmit={onConfirmLifecycle}>
            <p>
              Record a {lifecycle.action} for {lifecycle.payment.currency || "KES"}{" "}
              {Number(lifecycle.payment.amount).toFixed(2)}. This updates the ledger and service eligibility. Complete any provider refund separately before recording it here.
            </p>
            {lifecycleError && (
              <p role="alert" className="ui-field-error">
                {lifecycleError}
              </p>
            )}
            <Field
              label="Adjustment reason"
              hint="Include the provider reference or investigation outcome for the audit history."
            >
              <textarea
                required
                minLength={5}
                maxLength={500}
                value={lifecycleReason}
                onChange={(e) => onChangeLifecycleReason(e.target.value)}
              />
            </Field>
            <div className="form-actions">
              <button type="submit" disabled={!!runningPaymentActionId}>
                {runningPaymentActionId ? "Recording…" : "Record adjustment"}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!!runningPaymentActionId}
                onClick={onCloseLifecycle}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Modal>

      {confirm.open && (
        <div
          className="confirm-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && onCloseConfirm()}
        >
          <div className="confirm-dialog">
            <h4>Delete Payment?</h4>
            <p>{confirm.message}</p>
            <div className="confirm-actions">
              <button className="secondary" onClick={onCloseConfirm} disabled={confirm.loading}>
                Cancel
              </button>
              <button className="danger" onClick={onConfirmDelete} disabled={confirm.loading}>
                {confirm.loading ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
