import React from "react";
import { DUE_WINDOW_DAYS } from "./dashboardUtils";

export function QuickCounters({ computed }) {
  return (
    <section className="quick-counters">
      <div className="counter counter-online">
        <div className="counter-title"><span />Online now</div>
        <div className="counter-value">{computed.onlineCount}</div>
        <small>Active sessions</small>
      </div>
      <div className="counter counter-due">
        <div className="counter-title"><span />Due in {DUE_WINDOW_DAYS} days</div>
        <div className="counter-value">{computed.dueCount}</div>
        <small>Needs attention soon</small>
      </div>
      <div className="counter counter-expired">
        <div className="counter-title"><span />Expired</div>
        <div className="counter-value">{computed.expiredCount}</div>
        <small>Access review</small>
      </div>
      <div className="counter counter-total">
        <div className="counter-title"><span />Total customers</div>
        <div className="counter-value">{computed.totalCustomers}</div>
        <small>All subscriber records</small>
      </div>
      <div className="counter counter-static">
        <div className="counter-title"><span />Static inactive</div>
        <div className="counter-value">{computed.staticInactiveCount}</div>
        <small>Queue state review</small>
      </div>
    </section>
  );
}
