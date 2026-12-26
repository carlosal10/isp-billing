export const DEFAULT_SMS_SETTINGS = {
  enabled: false,
  primaryProvider: "twilio",
  fallbackEnabled: false,
  senderId: "",
  twilio: { accountSid: "", authToken: "", from: "" },
  africastalking: { apiKey: "", username: "", from: "", useSandbox: false },
  textsms: { apiKey: "", partnerId: "", sender: "", baseUrl: "" },
  advanta:{apiKey:"",partnerId:"",shortcode:""},
  celcom:{apiKey:"",partnerId:"",shortcode:""},
  hostpinnacle:{apiKey:"",userId:"",password:"",senderId:""},
  email:{enabled:false,transport:"resend",apiKey:"",fromName:"",fromEmail:""},
  whatsapp:{enabled:false,phoneNumberId:"",businessAccountId:"",accessToken:"",appSecret:"",verifyToken:"",apiVersion:"v21.0"},
  schedule: { reminder5Days: true, reminder3Days: true, dueWarnHours: 4 },
  autoSendOnCreate: false,
  autoSendOnPlanChange: false,
  autoTemplateType: "payment-link",
};

export const DEFAULT_TEMPLATES = [
  {
    type: "payment-link",
    language: "en",
    body:
      "Hi {{name}}, your {{plan_name}} (KES {{amount}}) expires on {{expiry_date}}. Pay: {{payment_link}}",
    active: true,
  },
  {
    type: "reminder-5",
    language: "en",
    body:
      "Reminder: {{plan_name}} for {{name}} due on {{expiry_date}}. Pay: {{payment_link}}",
    active: true,
  },
  {
    type: "reminder-3",
    language: "en",
    body:
      "Heads up: {{plan_name}} due on {{expiry_date}}. Pay: {{payment_link}}",
    active: true,
  },
  {
    type: "reminder-0",
    language: "en",
    body:
      "Final notice: {{plan_name}} expires today ({{expiry_date}}). Pay: {{payment_link}}",
    active: true,
  },
];

export function normalizeSmsSettings(value = {}) {
  return {
    ...DEFAULT_SMS_SETTINGS,
    ...value,
    twilio: { ...DEFAULT_SMS_SETTINGS.twilio, ...(value.twilio || {}) },
    africastalking: { ...DEFAULT_SMS_SETTINGS.africastalking, ...(value.africastalking || {}) },
    textsms: { ...DEFAULT_SMS_SETTINGS.textsms, ...(value.textsms || {}) },
    advanta:{...DEFAULT_SMS_SETTINGS.advanta,...(value.advanta||{})},
    celcom:{...DEFAULT_SMS_SETTINGS.celcom,...(value.celcom||{})},
    hostpinnacle:{...DEFAULT_SMS_SETTINGS.hostpinnacle,...(value.hostpinnacle||{})},
    email:{...DEFAULT_SMS_SETTINGS.email,...(value.email||{})},
    whatsapp:{...DEFAULT_SMS_SETTINGS.whatsapp,...(value.whatsapp||{})},
    schedule: { ...DEFAULT_SMS_SETTINGS.schedule, ...(value.schedule || {}) },
  };
}

export function mergeTemplates(base, fromServer) {
  const key = (x) => `${x.type}:${x.language}`;
  const map = new Map(base.map((x) => [key(x), x]));
  for (const item of fromServer) {
    map.set(key(item), { ...map.get(key(item)), ...item });
  }
  return Array.from(map.values());
}

export function resolveShortLink(created, origin = typeof window !== "undefined" ? window.location?.origin : "") {
  if (!created) return "";
  if (created.shortUrl) return created.shortUrl;
  if (created.shortPath) {
    if (origin) {
      return `${origin.replace(/\/$/, "")}${created.shortPath}`;
    }
    return created.shortPath;
  }
  return created.url || "";
}

export function resolveCustomerPlan(customers = [], plans = [], customerId = "", planId = "") {
  const customer = customers.find((x) => x._id === customerId);
  const plan = (customer?.plan && typeof customer.plan === "object" ? customer.plan : null) ||
    plans.find((pl) => pl._id === planId);
  return plan ? `${plan.name} (KES ${plan.price})` : "No plan assigned";
}
