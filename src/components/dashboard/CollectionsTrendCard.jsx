import React, { useMemo } from "react";
import { Chart } from "react-chartjs-2";
import "chart.js/auto";
import { PAYMENTS_CHART_OPTIONS, buildPaymentsChartData } from "./dashboardUtils";

export function CollectionsTrendCard({ payments }) {
  const paymentsChart = useMemo(() => buildPaymentsChartData(payments), [payments]);

  return (
    <section className="chart-container">
      <h2>Collections Trend</h2>
      <div style={{ height: 280 }}>
        <Chart type="line" data={paymentsChart} options={PAYMENTS_CHART_OPTIONS} />
      </div>
    </section>
  );
}
