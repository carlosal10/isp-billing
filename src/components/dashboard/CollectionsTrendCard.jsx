import React,{useMemo} from "react";
import {Chart} from "react-chartjs-2";
import "chart.js/auto";
import {PAYMENTS_CHART_OPTIONS} from "./dashboardUtils";
export function CollectionsTrendCard({collections,loading}){
 const chart=useMemo(()=>collections?.days?{labels:collections.days.map(row=>row.date),datasets:[{label:"Financially applied receipts (KES)",data:collections.days.map(row=>row.amountMinor/100),borderColor:"#175cd3",backgroundColor:"rgba(23,92,211,0.14)",tension:0.3,pointRadius:2}]}:null,[collections]);
 return <section className="chart-container"><h2>Collections Trend</h2>
 <p>Currently financially applied KES receipts by UTC application date (last 14 calendar days). Pending, reversed, refunded, deleted and non-KES records are excluded. This is not a net ledger statement.</p>
 {chart?<div style={{height:280}}><Chart type="line" data={chart} options={PAYMENTS_CHART_OPTIONS}/></div>:<p>{loading?"Loading verified receipts…":"Collection totals unavailable."}</p>}</section>;
}
