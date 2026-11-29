import mongoose from "mongoose";

const { Schema } = mongoose;
export const DEFAULT_ATTENTION_MESSAGES = [
  "If you are scammed or run into any problem on our website, please contact our 24/7 support team",
  "Keeping you safe and your personal information protected is our responsibility",
];

const attentionMessageSchema = new Schema({
  text: { type: String, required: true, trim: true, maxlength: 240 },
  enabled: { type: Boolean, default: true },
});

const adminDashboardSchema = new Schema({
  key: { type: String, default: "main", unique: true, immutable: true },
  siteName: { type: String, trim: true, maxlength: 80, default: "DateNexa" },
  maintenanceMode: { type: Boolean, default: false },
  maintenanceMessage: { type: String, trim: true, maxlength: 500, default: "We are making DateNexa better. Please check back soon." },
  announcement: { type: String, trim: true, maxlength: 500, default: "" },
  attentionMessages: {
    type: [attentionMessageSchema],
    default: () => DEFAULT_ATTENTION_MESSAGES.map((text) => ({ text, enabled: true })),
  },
  updatedBy: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
}, { timestamps: true });

export default mongoose.models.AdminDashboard || mongoose.model("AdminDashboard", adminDashboardSchema);
