'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  _id:{type:String,required:true},
  expiresAt:{type:Date,required:true,index:{expireAfterSeconds:0}}
},{versionKey:false});
module.exports=mongoose.model('InboundMessageReceipt',schema);
