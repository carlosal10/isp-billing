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
 gatewayReadyAt:{type:Date,default:null},
 gatewayProbeNonce:{type:String,select:false,default:null},
 activatedAt:{type:Date,default:null},
 retiring:{type:Boolean,default:false},
 gatewayTokenDigest:{type:String,required:true,select:false,match:/^[a-f0-9]{64}$/},
 policyKey:{type:String,required:true,select:false,set:encryptField},
 revision:{type:Number,default:0,min:0,max:Number.MAX_SAFE_INTEGER},
 desiredGeneration:{type:Number,default:0,min:0,max:Number.MAX_SAFE_INTEGER},
 issuedAllowed:{type:[{username:String,validUntil:Number,_id:false}],default:[],select:false},
 issuedExpiresAt:{type:Number,default:0},
 lastObservationAt:{type:Date,default:null},
 issuedGeneration:{type:Number,default:0,min:0,max:Number.MAX_SAFE_INTEGER},
 lastCacheAckAt:{type:Date,default:null},
 legacyCapabilityAt:{type:Date,default:null},
 legacyCapabilityRevision:{type:Number,default:0},
 legacyCapabilityGeneration:{type:Number,default:0},
 acknowledgedRevision:{type:Number,default:0,min:0,max:Number.MAX_SAFE_INTEGER},
 acknowledgedGeneration:{type:Number,default:0,min:0,max:Number.MAX_SAFE_INTEGER},
},{timestamps:true,versionKey:false});
schema.index({tenantId:1,routerId:1},{unique:true});
schema.index({sourceIp:1},{unique:true});
schema.index({gatewayTokenDigest:1},{unique:true});
schema.set('toJSON',{transform(_doc,ret){delete ret.gatewayTokenDigest;delete ret.policyKey;return ret;}});
module.exports=mongoose.model('ManagedRadiusBinding',schema);
