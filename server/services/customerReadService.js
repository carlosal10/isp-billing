const mongoose = require("mongoose");
const Customer = require("../models/customers");
const {
  maskAccountNumber,
  maskEmail,
  maskIdentifier,
  maskPhone,
} = require("./privacyService");

const CUSTOMER_PLAN_FIELDS = "name price duration speed";
const SEARCH_PLAN_FIELDS = "name speed price";
const SEARCH_CUSTOMER_FIELDS = {
  name: 1,
  accountNumber: 1,
  phone: 1,
  email: 1,
  address: 1,
  plan: 1,
};

function shouldMask(options = {}) {
  return options.privacyMode === "masked" || options.maskSensitive === true;
}

function serializeCustomerForAdmin(customer, options = {}) {
  if (!customer || !shouldMask(options)) return customer;
  const safe = { ...customer };
  safe.name = customer.name ? maskIdentifier(customer.name, { prefix: 1, suffix: 1 }) : null;
  safe.email = customer.email ? maskEmail(customer.email) : null;
  safe.phone = customer.phone ? maskPhone(customer.phone) : null;
  safe.address = customer.address ? "[anonymized]" : null;
  safe.accountNumber = customer.accountNumber ? maskAccountNumber(customer.accountNumber) : null;
  safe.accountAliases = Array.isArray(customer.accountAliases)
    ? customer.accountAliases.map(maskAccountNumber)
    : [];
  if (safe.billingProfile) {
    safe.billingProfile = {
      ...safe.billingProfile,
      preferredPhoneNumber: safe.billingProfile.preferredPhoneNumber
        ? maskPhone(safe.billingProfile.preferredPhoneNumber)
        : null,
      stripeCustomerId: safe.billingProfile.stripeCustomerId
        ? maskIdentifier(safe.billingProfile.stripeCustomerId)
        : null,
      stripePaymentMethodId: safe.billingProfile.stripePaymentMethodId
        ? maskIdentifier(safe.billingProfile.stripePaymentMethodId)
        : null,
    };
  }
  return safe;
}

async function listCustomers(tenantId, options = {}) {
  const rows = await Customer.find({ tenantId })
    .select({ 'portalProfile.pinHash': 0 })
    .populate("plan", CUSTOMER_PLAN_FIELDS)
    .lean();
  return rows.map((customer) => serializeCustomerForAdmin(customer, options));
}

const BROWSER_FIELDS = {
  _id: 1, name: 1, accountNumber: 1, phone: 1, email: 1, address: 1,
  plan: 1, createdAt: 1, "portalProfile.isEnabled": 1,
  connectionType: 1, status: 1, expiryDate: 1,
};
const MAX_SEARCH_LENGTH = 100;
const MAX_PAGE_SIZE = 100;

function invalidBrowserInput(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function validateSearch(value) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > MAX_SEARCH_LENGTH || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalidBrowserInput("Search must be a string of at most 100 characters with no control characters.");
  }
  return value.trim();
}

function literalSearchFilter(query) {
  const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return ["name", "accountNumber", "email", "phone", "address"].map((field) => ({ [field]: regex }));
}

async function browseCustomers(tenantId, params = {}, options = {}) {
  if (!mongoose.isObjectIdOrHexString(tenantId)) throw invalidBrowserInput("Tenant is required.", 403);
  const query = validateSearch(params.query);
  const rawLimit = params.limit;
  if (rawLimit !== undefined && (typeof rawLimit !== "string" || !/^[1-9]\d{0,2}$/.test(rawLimit) || Number(rawLimit) > MAX_PAGE_SIZE)) {
    throw invalidBrowserInput("Limit must be an integer from 1 to 100.");
  }
  const limit = rawLimit === undefined ? 25 : Number(rawLimit);
  const cursor = params.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !/^[a-f0-9]{24}$/i.test(cursor))) {
    throw invalidBrowserInput("Invalid customer cursor.");
  }
  const filter = { tenantId };
  if (cursor !== undefined) filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  if (query) filter.$or = literalSearchFilter(query);
  const rows = await Customer.find(filter, BROWSER_FIELDS)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .maxTimeMS(5000)
    .populate({ path: "plan", select: "name", match: { tenantId } })
    .lean();
  const page = rows.slice(0, limit);
  return {
    items: page.map((customer) => serializeCustomerForAdmin(customer, options)),
    nextCursor: rows.length > limit ? String(page[page.length - 1]._id) : null,
  };
}

async function searchCustomers(tenantId, query, options = {}) {
  const q = validateSearch(query);
  if (!q) return [];
  const rows = await Customer.find({ tenantId, $or: literalSearchFilter(q) }, SEARCH_CUSTOMER_FIELDS)
    .limit(20)
    .maxTimeMS(5000)
    .populate({ path: "plan", select: SEARCH_PLAN_FIELDS, match: { tenantId } })
    .lean();
  return rows.map((customer) => serializeCustomerForAdmin(customer, options));
}

async function findCustomerById(tenantId, customerId, options = {}) {
  const customer = await Customer.findOne({ _id: customerId, tenantId })
    .select({ 'portalProfile.pinHash': 0 })
    .populate({ path: "plan", select: CUSTOMER_PLAN_FIELDS, match: { tenantId } })
    .lean();
  return serializeCustomerForAdmin(customer, options);
}

async function findCustomerByAccount(tenantId, accountNumber, options = {}) {
  const customer = await Customer.findOne({ accountNumber, tenantId })
    .select({ 'portalProfile.pinHash': 0 })
    .populate({ path: "plan", select: CUSTOMER_PLAN_FIELDS, match: { tenantId } })
    .lean();
  return serializeCustomerForAdmin(customer, options);
}

module.exports = {
  listCustomers,
  browseCustomers,
  searchCustomers,
  findCustomerById,
  findCustomerByAccount,
  serializeCustomerForAdmin,
};
