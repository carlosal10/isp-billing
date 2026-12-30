import React from "react";
import { DUE_WINDOW_DAYS, formatDate } from "./dashboardUtils";

function PageControls({data,kind,onPage,loading}) {
  if(!data)return null;
  return <nav aria-label={kind==="due"?"Due account pages":"Expired account pages"} className="billing-overview-pagination">
    <button type="button" disabled={loading||data.page<=1} onClick={()=>onPage(kind,data.page-1)}>Previous</button>
    <small>Page {data.page} of {data.pages} · {data.total} accounts{data.moreBeyondPageLimit?" (preview page limit reached)":""}</small>
    <button type="button" disabled={loading||data.page>=data.pages} onClick={()=>onPage(kind,data.page+1)}>Next</button>
  </nav>;
}
export function ExpiryTablesSection({dueSoon,expired,loading,onPage,asOf}) {
  const dueRows=dueSoon?.rows||[],expiredRows=expired?.rows||[];
  const unavailable=loading?"Loading verified billing dates…":"Billing dates unavailable.";
  return (
    <>
      <section className="due-soon-section">
        <h2>Due to Expire (next {DUE_WINDOW_DAYS} days)</h2>
        {asOf&&<p>Recorded billing expiry dates checked {formatDate(asOf)}. Last paid dates reflect financially applied payments.</p>}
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
              {dueRows.map((u, i) => (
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
              {dueRows.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center" }}>
                    {dueSoon?dueSoon.total?"This page has changed. Refresh the overview.":"No accounts due soon.":unavailable}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PageControls data={dueSoon} kind="due" loading={loading} onPage={onPage}/>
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
              {expiredRows.map((u, i) => (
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
              {expiredRows.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    {expired?expired.total?"This page has changed. Refresh the overview.":"No expired accounts.":unavailable}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PageControls data={expired} kind="expired" loading={loading} onPage={onPage}/>
      </section>
    </>
  );
}
