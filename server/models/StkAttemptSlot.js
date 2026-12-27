'use strict';
const mongoose=require('mongoose');
// Serializes initiation for a workspace/customer/plan, including different
// invoices. A pending prior attempt must be reconciled before another prompt.
const schema=new mongoose.Schema({
  _id:{type:String,required:true},
  revision:{type:Number,default:0},
  paymentId:{type:mongoose.Schema.Types.ObjectId,ref:'Payment',default:null},
},{versionKey:false,timestamps:true});
module.exports=mongoose.model('StkAttemptSlot',schema);
