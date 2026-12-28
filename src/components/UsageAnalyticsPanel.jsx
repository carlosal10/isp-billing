import React from "react";
import { Bar, Line } from "react-chartjs-2";
import { exactTrafficBytes, formatTrafficBytes } from "../lib/trafficFormat";
import { dailyUsage, dayLabel, decimalGb, hourlyUsage, hourLabel, timestampLabel, topRecordedAccounts, usageDate, usageTotals } from "../lib/usageAnalytics";
import "chart.js/auto";

const colors = {up:"#2563eb",down:"#0d9488"};
const labels = {up:"Upload",down:"Download"};
function Metric({ name, bytes, note }) {
  return <article className="usage-metric"><span>{name}</span><strong title={exactTrafficBytes(bytes)}>{formatTrafficBytes(bytes)}</strong><small>{note}</small></article>;
}
function directionsChart(rows, format, line = false) {
  return {
    labels:rows.map(format),
    datasets:["up","down"].map(direction=>{
      const key=direction==="up"?"upload":"download";
      return {
        label:labels[direction] + " (GB)",
        data:rows.map(row=>decimalGb(row.totals?.[key])),
        borderColor:colors[direction],
        backgroundColor:colors[direction],
        borderWidth:line?2:0,
        borderRadius:line?0:2,
        tension:0.18, pointRadius:line?2:0,spanGaps:false,
      };
    }),
  };
}
function chartOptions(rows, horizontal = false, stacked = true) {
  return {
    responsive:true, maintainAspectRatio:false, animation:false,
    indexAxis:horizontal?"y":"x",
    interaction:{mode:"index",intersect:false},
    scales:{
      x:{stacked,grid:{display:horizontal},ticks:{autoSkip:!horizontal,maxTicksLimit:horizontal?10:8},...(horizontal?{beginAtZero:true,title:{display:true,text:"GB (decimal)"}}:{})},
      y:{stacked,grid:{display:!horizontal},...(horizontal?{}:{beginAtZero:true,title:{display:true,text:"GB (decimal)"}})},
    },
    plugins:{legend:{position:"bottom"},tooltip:{callbacks:{
      label:ctx=>{
        const row=rows[ctx.dataIndex], key=ctx.datasetIndex===0?"upload":"download";
        return `${labels[key==="upload"?"up":"down"]}: ${formatTrafficBytes(row?.totals?.[key] ?? null)}`;
      }
    }}},
  };
}
function Bytes({value}) { return <td title={exactTrafficBytes(value)}>{formatTrafficBytes(value)}</td>; }
function BucketTable({rows,format,label}) {
  return <details className="usage-data-details"><summary>{label} data table</summary>
    <div className="table-scroll" role="region" aria-label={label+" data"} tabIndex={0}>
      <table className="data-table"><thead><tr><th>UTC period</th><th>Upload</th><th>Download</th><th>Recorded intervals</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.time}><th scope="row">{format(row)}</th><Bytes value={row.totals?.upload ?? null}/><Bytes value={row.totals?.download ?? null}/><td>{row.totals?.intervals ?? "Not recorded"}</td></tr>)}</tbody>
      </table>
    </div></details>;
}
function TrafficChart({rows,title,description,format,line=false}) {
  const known=rows.filter(row=>row.totals).length;
  const Chart=line?Line:Bar;
  return <section className="usage-chart-card">
    <div className="usage-chart-heading"><h4>{title}</h4><span className="usage-chart-count">{known} of {rows.length} time buckets recorded</span></div>
    <p>{description} Unrecorded buckets are blank.</p>
    {known ? <>
      <div className="usage-chart-canvas"><Chart aria-label={title+" chart, recorded upload and download in decimal GB"} role="img" data={directionsChart(rows,format,line)} options={chartOptions(rows,false,!line)}/></div>
      <BucketTable rows={rows} format={format} label={title}/>
    </> : <p className="empty-state">No recorded intervals for this window yet.</p>}
  </section>;
}
function AccountsChart({rows,scope}) {
  const label = row=>scope==="tenant" ? `${row.username} · ${row.routerId.slice(-6)}` : row.username;
  const chartRows=rows.map(row=>({...row,totals:row}));
  return <section className="usage-chart-card usage-accounts-chart">
    <div className="usage-chart-heading"><h4>Top accounts · last 24 hours</h4><span className="usage-chart-count">Top {rows.length} recorded accounts</span></div>
    <p>Recorded upload + download by account, across sessions. {scope==="tenant"?"Router ID suffix distinguishes identical accounts on different routers.":""}</p>
    {rows.length ? <>
      <div className="usage-chart-canvas usage-chart-accounts"><Bar aria-label="Top accounts by recorded upload and download, in decimal GB" role="img" data={directionsChart(chartRows,label)} options={chartOptions(chartRows,true)}/></div>
      <details className="usage-data-details"><summary>Top accounts data table</summary><div className="table-scroll" role="region" aria-label="Top accounts data" tabIndex={0}>
        <table className="data-table"><thead><tr><th>Account</th><th>Upload</th><th>Download</th><th>Combined</th><th>Recorded through</th></tr></thead><tbody>
          {rows.map(row=><tr key={row.key}><th scope="row" title={`${row.username} · router ${row.routerId}`}>{label(row)}</th><Bytes value={row.upload}/><Bytes value={row.download}/><Bytes value={row.total}/><td>{timestampLabel(row.lastRecordedAt)}</td></tr>)}
        </tbody></table>
      </div></details>
    </>:<p className="empty-state">No account usage has been recorded in this window.</p>}
  </section>;
}
export default function UsageAnalyticsPanel({data, period, onPeriod, loading, error}) {
  const last24=usageTotals(data?.totals24h), periodTotal=usageTotals(data?.totalsPeriod);
  const hours=data?hourlyUsage(data):[], days=data?dailyUsage(data,period):[];
  const accounts=data?topRecordedAccounts(data.accounts):[];
  const earliest=usageDate(data?.coverage?.earliestRecordedAt), latest=usageDate(data?.coverage?.latestRecordedAt);
  const hasRecords=Boolean(last24||periodTotal||hours.some(row=>row.totals)||days.some(row=>row.totals)||accounts.length);
  const sessionCount=data?.coverage?.accountingSessions;
  return <section className="card workspace-card usage-analytics">
    <header className="usage-analytics-header">
      <div><span className="usage-eyebrow">RADIUS ACCOUNTING · UTC</span><h3>Usage analytics</h3><p>Observed traffic recorded across sessions, separate from live session totals.</p></div>
      <div className="usage-analytics-controls" role="group" aria-label="Historical trend period">
        {[7,14,30].map(days=><button key={days} type="button" aria-pressed={period===days} className={period===days?"active":""} onClick={()=>onPeriod(days)}>{days} days</button>)}
      </div>
    </header>
    {loading && <p role="status">Loading recorded accounting data…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && data && <>
      <div className="usage-coverage" role="status">
        <strong>{data.scope==="router"?"Selected router":"Workspace"} · recorded only</strong>
        <p>{earliest===null||latest===null?"Collection coverage is not available yet.":`Recorded observation window: ${timestampLabel(earliest)} – ${timestampLabel(latest)}.`}{Number.isSafeInteger(sessionCount)&&sessionCount>=0?` Accounting sessions: ${sessionCount.toLocaleString("en-US")}.`:""}</p>
        <p>Window ending {timestampLabel(usageDate(data.to))}. Totals include only recorded intervals; gaps, late packets and partial hours are not estimated. Collection may not cover the entire window. Not used for automatic FUP enforcement.</p>
      </div>
      {!hasRecords && <p className="empty-state">No historical accounting events recorded yet. Data will appear when the accounting collector delivers records; unknown usage is not shown as zero.</p>}
      <div className="usage-metric-grid">
        <Metric name="Last 24h · total" bytes={last24?.total ?? null} note={last24?`${last24.intervals.toLocaleString("en-US")} recorded intervals`:"No measured total"}/>
        <Metric name="Last 24h · upload" bytes={last24?.upload ?? null} note="Customer → network"/>
        <Metric name="Last 24h · download" bytes={last24?.download ?? null} note="Network → customer"/>
        <Metric name={`Last ${period} days · total`} bytes={periodTotal?.total ?? null} note={periodTotal?`${periodTotal.intervals.toLocaleString("en-US")} recorded intervals`:"No measured total"}/>
      </div>
      <div className="usage-chart-grid">
        <TrafficChart title="Hourly traffic · last 24 hours" description="Recorded upload and download per UTC hour, grouped by interval end." rows={hours} format={row=>hourLabel(row.time)}/>
        <TrafficChart title={`Daily traffic · last ${period} days`} description="Recorded upload and download per UTC day, grouped by interval end." rows={days} format={row=>dayLabel(row.time)} line/>
        <AccountsChart rows={accounts} scope={data.scope}/>
      </div>
    </>}
  </section>;
}
