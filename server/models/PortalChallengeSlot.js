'use strict';
const mongoose=require('mongoose');
// One claim per customer, across all client IPs and application instances.
const schema=new mongoose.Schema({
  _id:{type:mongoose.Schema.Types.ObjectId,required:true},
  tenantId:{type:mongoose.Schema.Types.ObjectId,required:true},
  challengeId:{type:String,default:null},
  nextAllowedAt:{type:Date,required:true},
  expiresAt:{type:Date,required:true,index:{expireAfterSeconds:0}},
},{versionKey:false});
module.exports=mongoose.model('PortalChallengeSlot',schema);
