// server/models/User.js
const mongoose = require("mongoose");

const UserSchema = new mongoose.Schema(
  {
    email: { type: String, unique: true, required: true, index: true },
    passwordHash: { type: String, required: true },
    displayName: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    sessionVersion: { type: Number, default: 0, min: 0 },
    passwordResetDigest: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    passwordResetRequestedAt: { type: Date, select: false },
    primaryTenant: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant" },
  },
  { timestamps: true }
);

UserSchema.index({ passwordResetDigest: 1 }, { unique: true, sparse: true });
module.exports = mongoose.model("User", UserSchema);
