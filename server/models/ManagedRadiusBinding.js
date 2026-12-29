'use strict';
const mongoose=require('mongoose');
const {encryptField}=require('../security/fieldEncryption');
// Platform-controlled only. No tenant-owned RADIUS settings authorize export.
const schema=new mongoose.Schema({
 tenantId:{type:mongoose.Schema.Types.ObjectId,required:true,immutable:true},
 routerId:{type:mongoose.Schema.Types.ObjectId,required:true,immutable:true},
 radiusServerId:{type:mongoose.Schema.Types.ObjectId,required:true,immutable:true},
 sourceIp:{type:String,required:true,immutable:true},
 approvedBy:{type:mongoose.Schema.Types.ObjectId,required:true,immutable:true},
 approvedAssignmentIds:{type:[mongoose.Schema.Types.ObjectId],default:[]},
 enabled:{type:Boolean,default:false,required:true},
 revokedAt:{type:Date,default:null},
 gatewayTokenDigest:{type:String,required:true,select:false,match:/^[a-f0-9]{64}$/},
 policyKey:{type:String,required:true,select:false,set:encryptField},
 revision:{type:Number,default:0,min:0,max:Number.MAX_SAFE_INTEGER},
},{timestamps:true,versionKey:false});
schema.index({tenantId:1,routerId:1},{unique:true});
schema.index({sourceIp:1},{unique:true});
schema.index({gatewayTokenDigest:1},{unique:true});
schema.set('toJSON',{transform(_doc,ret){delete ret.gatewayTokenDigest;delete ret.policyKey;return ret;}});
module.exports=mongoose.model('ManagedRadiusBinding',schema);
