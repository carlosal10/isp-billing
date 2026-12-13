import React from "react";
import { DUE_WINDOW_DAYS, formatDate } from "./dashboardUtils";

export function ExpiryTablesSection({ dueSoon, expired }) {
  return (
    <>
      <section className="due-soon-section">
        <h2>Due to Expire (next {DUE_WINDOW_DAYS} days)</h2>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Account #</th>
                <th>Name</th>
                <th>Phone</th>
                <th>Connection</th>
                <th>Last Paid</th>
                <th>Expiry Date</th>
                <th>Days Left</th>
              </tr>
            </thead>
            <tbody>
              {dueSoon.map((u, i) => (
                <tr key={`${u.accountNumber}-due-${i}`}>
                  <td>{u.accountNumber}</td>
                  <td>{u.name}</td>
                  <td>{u.phone}</td>
                  <td>{(u.connectionType || "").toUpperCase() || "-"}</td>
                  <td>{u.lastPaymentAt ? formatDate(u.lastPaymentAt) : "-"}</td>
                  <td>{formatDate(u.expiryDate)}</td>
                  <td className="num">{u.daysLeft}</td>
                </tr>
              ))}
              {dueSoon.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center" }}>
                    No accounts due soon.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="expired-section">
        <h2>Expired Users</h2>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Account #</th>
                <th>Name</th>
                <th>Phone</th>
                <th>Connection</th>
                <th>Date Created</th>
                <th>Expired On</th>
                <th>Last Payment</th>
                <th>Days Ago</th>
              </tr>
            </thead>
            <tbody>
              {expired.map((u, i) => (
                <tr key={`${u.accountNumber}-exp-${i}`}>
                  <td>{u.accountNumber}</td>
                  <td>{u.name}</td>
                  <td>{u.phone}</td>
                  <td>{(u.connectionType || "").toUpperCase() || "-"}</td>
                  <td>{u.createdAt ? formatDate(u.createdAt) : "-"}</td>
                  <td>{formatDate(u.expiryDate)}</td>
                  <td>{u.lastPaymentAt ? formatDate(u.lastPaymentAt) : "-"}</td>
                  <td className="num">{u.daysAgo}</td>
                </tr>
              ))}
              {expired.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    No expired accounts.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
