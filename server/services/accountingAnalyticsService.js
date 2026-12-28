'use strict';
const mongoose = require('mongoose');
const UsageEvent = require('../models/UsageEvent');
const RadiusSession = require('../models/RadiusSession');
const Router = require('../models/MikrotikConnection');
const HOUR = 3600000, DAY = 24*HOUR;
const fail = (statusCode,message) => Object.assign(new Error(message),{statusCode});
const oid = value => new mongoose.Types.ObjectId(String(value));
function scopeFilter(tenantId, routerId) {
  if(!mongoose.isValidObjectId(tenantId) || (routerId && !mongoose.isValidObjectId(routerId))) throw fail(400,'Invalid accounting scope');
  return {tenantId:oid(tenantId), ...(routerId ? {routerId:oid(routerId)} : {})};
}
const aggregateFields = {
  uploadBytes:{$sum:{$toDecimal:'$uploadBytes'}},
  downloadBytes:{$sum:{$toDecimal:'$downloadBytes'}},
  intervals:{$sum:1},
  observedFrom:{$min:'$intervalStartedAt'}, observedTo:{$max:'$occurredAt'}
};
const totals = item => item ? ({
  uploadBytes:item.uploadBytes.toString(), downloadBytes:item.downloadBytes.toString(), intervals:item.intervals,
  observedFrom:item.observedFrom, observedTo:item.observedTo
}) : null;
const windowMatch = (from,to) => ({intervalStartedAt:{$gte:from,$lte:to}, occurredAt:{$gte:from,$lte:to}, $expr:{$lte:['$intervalStartedAt','$occurredAt']}});
const radiusMatch = {source:'radius', accessType:'pppoe', legacyBucket:{$ne:true}, username:{$type:'string'}};
const byTime = unit => ({$group:{_id:{$dateTrunc:{date:'$occurredAt',unit,timezone:'UTC'}}, ...aggregateFields}});
const timeRows = rows => rows.map(row=>({date:row._id,...totals(row)}));

async function readAccountingAnalytics({tenantId,routerId=null,days=14,now=new Date()}) {
  if (![7,14,30].includes(days) || !Number.isFinite(+now)) throw fail(400,'Use 7, 14 or 30 days');
  const scope = scopeFilter(tenantId,routerId);
  if(routerId && !await Router.exists({_id:scope.routerId,tenant:scope.tenantId})) throw fail(404,'Router not found');
  const from = new Date(+now-days*DAY), cutoff = new Date(+now-DAY);
  // Only include intervals entirely inside each window. Never assign
  // pre-window bytes to the present or interpolate missing buckets.
  const [period, rolling, accountingSessions] = await Promise.all([
    UsageEvent.aggregate([
      {$match:{...scope,...radiusMatch,...windowMatch(from,now)}},
      {$facet:{days:[byTime('day'),{$sort:{_id:1}}],total:[{$group:{_id:null,...aggregateFields}}]}}
    ]),
    UsageEvent.aggregate([
      {$match:{...scope,...radiusMatch,...windowMatch(cutoff,now)}},
      {$facet:{
        hours:[byTime('hour'),{$sort:{_id:1}}],
        total:[{$group:{_id:null,...aggregateFields}}],
        accounts:[{$group:{_id:{username:'$username',routerId:'$routerId'},...aggregateFields}},
          {$addFields:{combined:{$add:['$uploadBytes','$downloadBytes']}}},
          {$sort:{combined:-1,'_id.username':1,'_id.routerId':1}},{$limit:100}]
      }}
    ]),
    RadiusSession.countDocuments({...scope,accessType:'pppoe',lastEventAt:{$gte:cutoff,$lte:now}})
  ]);
  const p=period[0]||{days:[],total:[]}, r=rolling[0]||{hours:[],total:[],accounts:[]};
  return {
    ok:true, from,to:now, timezone:'UTC',scope:routerId?'router':'tenant',
    days:timeRows(p.days), hours:timeRows(r.hours),
    accounts:r.accounts.map(row=>({username:row._id.username,routerId:String(row._id.routerId),
      ...totals(row),lastRecordedAt:row.observedTo})),
    totals24h:totals(r.total[0]),totalsPeriod:totals(p.total[0]),
    coverage:{earliestRecordedAt:p.total[0]?.observedFrom||null,
      latestRecordedAt:p.total[0]?.observedTo||null,accountingSessions},
  };
}

async function readAccountingForAccounts({tenantId,routerId,usernames,now=new Date()}) {
  if(!routerId || !Array.isArray(usernames) || !usernames.length) return new Map();
  const scope=scopeFilter(tenantId,routerId);
  // Bound a potentially malformed or oversized active-session inventory.
  const selected=[...new Set(usernames.filter(v=>typeof v==='string'&&v.length>0&&v.length<=128))].slice(0,5000);
  if(!selected.length)return new Map();
  const rows=await UsageEvent.aggregate([
    {$match:{...scope,...radiusMatch,username:{$in:selected},...windowMatch(new Date(+now-DAY),now)}},
    {$group:{_id:'$username',...aggregateFields}}
  ]);
  return new Map(rows.map(row=>[row._id,{...totals(row),quality:'radius_recorded'}]));
}
async function resolveAccountingRouter(tenantId,serverId) {
  const scope=scopeFilter(tenantId,serverId);
  const row=await Router.findOne({tenant:scope.tenantId,...(serverId?{_id:scope.routerId}:{})})
    .sort({primary:-1,_id:1}).select('_id').lean();
  return row?String(row._id):null;
}
module.exports={readAccountingAnalytics,readAccountingForAccounts,resolveAccountingRouter};
