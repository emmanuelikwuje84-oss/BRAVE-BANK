"use strict";

require("dotenv").config();

const crypto = require("crypto");
const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

// ============================================================================
// Configuration
// ============================================================================
const PORT = Number(process.env.PORT || 3000);
const APP_NAME = (process.env.APP_NAME || "BRAVEBANK").trim() || "BRAVEBANK";
const APP_ENV = (process.env.APP_ENV || "development").trim().toLowerCase();
const SECRET_KEY =
  (process.env.SECRET_KEY || "").trim() ||
  "dev-only-insecure-key-change-before-production";
const ALGORITHM = "HS256";
const ACCESS_TOKEN_EXPIRE_MINUTES = Number(
  process.env.ACCESS_TOKEN_EXPIRE_MINUTES || 30
);
const REFRESH_TOKEN_EXPIRE_DAYS = Number(
  process.env.REFRESH_TOKEN_EXPIRE_DAYS || 7
);
const OTP_EXPIRE_SECONDS = Number(process.env.OTP_EXPIRE_SECONDS || 300);
const OTP_RESEND_COOLDOWN_SECONDS = Number(
  process.env.OTP_RESEND_COOLDOWN_SECONDS || 60
);
const OTP_MAX_ATTEMPTS = Number(process.env.OTP_MAX_ATTEMPTS || 5);

const EMAIL_PROVIDER = (process.env.EMAIL_PROVIDER || "mock").trim().toLowerCase();
const BREVO_API_KEY = (process.env.BREVO_API_KEY || "").trim();
const EMAIL_FROM_ADDRESS = (process.env.EMAIL_FROM_ADDRESS || "").trim();
const EMAIL_FROM_NAME = (process.env.EMAIL_FROM_NAME || "BraveBank").trim() || "BraveBank";
const BREVO_API_URL =
  (process.env.BREVO_API_URL || "https://api.brevo.com/v3/smtp/email").trim();

const DEFAULT_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://bravebank-frontend.onrender.com",
  "https://brave-bank.onrender.com",
];

function getAllowedOrigins() {
  const raw = [
    ...(process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(",")).split(","),
    process.env.FRONTEND_URL || "",
    process.env.RENDER_EXTERNAL_URL || "",
  ];
  const set = new Set();
  for (const item of raw) {
    const clean = String(item || "").trim().replace(/\/+$/, "");
    if (clean && clean !== "*") set.add(clean);
  }
  return set;
}
const ALLOWED_ORIGINS = getAllowedOrigins();

const ACCESS_COOKIE_NAME = "bb_access_token";
const REFRESH_COOKIE_NAME = "bb_refresh_token";
const CSRF_COOKIE_NAME = "bb_csrf_token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const FRONTEND_DIR = path.join(__dirname, "frontend");
const INITIAL_DEMO_BALANCE_KOBO = 500000 * 100; // NGN 500,000.00
const MAX_SINGLE_TX_KOBO = 100000000 * 100; // NGN 100,000,000.00

// ============================================================================
// In-Memory Data Store (Prototype Persistence)
// ============================================================================
const db = {
  users: new Map(), // id -> user
  usersByPhone: new Map(), // phone -> userId
  usersByEmail: new Map(), // email -> userId
  credentials: new Map(), // userId -> { passwordHash, failedLoginAttempts, lockedUntil }
  pins: new Map(), // userId -> { pinHash, failedAttempts, lockedUntil }
  otps: [], // [{ id, userId, phoneNumber, targetEmail, purpose, codeHash, attempts, maxAttempts, expiresAt, lastSentAt, verifiedAt, invalidatedAt, createdAt }]
  sessions: new Map(), // sessionId -> { id, userId, refreshTokenHash, userAgent, ipAddress, expiresAt, revokedAt, createdAt }
  accounts: new Map(), // accountId -> account
  accountsByNumber: new Map(), // accountNumber -> accountId
  accountsByUser: new Map(), // userId -> [accountId]
  transactions: new Map(), // txId -> tx
  transactionsByIdempotency: new Map(), // key -> txId
  ledgerEntries: [], // [{ id, transactionId, accountId, entryType, amountKobo, balanceBeforeKobo, balanceAfterKobo, description, createdAt }]
  banks: [
    { id: crypto.randomUUID(), code: "058", name: "Guaranty Trust Bank (GTBank)", nip_code: "000013", is_active: true },
    { id: crypto.randomUUID(), code: "011", name: "First Bank of Nigeria", nip_code: "000016", is_active: true },
    { id: crypto.randomUUID(), code: "033", name: "United Bank for Africa (UBA)", nip_code: "000004", is_active: true },
    { id: crypto.randomUUID(), code: "044", name: "Access Bank", nip_code: "000014", is_active: true },
    { id: crypto.randomUUID(), code: "057", name: "Zenith Bank", nip_code: "000015", is_active: true },
    { id: crypto.randomUUID(), code: "035", name: "Wema Bank", nip_code: "000017", is_active: true },
    { id: crypto.randomUUID(), code: "232", name: "Sterling Bank", nip_code: "000001", is_active: true },
    { id: crypto.randomUUID(), code: "070", name: "Fidelity Bank", nip_code: "000007", is_active: true },
    { id: crypto.randomUUID(), code: "214", name: "First City Monument Bank (FCMB)", nip_code: "000003", is_active: true },
    { id: crypto.randomUUID(), code: "090267", name: "Kuda Microfinance Bank", nip_code: "090267", is_active: true },
    { id: crypto.randomUUID(), code: "999992", name: "OPay Digital Services", nip_code: "100004", is_active: true },
    { id: crypto.randomUUID(), code: "999991", name: "PalmPay", nip_code: "100033", is_active: true },
  ],
  beneficiaries: new Map(), // id -> beneficiary
  savingsAccounts: new Map(), // userId -> savingsAccount
  savingsGoals: new Map(), // goalId -> goal
  savingsContributions: [], // [{ id, userId, goalId, savingsAccountId, transactionId, amountKobo, createdAt }]
  virtualCards: new Map(), // cardId -> card
  billPayments: [], // [{ id, userId, accountId, transactionId, category, provider, customerReference, amountKobo, tokenOrReceipt, status, createdAt }]
  notifications: [], // [{ id, userId, category, title, message, isRead, createdAt }]
  supportTickets: [], // [{ id, userId, reference, category, subject, message, status, adminResponse, createdAt }]
  auditLogs: [],
  rateLimits: new Map(),
};

const BILL_PROVIDERS = {
  airtime: ["MTN Nigeria", "Airtel Nigeria", "Glo Mobile", "9mobile"],
  data: ["MTN Data", "Airtel Data", "Glo Data", "9mobile Data"],
  electricity: [
    "IKEDC (Ikeja Electric)",
    "EKEDC (Eko Electric)",
    "AEDC (Abuja Electric)",
    "IBEDC",
  ],
  television: ["DStv", "GOtv", "StarTimes"],
  education: ["WAEC Result Checker", "JAMB e-PIN", "NECO Token"],
};

const FAQS = [
  {
    question: "Is BRAVEBANK a licensed commercial bank?",
    answer:
      "No. BRAVEBANK is a simulated Nigerian digital banking prototype built for demonstration and engineering evaluation. New accounts start with NGN 500,000.00 in simulated demo funds.",
  },
  {
    question: "How does BRAVEBANK registration and verification work?",
    answer:
      "Registration requires your personal details, Nigerian phone number, email address verification via a 6-digit Email OTP, and a 4-digit transaction PIN.",
  },
  {
    question: "How do I set or reset my 4-digit transaction PIN?",
    answer:
      "Open Settings -> Security & PIN to update an existing 4-digit PIN or reset via OTP.",
  },
  {
    question: "Are internal transfers instant, and can I transfer to external banks?",
    answer:
      "Internal transfers between BraveBank accounts are instant and atomic. External bank transfers are currently unavailable in this demo environment.",
  },
];

const EXTERNAL_TRANSFER_UNAVAILABLE_MESSAGE =
  "External bank transfers are currently unavailable. BraveBank cannot transfer real funds to other banks in this demo environment.";

// ============================================================================
// Helpers: Money, Validation, Hashing, JWT, Rate Limiting
// ============================================================================
class ApiError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

function toKobo(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return NaN;
  return Math.round(num * 100);
}

function formatDecimalString(kobo) {
  return (Number(kobo || 0) / 100).toFixed(2);
}

function formatNgnDisplay(kobo) {
  const val = Number(kobo || 0) / 100;
  return `NGN ${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function validatePositiveAmountKobo(rawAmount, label = "Amount") {
  const kobo = toKobo(rawAmount);
  if (!Number.isFinite(kobo) || kobo <= 0) {
    throw new ApiError(422, `${label} must be greater than zero.`);
  }
  if (kobo > MAX_SINGLE_TX_KOBO) {
    throw new ApiError(422, `${label} exceeds single-transaction prototype limit.`);
  }
  return kobo;
}

const NIGERIAN_PHONE_PATTERN = /^\+234(70|80|81|90|91)\d{8}$/;
function normalizeNigerianPhone(rawPhone) {
  if (!rawPhone || typeof rawPhone !== "string") {
    throw new Error("Phone number is required.");
  }
  const cleaned = rawPhone.trim().replace(/[\s\-()]+/g, "");
  let normalized;
  if (cleaned.startsWith("+2340") && cleaned.length === 14) {
    normalized = `+234${cleaned.slice(5)}`;
  } else if (cleaned.startsWith("+234")) {
    normalized = cleaned;
  } else if (cleaned.startsWith("2340") && cleaned.length === 14) {
    normalized = `+234${cleaned.slice(4)}`;
  } else if (cleaned.startsWith("234") && cleaned.length === 13) {
    normalized = `+${cleaned}`;
  } else if (cleaned.startsWith("0") && cleaned.length === 11) {
    normalized = `+234${cleaned.slice(1)}`;
  } else if (
    cleaned.length === 10 &&
    ["70", "80", "81", "90", "91"].includes(cleaned.slice(0, 2))
  ) {
    normalized = `+234${cleaned}`;
  } else {
    throw new Error(
      "Enter a valid Nigerian mobile number (e.g. 08012345678 or +2348012345678)."
    );
  }

  if (!NIGERIAN_PHONE_PATTERN.test(normalized)) {
    throw new Error(
      "Enter a valid Nigerian mobile number with prefix 070, 080, 081, 090, or 091."
    );
  }
  return normalized;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function validatePasswordStrength(password) {
  const pw = String(password || "");
  if (pw.length < 7) {
    throw new ApiError(422, "Password must be at least 7 characters long.");
  }
  if (!/[^A-Za-z0-9\s]/.test(pw)) {
    throw new ApiError(
      422,
      "Password must contain at least one symbol (e.g. !@#$%^&*)."
    );
  }
  return pw;
}

function maskEmail(email) {
  const cleaned = String(email || "").trim().toLowerCase();
  if (!cleaned.includes("@")) return cleaned;
  const [local, domain] = cleaned.split("@", 2);
  if (local.length <= 1) return `${local}***@${domain}`;
  if (local.length === 2) return `${local[0]}***${local[1]}@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

function hashSecret(plain) {
  return bcrypt.hashSync(plain, 10);
}

function verifySecret(plain, hashed) {
  if (!plain || !hashed) return false;
  return bcrypt.compareSync(plain, hashed);
}

function hashOtp(target, purpose, code) {
  return crypto
    .createHmac("sha256", SECRET_KEY)
    .update(`${target}:${purpose}:${code}`)
    .digest("hex");
}

function verifyOtpHash(target, purpose, code, expectedHash) {
  const computed = hashOtp(target, purpose, code);
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(expectedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function hashToken(rawToken) {
  return crypto
    .createHmac("sha256", SECRET_KEY)
    .update(String(rawToken))
    .digest("hex");
}

function createAccessToken(userId, sessionId) {
  return jwt.sign(
    {
      sub: userId,
      sid: sessionId,
      type: "access",
      jti: crypto.randomUUID(),
    },
    SECRET_KEY,
    { algorithm: ALGORITHM, expiresIn: `${ACCESS_TOKEN_EXPIRE_MINUTES}m` }
  );
}

function createRefreshToken(userId, sessionId) {
  const expiresInSeconds = REFRESH_TOKEN_EXPIRE_DAYS * 86400;
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
  const token = jwt.sign(
    {
      sub: userId,
      sid: sessionId,
      type: "refresh",
      jti: crypto.randomUUID(),
    },
    SECRET_KEY,
    { algorithm: ALGORITHM, expiresIn: expiresInSeconds }
  );
  return { token, expiresAt };
}

function createRegistrationPinToken(userId, email) {
  return jwt.sign(
    {
      sub: userId,
      email: email.trim().toLowerCase(),
      sid: crypto.randomUUID(),
      type: "register_pin",
      jti: crypto.randomUUID(),
    },
    SECRET_KEY,
    { algorithm: ALGORITHM, expiresIn: "30m" }
  );
}

function decodeJwtToken(token, expectedType = "access") {
  let payload;
  try {
    payload = jwt.verify(token, SECRET_KEY, { algorithms: [ALGORITHM] });
  } catch {
    throw new ApiError(401, "Invalid or expired authentication token");
  }
  if (!payload || payload.type !== expectedType || !payload.sub || !payload.sid) {
    throw new ApiError(401, "Invalid or expired authentication token");
  }
  return payload;
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function rateLimit(prefix, maxCalls, windowSeconds) {
  return (req, _res, next) => {
    const key = `${prefix}:${getClientIp(req)}`;
    const now = Date.now();
    const cutoff = now - windowSeconds * 1000;
    const arr = (db.rateLimits.get(key) || []).filter((ts) => ts >= cutoff);
    if (arr.length >= maxCalls) {
      return next(new ApiError(429, "Too many requests. Please wait and try again."));
    }
    arr.push(now);
    db.rateLimits.set(key, arr);
    next();
  };
}

function generateReference(prefix = "BBK") {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const datePart = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(
    d.getUTCDate()
  )}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  const randPart = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}-${datePart}-${randPart}`;
}

function generateUniqueAccountNumber() {
  for (let i = 0; i < 30; i += 1) {
    const num = `30${String(crypto.randomInt(0, 100000000)).padStart(8, "0")}`;
    if (!db.accountsByNumber.has(num)) return num;
  }
  throw new ApiError(500, "Unable to allocate unique BraveBank account number.");
}

function generateUniqueSavingsNumber() {
  const used = new Set(
    Array.from(db.savingsAccounts.values()).map((s) => s.accountNumber)
  );
  for (let i = 0; i < 30; i += 1) {
    const num = `80${String(crypto.randomInt(0, 100000000)).padStart(8, "0")}`;
    if (!used.has(num)) return num;
  }
  throw new ApiError(500, "Unable to allocate unique savings account number.");
}

// ============================================================================
// Email / OTP Helpers (Brevo HTTPS if configured, else Mock Dev Outbox)
// ============================================================================
function isBrevoConfigured() {
  return (
    EMAIL_PROVIDER === "brevo" &&
    Boolean(BREVO_API_KEY) &&
    isValidEmail(EMAIL_FROM_ADDRESS)
  );
}

async function dispatchOtpEmail(recipient, code, purpose) {
  if (isBrevoConfigured()) {
    const minutes = Math.max(1, Math.round(OTP_EXPIRE_SECONDS / 60));
    const subjectMap = {
      email_registration: "BraveBank — Your Email Verification Code",
      password_reset: "BraveBank — Your Password Reset Verification Code",
      pin_reset: "BraveBank — Your Transaction PIN Reset Verification Code",
    };
    const subject = subjectMap[purpose] || "BraveBank — Verify Your Email Address";
    const textContent = `Your BraveBank verification code is: ${code}\nThis verification code expires in ${minutes} minute(s). Do not share it with anyone.`;

    const resp = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "api-key": BREVO_API_KEY,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: EMAIL_FROM_NAME, email: EMAIL_FROM_ADDRESS },
        to: [{ email: recipient }],
        subject,
        textContent,
      }),
    });
    if (!resp.ok) {
      throw new ApiError(
        503,
        "Unable to deliver verification email via provider. Please try again later."
      );
    }
    return { deliveredVia: "brevo" };
  }

  // Mock provider in preview/local environment
  return { deliveredVia: "mock", demoCode: code };
}

async function issueEmailOtp(targetEmail, purpose, phoneNumber = "", userId = null) {
  const normalizedEmail = String(targetEmail).trim().toLowerCase();
  const now = new Date();

  const latest = db.otps
    .filter(
      (o) =>
        o.targetEmail === normalizedEmail &&
        o.purpose === purpose &&
        !o.invalidatedAt &&
        !o.verifiedAt
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0];

  if (latest) {
    const elapsedSec = (now.getTime() - latest.lastSentAt.getTime()) / 1000;
    if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
      const remaining = Math.floor(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec) + 1;
      throw new ApiError(
        429,
        `Please wait ${remaining} seconds before requesting a new verification code.`
      );
    }
  }

  for (const o of db.otps) {
    if (
      o.targetEmail === normalizedEmail &&
      o.purpose === purpose &&
      !o.invalidatedAt &&
      !o.verifiedAt
    ) {
      o.invalidatedAt = now;
    }
  }

  const rawCode = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const record = {
    id: crypto.randomUUID(),
    userId,
    phoneNumber: String(phoneNumber || "").slice(0, 20),
    targetEmail: normalizedEmail,
    purpose,
    codeHash: hashOtp(normalizedEmail, purpose, rawCode),
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    expiresAt: new Date(now.getTime() + OTP_EXPIRE_SECONDS * 1000),
    lastSentAt: now,
    verifiedAt: null,
    invalidatedAt: null,
    createdAt: now,
  };
  db.otps.push(record);

  const dispatchResult = await dispatchOtpEmail(normalizedEmail, rawCode, purpose);
  return { record, dispatchResult };
}

function verifyEmailOtpCode(targetEmail, purpose, code) {
  const normalizedEmail = String(targetEmail).trim().toLowerCase();
  const now = new Date();
  const record = db.otps
    .filter(
      (o) =>
        o.targetEmail === normalizedEmail &&
        o.purpose === purpose &&
        !o.invalidatedAt &&
        !o.verifiedAt
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0];

  if (!record) {
    throw new ApiError(
      400,
      "No active email verification code found. Please request a new code."
    );
  }
  if (record.expiresAt <= now) {
    record.invalidatedAt = now;
    throw new ApiError(400, "Verification code has expired. Please request a new code.");
  }
  if (record.attempts >= record.maxAttempts) {
    record.invalidatedAt = now;
    throw new ApiError(
      400,
      "Maximum OTP verification attempts exceeded. Please request a new code."
    );
  }
  if (!verifyOtpHash(normalizedEmail, purpose, String(code).trim(), record.codeHash)) {
    record.attempts += 1;
    if (record.attempts >= record.maxAttempts) {
      record.invalidatedAt = now;
    }
    const remaining = Math.max(0, record.maxAttempts - record.attempts);
    throw new ApiError(400, `Invalid verification code. ${remaining} attempt(s) remaining.`);
  }
  record.verifiedAt = now;
  return record;
}

// ============================================================================
// Domain Helpers & Serialization
// ============================================================================
function getPrimaryAccount(userId) {
  const ids = db.accountsByUser.get(userId) || [];
  if (!ids.length) return null;
  return db.accounts.get(ids[0]) || null;
}

function getOrCreateSavingsAccount(userId) {
  let savings = db.savingsAccounts.get(userId);
  if (!savings) {
    savings = {
      id: crypto.randomUUID(),
      userId,
      accountNumber: generateUniqueSavingsNumber(),
      balanceKobo: 0,
      annualInterestRate: "12.50",
      accruedInterestKobo: 0,
      createdAt: new Date(),
    };
    db.savingsAccounts.set(userId, savings);
  }
  return savings;
}

function createNotification(userId, category, title, message) {
  const n = {
    id: crypto.randomUUID(),
    userId,
    category,
    title,
    message,
    isRead: false,
    createdAt: new Date(),
  };
  db.notifications.unshift(n);
  return n;
}

function logAudit(action, resourceType, userId = null, resourceId = null, ipAddress = null, details = null) {
  db.auditLogs.push({
    id: crypto.randomUUID(),
    userId,
    action,
    resourceType,
    resourceId,
    ipAddress,
    details,
    createdAt: new Date(),
  });
}

function serializeUserProfile(user) {
  const acct = getPrimaryAccount(user.id);
  const hasPin = db.pins.has(user.id);
  return {
    id: user.id,
    first_name: user.firstName,
    surname: user.surname,
    phone_number: user.phoneNumber,
    email: user.email,
    phone_verified: user.phoneVerified,
    email_verified: user.emailVerified,
    has_transaction_pin: hasPin,
    account_number: acct ? acct.accountNumber : null,
    created_at: user.createdAt.toISOString(),
  };
}

function serializeAccount(acct) {
  return {
    id: acct.id,
    account_number: acct.accountNumber,
    account_name: acct.accountName,
    currency: acct.currency,
    available_balance: formatDecimalString(acct.availableBalanceKobo),
    ledger_balance: formatDecimalString(acct.ledgerBalanceKobo),
    status: acct.status,
    demo_funded: Boolean(acct.demoFunded),
    created_at: acct.createdAt.toISOString(),
  };
}

function serializeTransaction(tx) {
  return {
    id: tx.id,
    reference: tx.reference,
    category: tx.category,
    direction: tx.direction,
    amount: formatDecimalString(tx.amountKobo),
    fee: formatDecimalString(tx.feeKobo || 0),
    currency: tx.currency,
    status: tx.status,
    narration: tx.narration,
    counterparty_name: tx.counterpartyName || null,
    counterparty_account: tx.counterpartyAccount || null,
    counterparty_bank: tx.counterpartyBank || null,
    metadata_json: tx.metadataJson || null,
    created_at: tx.createdAt.toISOString(),
  };
}

function isRegistrationComplete(user) {
  return (
    db.pins.has(user.id) &&
    Boolean(getPrimaryAccount(user.id)) &&
    (user.emailVerified || user.phoneVerified)
  );
}

// ============================================================================
// Ledger Operations
// ============================================================================
function verifyTransactionPinOrThrow(userId, rawPin) {
  const pinRec = db.pins.get(userId);
  if (!pinRec) {
    throw new ApiError(
      400,
      "Please set your 4-digit transaction PIN in Settings before making transfers or withdrawals."
    );
  }
  const now = new Date();
  if (pinRec.lockedUntil && pinRec.lockedUntil > now) {
    throw new ApiError(
      423,
      "Transaction PIN is temporarily locked due to multiple invalid attempts. Try again later."
    );
  }
  if (!verifySecret(String(rawPin || ""), pinRec.pinHash)) {
    pinRec.failedAttempts += 1;
    if (pinRec.failedAttempts >= 5) {
      pinRec.lockedUntil = new Date(now.getTime() + 15 * 60 * 1000);
    }
    throw new ApiError(401, "Invalid 4-digit transaction PIN.");
  }
  pinRec.failedAttempts = 0;
  pinRec.lockedUntil = null;
}

function creditInitialDemoBalance(user, account, ipAddress = null) {
  const demoKey = `demo-init-${account.id}`;
  if (db.transactionsByIdempotency.has(demoKey)) {
    account.demoFunded = true;
    return null;
  }
  if (account.demoFunded) return null;

  const before = account.availableBalanceKobo;
  const after = before + INITIAL_DEMO_BALANCE_KOBO;
  account.availableBalanceKobo = after;
  account.ledgerBalanceKobo += INITIAL_DEMO_BALANCE_KOBO;
  account.demoFunded = true;

  const tx = {
    id: crypto.randomUUID(),
    reference: generateReference("DMO"),
    idempotencyKey: demoKey,
    accountId: account.id,
    userId: user.id,
    category: "demo_funding",
    direction: "credit",
    amountKobo: INITIAL_DEMO_BALANCE_KOBO,
    feeKobo: 0,
    currency: "NGN",
    status: "completed",
    narration: "Initial Demo Balance (Simulated Funds)",
    counterpartyName: "BRAVEBANK DEMO TREASURY",
    counterpartyAccount: account.accountNumber,
    counterpartyBank: "BRAVEBANK (Simulated)",
    metadataJson: { simulated: true, demo_initial_funding: true },
    createdAt: new Date(),
  };
  db.transactions.set(tx.id, tx);
  db.transactionsByIdempotency.set(demoKey, tx.id);

  db.ledgerEntries.push({
    id: crypto.randomUUID(),
    transactionId: tx.id,
    accountId: account.id,
    entryType: "credit",
    amountKobo: INITIAL_DEMO_BALANCE_KOBO,
    balanceBeforeKobo: before,
    balanceAfterKobo: after,
    description: "Initial Demo Balance (Simulated Funds)",
    createdAt: new Date(),
  });

  createNotification(
    user.id,
    "transaction",
    "Initial Demo Balance Credited",
    `Your demo account ${account.accountNumber} has been initialized with ${formatNgnDisplay(
      INITIAL_DEMO_BALANCE_KOBO
    )} in simulated funds. Ref: ${tx.reference}`
  );
  logAudit("account.demo_funded", "transaction", user.id, tx.id, ipAddress, {
    amount: formatDecimalString(INITIAL_DEMO_BALANCE_KOBO),
    reference: tx.reference,
  });
  return tx;
}

function executeDeposit({
  user,
  account,
  amountKobo,
  narration = "Simulated NGN Deposit",
  category = "deposit",
  idempotencyKey = null,
  ipAddress = null,
  metadata = null,
}) {
  if (idempotencyKey && db.transactionsByIdempotency.has(idempotencyKey)) {
    const existing = db.transactions.get(db.transactionsByIdempotency.get(idempotencyKey));
    if (existing && existing.userId !== user.id) {
      throw new ApiError(409, "Duplicate reference.");
    }
    if (existing) return existing;
  }

  if (account.status !== "active") {
    throw new ApiError(403, "Account is currently frozen or inactive.");
  }

  const before = account.availableBalanceKobo;
  const after = before + amountKobo;
  account.availableBalanceKobo = after;
  account.ledgerBalanceKobo += amountKobo;

  const tx = {
    id: crypto.randomUUID(),
    reference: generateReference("DEP"),
    idempotencyKey: idempotencyKey || null,
    accountId: account.id,
    userId: user.id,
    category,
    direction: "credit",
    amountKobo,
    feeKobo: 0,
    currency: "NGN",
    status: "completed",
    narration,
    counterpartyName: `${user.firstName} ${user.surname}`,
    counterpartyAccount: account.accountNumber,
    counterpartyBank: "BRAVEBANK (Simulated)",
    metadataJson: metadata || { simulated: true },
    createdAt: new Date(),
  };
  db.transactions.set(tx.id, tx);
  if (idempotencyKey) db.transactionsByIdempotency.set(idempotencyKey, tx.id);

  db.ledgerEntries.push({
    id: crypto.randomUUID(),
    transactionId: tx.id,
    accountId: account.id,
    entryType: "credit",
    amountKobo,
    balanceBeforeKobo: before,
    balanceAfterKobo: after,
    description: narration,
    createdAt: new Date(),
  });

  createNotification(
    user.id,
    "transaction",
    "Account Credited",
    `Your account ${account.accountNumber} was credited with ${formatNgnDisplay(
      amountKobo
    )}. Ref: ${tx.reference}`
  );
  logAudit("account.deposit", "transaction", user.id, tx.id, ipAddress, {
    amount: formatDecimalString(amountKobo),
    reference: tx.reference,
  });
  return tx;
}

function executeDebit({
  user,
  account,
  amountKobo,
  pin,
  category,
  narration,
  counterpartyName = null,
  counterpartyAccount = null,
  counterpartyBank = null,
  idempotencyKey = null,
  ipAddress = null,
  metadata = null,
  auditAction = "account.debit",
  notificationTitle = "Account Debited",
}) {
  if (idempotencyKey && db.transactionsByIdempotency.has(idempotencyKey)) {
    const existing = db.transactions.get(db.transactionsByIdempotency.get(idempotencyKey));
    if (existing && existing.userId !== user.id) {
      throw new ApiError(409, "Duplicate reference.");
    }
    if (existing) return existing;
  }

  verifyTransactionPinOrThrow(user.id, pin);

  if (account.status !== "active") {
    throw new ApiError(403, "Account is currently frozen or inactive.");
  }

  const before = account.availableBalanceKobo;
  if (before < amountKobo) {
    throw new ApiError(400, "Insufficient balance for this transaction.");
  }

  const after = before - amountKobo;
  account.availableBalanceKobo = after;
  account.ledgerBalanceKobo -= amountKobo;

  const tx = {
    id: crypto.randomUUID(),
    reference: generateReference("TXN"),
    idempotencyKey: idempotencyKey || null,
    accountId: account.id,
    userId: user.id,
    category,
    direction: "debit",
    amountKobo,
    feeKobo: 0,
    currency: "NGN",
    status: "completed",
    narration,
    counterpartyName,
    counterpartyAccount,
    counterpartyBank,
    metadataJson: metadata || { simulated: true },
    createdAt: new Date(),
  };
  db.transactions.set(tx.id, tx);
  if (idempotencyKey) db.transactionsByIdempotency.set(idempotencyKey, tx.id);

  db.ledgerEntries.push({
    id: crypto.randomUUID(),
    transactionId: tx.id,
    accountId: account.id,
    entryType: "debit",
    amountKobo,
    balanceBeforeKobo: before,
    balanceAfterKobo: after,
    description: narration,
    createdAt: new Date(),
  });

  createNotification(
    user.id,
    "transaction",
    notificationTitle,
    `${formatNgnDisplay(amountKobo)} was debited from ${account.accountNumber}. Ref: ${tx.reference}`
  );
  logAudit(auditAction, "transaction", user.id, tx.id, ipAddress, {
    amount: formatDecimalString(amountKobo),
    category,
    reference: tx.reference,
  });
  return tx;
}

function executeInternalTransfer({
  sender,
  senderAccount,
  recipientAccount,
  amountKobo,
  pin,
  narration = "BraveBank Transfer",
  idempotencyKey = null,
  ipAddress = null,
}) {
  if (senderAccount.id === recipientAccount.id) {
    throw new ApiError(400, "You cannot transfer funds to the same account.");
  }

  if (idempotencyKey && db.transactionsByIdempotency.has(idempotencyKey)) {
    const existing = db.transactions.get(db.transactionsByIdempotency.get(idempotencyKey));
    if (existing && existing.userId !== sender.id) {
      throw new ApiError(409, "Duplicate reference.");
    }
    if (existing) return existing;
  }

  verifyTransactionPinOrThrow(sender.id, pin);

  if (senderAccount.status !== "active") {
    throw new ApiError(403, "Account is currently frozen or inactive.");
  }
  const recipientUser = db.users.get(recipientAccount.userId);
  if (recipientAccount.status !== "active" || !recipientUser || !recipientUser.isActive) {
    throw new ApiError(400, "Recipient account is inactive or unavailable.");
  }

  const senderBefore = senderAccount.availableBalanceKobo;
  if (senderBefore < amountKobo) {
    throw new ApiError(400, "Insufficient balance for this transfer.");
  }

  const recipientBefore = recipientAccount.availableBalanceKobo;
  const senderAfter = senderBefore - amountKobo;
  const recipientAfter = recipientBefore + amountKobo;

  senderAccount.availableBalanceKobo = senderAfter;
  senderAccount.ledgerBalanceKobo -= amountKobo;
  recipientAccount.availableBalanceKobo = recipientAfter;
  recipientAccount.ledgerBalanceKobo += amountKobo;

  const baseRef = generateReference("TRF");
  const now = new Date();
  const debitTx = {
    id: crypto.randomUUID(),
    reference: baseRef,
    idempotencyKey: idempotencyKey || null,
    accountId: senderAccount.id,
    userId: sender.id,
    category: "internal_transfer",
    direction: "debit",
    amountKobo,
    feeKobo: 0,
    currency: "NGN",
    status: "completed",
    narration,
    counterpartyName: recipientAccount.accountName,
    counterpartyAccount: recipientAccount.accountNumber,
    counterpartyBank: "BRAVEBANK",
    metadataJson: { simulated: true, transfer_type: "internal" },
    createdAt: now,
  };
  const creditTx = {
    id: crypto.randomUUID(),
    reference: `${baseRef}-CR`,
    idempotencyKey: null,
    accountId: recipientAccount.id,
    userId: recipientAccount.userId,
    category: "internal_transfer",
    direction: "credit",
    amountKobo,
    feeKobo: 0,
    currency: "NGN",
    status: "completed",
    narration,
    counterpartyName: senderAccount.accountName,
    counterpartyAccount: senderAccount.accountNumber,
    counterpartyBank: "BRAVEBANK",
    metadataJson: { simulated: true, transfer_type: "internal", paired_reference: baseRef },
    createdAt: now,
  };

  db.transactions.set(debitTx.id, debitTx);
  db.transactions.set(creditTx.id, creditTx);
  if (idempotencyKey) db.transactionsByIdempotency.set(idempotencyKey, debitTx.id);

  db.ledgerEntries.push(
    {
      id: crypto.randomUUID(),
      transactionId: debitTx.id,
      accountId: senderAccount.id,
      entryType: "debit",
      amountKobo,
      balanceBeforeKobo: senderBefore,
      balanceAfterKobo: senderAfter,
      description: `Transfer to ${recipientAccount.accountNumber}: ${narration}`,
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      transactionId: creditTx.id,
      accountId: recipientAccount.id,
      entryType: "credit",
      amountKobo,
      balanceBeforeKobo: recipientBefore,
      balanceAfterKobo: recipientAfter,
      description: `Transfer from ${senderAccount.accountNumber}: ${narration}`,
      createdAt: now,
    }
  );

  createNotification(
    sender.id,
    "transaction",
    "Transfer Sent",
    `Sent ${formatNgnDisplay(amountKobo)} to ${recipientAccount.accountName} (${recipientAccount.accountNumber}). Ref: ${baseRef}`
  );
  createNotification(
    recipientAccount.userId,
    "transaction",
    "Transfer Received",
    `Received ${formatNgnDisplay(amountKobo)} from ${senderAccount.accountName} (${senderAccount.accountNumber}). Ref: ${creditTx.reference}`
  );
  logAudit("transfer.internal", "transaction", sender.id, debitTx.id, ipAddress, {
    amount: formatDecimalString(amountKobo),
    from_account: senderAccount.accountNumber,
    to_account: recipientAccount.accountNumber,
    reference: baseRef,
  });

  return debitTx;
}

// ============================================================================
// Cookie & Session Auth Helpers
// ============================================================================
function isHttpsRequest(req) {
  const fwd = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  return APP_ENV === "production" || req.secure || fwd === "https";
}

function appendPartitionedCookies(res) {
  const existing = res.getHeader("Set-Cookie");
  if (!existing) return;
  const list = Array.isArray(existing) ? existing : [String(existing)];
  res.setHeader(
    "Set-Cookie",
    list.map((c) => (c.toLowerCase().includes("partitioned") ? c : `${c}; Partitioned`))
  );
}

function setSessionCookies(req, res, accessToken, refreshToken, keepSignedIn = true) {
  const isHttps = isHttpsRequest(req);
  const sameSite = isHttps ? "none" : "lax";
  const csrfToken = crypto.randomBytes(24).toString("base64url");

  const accessOpts = {
    httpOnly: true,
    secure: isHttps,
    sameSite,
    path: "/",
  };
  const refreshOpts = {
    httpOnly: true,
    secure: isHttps,
    sameSite,
    path: "/api/auth",
  };
  const csrfOpts = {
    httpOnly: false,
    secure: isHttps,
    sameSite,
    path: "/",
  };

  if (keepSignedIn) {
    accessOpts.maxAge = ACCESS_TOKEN_EXPIRE_MINUTES * 60 * 1000;
    refreshOpts.maxAge = REFRESH_TOKEN_EXPIRE_DAYS * 86400 * 1000;
    csrfOpts.maxAge = REFRESH_TOKEN_EXPIRE_DAYS * 86400 * 1000;
  }

  res.cookie(ACCESS_COOKIE_NAME, accessToken, accessOpts);
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshOpts);
  res.cookie(CSRF_COOKIE_NAME, csrfToken, csrfOpts);
  if (isHttps) appendPartitionedCookies(res);
  return csrfToken;
}

function clearSessionCookies(req, res) {
  const isHttps = isHttpsRequest(req);
  const sameSite = isHttps ? "none" : "lax";
  res.clearCookie(ACCESS_COOKIE_NAME, { path: "/", secure: isHttps, sameSite });
  res.clearCookie(REFRESH_COOKIE_NAME, { path: "/api/auth", secure: isHttps, sameSite });
  res.clearCookie(CSRF_COOKIE_NAME, { path: "/", secure: isHttps, sameSite });
  if (isHttps) appendPartitionedCookies(res);
}

function issueSessionTokens(user, req, res, keepSignedIn = true) {
  const sessionId = crypto.randomUUID();
  const { token: refreshToken, expiresAt } = createRefreshToken(user.id, sessionId);
  db.sessions.set(sessionId, {
    id: sessionId,
    userId: user.id,
    refreshTokenHash: hashToken(refreshToken),
    keepSignedIn: Boolean(keepSignedIn),
    userAgent: String(req.headers["user-agent"] || "").slice(0, 255) || null,
    ipAddress: getClientIp(req),
    expiresAt,
    revokedAt: null,
    createdAt: new Date(),
  });
  const accessToken = createAccessToken(user.id, sessionId);
  const csrfToken = setSessionCookies(req, res, accessToken, refreshToken, Boolean(keepSignedIn));
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: "bearer",
    expires_in: ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    keep_signed_in: Boolean(keepSignedIn),
    csrf_token: csrfToken,
    user: serializeUserProfile(user),
  };
}

function requireAuth(req, _res, next) {
  try {
    let rawToken = null;
    let usingCookie = false;

    const authHeader = req.headers.authorization || "";
    if (authHeader.toLowerCase().startsWith("bearer ")) {
      rawToken = authHeader.slice(7).trim();
    } else if (req.cookies && req.cookies[ACCESS_COOKIE_NAME]) {
      rawToken = req.cookies[ACCESS_COOKIE_NAME];
      usingCookie = true;
    }

    if (!rawToken) {
      throw new ApiError(401, "Authentication required");
    }

    if (usingCookie && !SAFE_METHODS.has(req.method.toUpperCase())) {
      const csrfCookie = (req.cookies && req.cookies[CSRF_COOKIE_NAME]) || "";
      const csrfHeader = req.headers["x-csrf-token"] || "";
      if (
        !csrfCookie ||
        !csrfHeader ||
        csrfCookie.length !== csrfHeader.length ||
        !crypto.timingSafeEqual(Buffer.from(csrfCookie), Buffer.from(csrfHeader))
      ) {
        throw new ApiError(403, "CSRF validation failed. Refresh and try again.");
      }
    }

    const payload = decodeJwtToken(rawToken, "access");
    const session = db.sessions.get(payload.sid);
    const now = new Date();
    if (
      !session ||
      session.userId !== payload.sub ||
      session.revokedAt !== null ||
      session.expiresAt <= now
    ) {
      throw new ApiError(401, "Session expired or revoked. Please sign in again.");
    }

    const user = db.users.get(payload.sub);
    if (!user || !user.isActive) {
      throw new ApiError(401, "Account is inactive or unavailable");
    }

    req.currentUser = user;
    req.currentSession = session;
    next();
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// Seed Two Demo Customer Accounts (Leaves 08012345678 free for registration)
// ============================================================================
function seedDemoCustomer({
  firstName,
  surname,
  phoneNumber,
  email,
  password,
  pin,
  accountNumber,
  savingsNumber,
}) {
  const userId = crypto.randomUUID();
  const now = new Date();
  const user = {
    id: userId,
    firstName,
    surname,
    phoneNumber,
    email,
    phoneVerified: true,
    emailVerified: true,
    isActive: true,
    createdAt: now,
  };
  db.users.set(userId, user);
  db.usersByPhone.set(phoneNumber, userId);
  db.usersByEmail.set(email, userId);
  db.credentials.set(userId, {
    passwordHash: hashSecret(password),
    failedLoginAttempts: 0,
    lockedUntil: null,
  });
  db.pins.set(userId, {
    pinHash: hashSecret(pin),
    failedAttempts: 0,
    lockedUntil: null,
  });

  const acctId = crypto.randomUUID();
  const account = {
    id: acctId,
    userId,
    accountNumber,
    accountName: `${firstName} ${surname}`.toUpperCase(),
    currency: "NGN",
    availableBalanceKobo: 0,
    ledgerBalanceKobo: 0,
    status: "active",
    demoFunded: false,
    createdAt: now,
  };
  db.accounts.set(acctId, account);
  db.accountsByNumber.set(accountNumber, acctId);
  db.accountsByUser.set(userId, [acctId]);

  db.savingsAccounts.set(userId, {
    id: crypto.randomUUID(),
    userId,
    accountNumber: savingsNumber,
    balanceKobo: 0,
    annualInterestRate: "12.50",
    accruedInterestKobo: 0,
    createdAt: now,
  });

  createNotification(
    userId,
    "account",
    "Welcome to BRAVEBANK",
    `Your BraveBank NGN account ${accountNumber} is active and ready. Banking Without Limits!`
  );
  creditInitialDemoBalance(user, account, "127.0.0.1");
}

seedDemoCustomer({
  firstName: "Amara",
  surname: "Okafor",
  phoneNumber: "+2348099990001",
  email: "amara@bravebank.ng",
  password: "Password@123",
  pin: "1234",
  accountNumber: "3099990001",
  savingsNumber: "8099990001",
});
seedDemoCustomer({
  firstName: "Chidi",
  surname: "Adeyemi",
  phoneNumber: "+2348099990002",
  email: "chidi@bravebank.ng",
  password: "Password@123",
  pin: "1234",
  accountNumber: "3099990002",
  savingsNumber: "8099990002",
});

// ============================================================================
// Express App & Middleware
// ============================================================================
const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// CORS handling matching FastAPI backend
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const host = req.headers.host;
  const sameOrigin =
    origin && host && (origin === `https://${host}` || origin === `http://${host}`);

  if (origin && (ALLOWED_ORIGINS.has(origin) || sameOrigin || origin.endsWith(".run.app"))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, X-CSRF-Token, X-Requested-With"
    );
    res.setHeader("Vary", "Origin");
  }
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

// ============================================================================
// API Routes: Health
// ============================================================================
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: APP_NAME,
    environment: APP_ENV,
    database: "Connected (In-Memory Prototype Store)",
    schema_ready: true,
    alembic_revision: "node-memory-v1",
    primary_currency: "NGN",
  });
});

// ============================================================================
// API Routes: Auth & Registration
// ============================================================================
app.post("/api/auth/register/start", rateLimit("register_start", 12, 60), async (req, res, next) => {
  try {
    const firstName = String(req.body?.first_name || "").trim();
    const surname = String(req.body?.surname || "").trim();
    const rawPhone = String(req.body?.phone_number || "");
    const emailValue = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const confirmPassword = String(req.body?.confirm_password || "");

    if (firstName.length < 2 || surname.length < 2) {
      throw new ApiError(422, "First name and surname must be at least 2 characters.");
    }
    let phone;
    try {
      phone = normalizeNigerianPhone(rawPhone);
    } catch (e) {
      throw new ApiError(422, e.message);
    }
    if (!isValidEmail(emailValue)) {
      throw new ApiError(422, "A valid email address is required.");
    }
    validatePasswordStrength(password);
    if (password !== confirmPassword) {
      throw new ApiError(422, "Password and confirm password do not match.");
    }

    const existingPhoneId = db.usersByPhone.get(phone);
    const existingEmailId = db.usersByEmail.get(emailValue);
    const existingPhone = existingPhoneId ? db.users.get(existingPhoneId) : null;
    const existingEmail = existingEmailId ? db.users.get(existingEmailId) : null;

    if (existingPhone && isRegistrationComplete(existingPhone)) {
      throw new ApiError(409, "An account with this Nigerian phone number already exists.");
    }
    if (existingEmail && isRegistrationComplete(existingEmail)) {
      throw new ApiError(409, "This email address is already registered to a BraveBank account.");
    }
    if (existingPhone && existingEmail && existingPhone.id !== existingEmail.id) {
      throw new ApiError(409, "This email address belongs to another pending registration.");
    }

    let user;
    if (existingEmail && !existingPhone) {
      user = existingEmail;
      db.usersByPhone.delete(user.phoneNumber);
      user.phoneNumber = phone;
      db.usersByPhone.set(phone, user.id);
    } else if (existingPhone) {
      user = existingPhone;
    } else {
      user = {
        id: crypto.randomUUID(),
        firstName,
        surname,
        phoneNumber: phone,
        email: emailValue,
        phoneVerified: false,
        emailVerified: false,
        isActive: true,
        createdAt: new Date(),
      };
      db.users.set(user.id, user);
      db.usersByPhone.set(phone, user.id);
      db.usersByEmail.set(emailValue, user.id);
    }

    if (user.email !== emailValue) {
      const now = new Date();
      for (const o of db.otps) {
        if (
          o.userId === user.id &&
          o.purpose === "email_registration" &&
          !o.invalidatedAt &&
          !o.verifiedAt
        ) {
          o.invalidatedAt = now;
        }
      }
      db.usersByEmail.delete(user.email);
      user.email = emailValue;
      user.emailVerified = false;
      db.usersByEmail.set(emailValue, user.id);
    }

    user.firstName = firstName;
    user.surname = surname;
    db.credentials.set(user.id, {
      passwordHash: hashSecret(password),
      failedLoginAttempts: 0,
      lockedUntil: null,
    });

    const { dispatchResult } = await issueEmailOtp(
      emailValue,
      "email_registration",
      phone,
      user.id
    );
    logAudit(
      "user.registration_started",
      "user",
      user.id,
      user.id,
      getClientIp(req),
      { email: emailValue }
    );

    const demoNote = dispatchResult.demoCode
      ? ` (Demo OTP: ${dispatchResult.demoCode})`
      : "";

    res.status(201).json({
      step: "verify_email",
      message: `Verification code request accepted for your email address. Check your inbox or spam folder.${demoNote}`,
      email: emailValue,
      masked_email: maskEmail(emailValue),
      phone_number: phone,
      otp_expires_in_seconds: OTP_EXPIRE_SECONDS,
      resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
    });
  } catch (err) {
    next(err);
  }
});

app.post(
  "/api/auth/register/resend-email-otp",
  rateLimit("register_resend_email_otp", 6, 60),
  async (req, res, next) => {
    try {
      const emailValue = String(req.body?.email || "").trim().toLowerCase();
      const userId = db.usersByEmail.get(emailValue);
      const user = userId ? db.users.get(userId) : null;
      if (!user) {
        throw new ApiError(404, "No pending registration found for this email address.");
      }
      if (isRegistrationComplete(user)) {
        throw new ApiError(409, "Account is already verified and active. Please login.");
      }

      const { dispatchResult } = await issueEmailOtp(
        emailValue,
        "email_registration",
        user.phoneNumber,
        user.id
      );
      const demoNote = dispatchResult.demoCode
        ? ` (Demo OTP: ${dispatchResult.demoCode})`
        : "";

      res.json({
        message: `A new 6-digit verification code request was accepted for your email.${demoNote}`,
        email: emailValue,
        masked_email: maskEmail(emailValue),
        otp_expires_in_seconds: OTP_EXPIRE_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  "/api/auth/register/verify-email",
  rateLimit("register_verify_email", 12, 60),
  (req, res, next) => {
    try {
      const emailValue = String(req.body?.email || "").trim().toLowerCase();
      const code = String(req.body?.code || "").trim();
      if (!/^\d{6}$/.test(code)) {
        throw new ApiError(422, "Verification code must be 6 numeric digits.");
      }
      const userId = db.usersByEmail.get(emailValue);
      const user = userId ? db.users.get(userId) : null;
      if (!user) {
        throw new ApiError(404, "No pending registration found for this email address.");
      }

      verifyEmailOtpCode(emailValue, "email_registration", code);
      user.emailVerified = true;
      const regToken = createRegistrationPinToken(user.id, emailValue);
      logAudit("user.email_verified", "user", user.id, user.id, getClientIp(req), {
        email: emailValue,
      });

      res.json({
        step: "set_pin",
        message: "Email verified successfully. Create your 4-digit transaction PIN.",
        email: emailValue,
        masked_email: maskEmail(emailValue),
        email_verified: user.emailVerified,
        phone_verified: user.phoneVerified,
        registration_token: regToken,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  "/api/auth/register/set-pin",
  rateLimit("register_set_pin", 10, 60),
  (req, res, next) => {
    try {
      const regToken = String(req.body?.registration_token || "");
      const pin = String(req.body?.pin || "").trim();
      const confirmPin = String(req.body?.confirm_pin || "").trim();
      if (!/^\d{4}$/.test(pin) || pin !== confirmPin) {
        throw new ApiError(422, "Transaction PIN must be 4 digits and match confirmation.");
      }

      const claims = decodeJwtToken(regToken, "register_pin");
      if (!claims.email) {
        throw new ApiError(401, "Invalid or expired registration verification token.");
      }
      const user = db.users.get(claims.sub);
      if (!user || (user.email || "").toLowerCase() !== String(claims.email).toLowerCase()) {
        throw new ApiError(401, "Invalid registration setup session.");
      }
      if (!user.emailVerified) {
        throw new ApiError(403, "Email must be verified before setting a transaction PIN.");
      }
      if (isRegistrationComplete(user)) {
        throw new ApiError(409, "Registration is already complete. Please login.");
      }

      if (!db.pins.has(user.id)) {
        db.pins.set(user.id, {
          pinHash: hashSecret(pin),
          failedAttempts: 0,
          lockedUntil: null,
        });
      }

      let primaryAccount = getPrimaryAccount(user.id);
      if (!primaryAccount) {
        const accountNumber = generateUniqueAccountNumber();
        primaryAccount = {
          id: crypto.randomUUID(),
          userId: user.id,
          accountNumber,
          accountName: `${user.firstName} ${user.surname}`.toUpperCase(),
          currency: "NGN",
          availableBalanceKobo: 0,
          ledgerBalanceKobo: 0,
          status: "active",
          demoFunded: false,
          createdAt: new Date(),
        };
        db.accounts.set(primaryAccount.id, primaryAccount);
        db.accountsByNumber.set(accountNumber, primaryAccount.id);
        db.accountsByUser.set(user.id, [primaryAccount.id]);
      }

      getOrCreateSavingsAccount(user.id);

      createNotification(
        user.id,
        "account",
        "Welcome to BRAVEBANK",
        `Your BraveBank NGN account ${primaryAccount.accountNumber} is active and ready. Banking Without Limits!`
      );
      creditInitialDemoBalance(user, primaryAccount, getClientIp(req));
      const tokens = issueSessionTokens(user, req, res);
      logAudit("user.registered", "user", user.id, user.id, getClientIp(req), {
        account_number: primaryAccount.accountNumber,
        email_verified: user.emailVerified,
      });

      res.status(201).json(tokens);
    } catch (err) {
      next(err);
    }
  }
);

app.post("/api/auth/register/resume", rateLimit("register_resume", 10, 60), async (req, res, next) => {
  try {
    let phone;
    try {
      phone = normalizeNigerianPhone(String(req.body?.phone_number || ""));
    } catch (e) {
      throw new ApiError(422, e.message);
    }
    const password = String(req.body?.password || "");
    const userId = db.usersByPhone.get(phone);
    const user = userId ? db.users.get(userId) : null;
    const cred = user ? db.credentials.get(user.id) : null;
    if (!user || !cred || !verifySecret(password, cred.passwordHash)) {
      throw new ApiError(401, "Invalid phone number or password.");
    }
    if (isRegistrationComplete(user)) {
      return res.json({ step: "login", message: "Account setup is already complete." });
    }
    if (!user.email) {
      throw new ApiError(
        400,
        "No email address on file for this pending registration. Please start registration again."
      );
    }
    if (!user.emailVerified) {
      try {
        await issueEmailOtp(user.email, "email_registration", user.phoneNumber, user.id);
      } catch (err) {
        if (err.status !== 429) throw err;
      }
      return res.json({
        step: "verify_email",
        email: user.email,
        masked_email: maskEmail(user.email),
        phone_number: user.phoneNumber,
        otp_expires_in_seconds: OTP_EXPIRE_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
      });
    }
    return res.json({
      step: "set_pin",
      email: user.email,
      masked_email: maskEmail(user.email),
      registration_token: createRegistrationPinToken(user.id, user.email),
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/login", rateLimit("login", 25, 60), (req, res, next) => {
  try {
    let phone;
    try {
      phone = normalizeNigerianPhone(String(req.body?.phone_number || ""));
    } catch (e) {
      throw new ApiError(422, e.message);
    }
    const password = String(req.body?.password || "");
    const userId = db.usersByPhone.get(phone);
    const user = userId ? db.users.get(userId) : null;
    const cred = user ? db.credentials.get(user.id) : null;

    if (!user || !cred) {
      throw new ApiError(401, "Invalid phone number or password.");
    }

    const now = new Date();
    if (cred.lockedUntil && cred.lockedUntil > now) {
      throw new ApiError(
        423,
        "Account login is temporarily locked due to repeated invalid attempts."
      );
    }
    if (!verifySecret(password, cred.passwordHash)) {
      cred.failedLoginAttempts += 1;
      if (cred.failedLoginAttempts >= 5) {
        cred.lockedUntil = new Date(now.getTime() + 15 * 60 * 1000);
      }
      throw new ApiError(401, "Invalid phone number or password.");
    }

    if (!(user.emailVerified || user.phoneVerified)) {
      throw new ApiError(
        403,
        "Email verification pending. Complete email OTP verification first."
      );
    }
    if (!db.pins.has(user.id) || !getPrimaryAccount(user.id)) {
      throw new ApiError(
        403,
        "Registration setup incomplete. Set your 4-digit transaction PIN first."
      );
    }

    cred.failedLoginAttempts = 0;
    cred.lockedUntil = null;
    const keepSignedIn = req.body?.keep_signed_in !== false;
    const tokens = issueSessionTokens(user, req, res, keepSignedIn);
    logAudit("user.login", "session", user.id, null, getClientIp(req), {
      keep_signed_in: keepSignedIn,
    });
    res.json(tokens);
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/refresh", (req, res, next) => {
  try {
    const rawRefresh =
      (req.body && req.body.refresh_token) ||
      (req.cookies && req.cookies[REFRESH_COOKIE_NAME]);
    if (!rawRefresh) {
      throw new ApiError(401, "Refresh token missing.");
    }
    const decoded = decodeJwtToken(rawRefresh, "refresh");
    const session = db.sessions.get(decoded.sid);
    const now = new Date();
    if (
      !session ||
      session.userId !== decoded.sub ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      session.refreshTokenHash !== hashToken(rawRefresh)
    ) {
      throw new ApiError(401, "Refresh token is invalid or revoked.");
    }
    const user = db.users.get(decoded.sub);
    if (!user || !user.isActive) {
      throw new ApiError(401, "User unavailable.");
    }
    const keepSignedIn = session.keepSignedIn !== false;
    session.revokedAt = now;
    const tokens = issueSessionTokens(user, req, res, keepSignedIn);
    res.json(tokens);
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/logout", (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";
    const rawAccess = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : req.cookies && req.cookies[ACCESS_COOKIE_NAME];
    const rawRefresh = req.cookies && req.cookies[REFRESH_COOKIE_NAME];

    if (rawAccess) {
      try {
        const decoded = decodeJwtToken(rawAccess, "access");
        const session = db.sessions.get(decoded.sid);
        if (session && session.revokedAt === null) {
          session.revokedAt = new Date();
          logAudit("user.logout", "session", session.userId, session.id);
        }
      } catch {
        // Token may already be expired; still attempt refresh cookie revocation below
      }
    }
    if (rawRefresh) {
      try {
        const decoded = decodeJwtToken(rawRefresh, "refresh");
        const session = db.sessions.get(decoded.sid);
        if (session && session.revokedAt === null) {
          session.revokedAt = new Date();
          logAudit("user.logout", "session", session.userId, session.id);
        }
      } catch {
        // Ignore invalid refresh token on logout
      }
    }
  } finally {
    clearSessionCookies(req, res);
  }
  res.json({ message: "Signed out successfully." });
});

app.post(
  "/api/auth/verify-password",
  requireAuth,
  rateLimit("verify_password", 15, 60),
  (req, res, next) => {
    try {
      const password = String(req.body?.password || "");
      const cred = db.credentials.get(req.currentUser.id);
      if (!password || !cred || !verifySecret(password, cred.passwordHash)) {
        throw new ApiError(401, "Incorrect password. Please try again.");
      }
      res.json({ verified: true });
    } catch (err) {
      next(err);
    }
  }
);

app.get("/api/auth/csrf", (req, res) => {
  const isHttps = isHttpsRequest(req);
  const sameSite = isHttps ? "none" : "lax";
  const csrfToken =
    (req.cookies && req.cookies[CSRF_COOKIE_NAME]) ||
    crypto.randomBytes(24).toString("base64url");
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: isHttps,
    sameSite,
    maxAge: REFRESH_TOKEN_EXPIRE_DAYS * 86400 * 1000,
    path: "/",
  });
  if (isHttps) appendPartitionedCookies(res);
  res.json({ csrf_token: csrfToken });
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({
    ...serializeUserProfile(req.currentUser),
    keep_signed_in: req.currentSession ? req.currentSession.keepSignedIn !== false : true,
  });
});

app.post("/api/auth/session-preference", requireAuth, (req, res, next) => {
  try {
    const keepSignedIn = Boolean(req.body?.keep_signed_in);
    const session = req.currentSession;
    const { token: refreshToken, expiresAt } = createRefreshToken(req.currentUser.id, session.id);
    session.refreshTokenHash = hashToken(refreshToken);
    session.expiresAt = expiresAt;
    session.keepSignedIn = keepSignedIn;

    const accessToken = createAccessToken(req.currentUser.id, session.id);
    const csrfToken = setSessionCookies(req, res, accessToken, refreshToken, keepSignedIn);

    logAudit("user.session_preference", "session", req.currentUser.id, session.id, getClientIp(req), {
      keep_signed_in: keepSignedIn,
    });

    res.json({
      keep_signed_in: keepSignedIn,
      access_token: accessToken,
      csrf_token: csrfToken,
    });
  } catch (err) {
    next(err);
  }
});

app.post(
  "/api/auth/password/reset-request",
  rateLimit("pw_reset", 5, 60),
  async (req, res, next) => {
    try {
      let phone;
      try {
        phone = normalizeNigerianPhone(String(req.body?.phone_number || ""));
      } catch (e) {
        throw new ApiError(422, e.message);
      }
      const userId = db.usersByPhone.get(phone);
      const user = userId ? db.users.get(userId) : null;
      if (!user) throw new ApiError(404, "Customer not found.");
      if (!isRegistrationComplete(user)) {
        throw new ApiError(
          400,
          "Account registration is incomplete. Please finish verifying your email and setting your transaction PIN."
        );
      }
      if (!user.email) {
        throw new ApiError(
          400,
          "No email address is linked to this account for password reset."
        );
      }

      const { dispatchResult } = await issueEmailOtp(
        user.email,
        "password_reset",
        user.phoneNumber,
        user.id
      );
      const demoNote = dispatchResult.demoCode
        ? ` (Demo OTP: ${dispatchResult.demoCode})`
        : "";
      res.json({
        message: `Password reset verification code request accepted for your registered email address.${demoNote}`,
        masked_email: maskEmail(user.email),
        otp_expires_in_seconds: OTP_EXPIRE_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post("/api/auth/password/reset-confirm", (req, res, next) => {
  try {
    let phone;
    try {
      phone = normalizeNigerianPhone(String(req.body?.phone_number || ""));
    } catch (e) {
      throw new ApiError(422, e.message);
    }
    const otpCode = String(req.body?.otp_code || "").trim();
    const newPassword = String(req.body?.new_password || "");
    const confirmPassword = String(req.body?.confirm_password || "");
    if (!/^\d{6}$/.test(otpCode)) {
      throw new ApiError(422, "OTP code must be 6 digits.");
    }
    validatePasswordStrength(newPassword);
    if (newPassword !== confirmPassword) {
      throw new ApiError(422, "New password and confirmation do not match.");
    }

    const userId = db.usersByPhone.get(phone);
    const user = userId ? db.users.get(userId) : null;
    const cred = user ? db.credentials.get(user.id) : null;
    if (!user || !cred) throw new ApiError(404, "Customer not found.");
    if (!isRegistrationComplete(user)) {
      throw new ApiError(400, "Account registration is incomplete.");
    }
    if (!user.email) {
      throw new ApiError(400, "No email address is linked to this account.");
    }

    verifyEmailOtpCode(user.email, "password_reset", otpCode);
    cred.passwordHash = hashSecret(newPassword);
    cred.failedLoginAttempts = 0;
    cred.lockedUntil = null;

    const now = new Date();
    for (const s of db.sessions.values()) {
      if (s.userId === user.id && !s.revokedAt) s.revokedAt = now;
    }
    logAudit("user.password_reset", "user", user.id);
    res.json({
      message: "Password reset successfully. Please sign in with your new password.",
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/password/change", requireAuth, (req, res, next) => {
  try {
    const currentPassword = String(req.body?.current_password || "");
    const newPassword = String(req.body?.new_password || "");
    const confirmPassword = String(req.body?.confirm_password || "");
    const cred = db.credentials.get(req.currentUser.id);

    if (!cred || !verifySecret(currentPassword, cred.passwordHash)) {
      throw new ApiError(401, "Current password is incorrect.");
    }
    validatePasswordStrength(newPassword);
    if (newPassword !== confirmPassword) {
      throw new ApiError(422, "New password and confirmation do not match.");
    }

    cred.passwordHash = hashSecret(newPassword);
    createNotification(
      req.currentUser.id,
      "security",
      "Password Changed",
      "Your BraveBank login password was updated."
    );
    logAudit("user.password_changed", "user", req.currentUser.id);
    res.json({ message: "Password updated successfully." });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/pin/set", requireAuth, (req, res, next) => {
  try {
    if (db.pins.has(req.currentUser.id)) {
      throw new ApiError(409, "Transaction PIN is already configured. Use change PIN instead.");
    }
    const pin = String(req.body?.pin || "").trim();
    const confirmPin = String(req.body?.confirm_pin || "").trim();
    if (!/^\d{4}$/.test(pin) || pin !== confirmPin) {
      throw new ApiError(422, "PIN must be 4 digits and match confirmation.");
    }
    db.pins.set(req.currentUser.id, {
      pinHash: hashSecret(pin),
      failedAttempts: 0,
      lockedUntil: null,
    });
    createNotification(
      req.currentUser.id,
      "security",
      "Transaction PIN Set",
      "Your 4-digit transaction PIN is now active."
    );
    logAudit("user.pin_set", "transaction_pin", req.currentUser.id);
    res.json({ message: "4-digit transaction PIN set successfully." });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/pin/change", requireAuth, (req, res, next) => {
  try {
    const pinRec = db.pins.get(req.currentUser.id);
    if (!pinRec) {
      throw new ApiError(400, "No transaction PIN set yet.");
    }
    const currentPin = String(req.body?.current_pin || "").trim();
    const newPin = String(req.body?.new_pin || "").trim();
    const confirmPin = String(req.body?.confirm_pin || "").trim();

    if (!verifySecret(currentPin, pinRec.pinHash)) {
      throw new ApiError(401, "Current transaction PIN is incorrect.");
    }
    if (!/^\d{4}$/.test(newPin) || newPin !== confirmPin) {
      throw new ApiError(422, "New PIN must be 4 digits and match confirmation.");
    }

    pinRec.pinHash = hashSecret(newPin);
    pinRec.failedAttempts = 0;
    pinRec.lockedUntil = null;
    createNotification(
      req.currentUser.id,
      "security",
      "Transaction PIN Updated",
      "Your 4-digit transaction PIN was updated."
    );
    logAudit("user.pin_changed", "transaction_pin", req.currentUser.id);
    res.json({ message: "4-digit transaction PIN updated successfully." });
  } catch (err) {
    next(err);
  }
});

app.post(
  "/api/auth/pin/reset-request",
  requireAuth,
  rateLimit("pin_reset", 5, 60),
  async (req, res, next) => {
    try {
      const user = req.currentUser;
      if (!user.email || !user.emailVerified) {
        throw new ApiError(
          400,
          "A verified email address is required for transaction PIN recovery. Link and verify your email in Profile first."
        );
      }
      const { dispatchResult } = await issueEmailOtp(
        user.email,
        "pin_reset",
        user.phoneNumber,
        user.id
      );
      const demoNote = dispatchResult.demoCode
        ? ` (Demo OTP: ${dispatchResult.demoCode})`
        : "";
      res.json({
        message: `Transaction PIN reset verification code request accepted for your verified email address.${demoNote}`,
        masked_email: maskEmail(user.email),
        otp_expires_in_seconds: OTP_EXPIRE_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post("/api/auth/pin/reset-confirm", requireAuth, (req, res, next) => {
  try {
    const user = req.currentUser;
    if (!user.email || !user.emailVerified) {
      throw new ApiError(
        400,
        "A verified email address is required for transaction PIN recovery."
      );
    }
    const otpCode = String(req.body?.otp_code || "").trim();
    const newPin = String(req.body?.new_pin || "").trim();
    const confirmPin = String(req.body?.confirm_pin || "").trim();
    if (!/^\d{6}$/.test(otpCode)) {
      throw new ApiError(422, "OTP code must be 6 digits.");
    }
    if (!/^\d{4}$/.test(newPin) || newPin !== confirmPin) {
      throw new ApiError(422, "New PIN must be 4 digits and match confirmation.");
    }

    verifyEmailOtpCode(user.email, "pin_reset", otpCode);
    db.pins.set(user.id, {
      pinHash: hashSecret(newPin),
      failedAttempts: 0,
      lockedUntil: null,
    });
    createNotification(
      user.id,
      "security",
      "Transaction PIN Reset",
      "Your 4-digit transaction PIN has been reset via email OTP verification."
    );
    logAudit("user.pin_reset", "transaction_pin", user.id);
    res.json({ message: "4-digit transaction PIN reset successfully." });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/email/link", requireAuth, async (req, res, next) => {
  try {
    const emailNorm = String(req.body?.email || "").trim().toLowerCase();
    if (!isValidEmail(emailNorm)) {
      throw new ApiError(422, "Enter a valid email address.");
    }
    const otherId = db.usersByEmail.get(emailNorm);
    if (otherId && otherId !== req.currentUser.id) {
      throw new ApiError(409, "Email address is already linked to another customer.");
    }

    if (req.currentUser.email) {
      db.usersByEmail.delete(req.currentUser.email);
    }
    req.currentUser.email = emailNorm;
    req.currentUser.emailVerified = false;
    db.usersByEmail.set(emailNorm, req.currentUser.id);

    const { dispatchResult } = await issueEmailOtp(
      emailNorm,
      "email_verification",
      req.currentUser.phoneNumber,
      req.currentUser.id
    );
    const demoNote = dispatchResult.demoCode
      ? ` (Demo OTP: ${dispatchResult.demoCode})`
      : "";
    res.json({
      message: `Verification code request accepted for your email address.${demoNote}`,
      email: emailNorm,
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/email/verify", requireAuth, (req, res, next) => {
  try {
    const user = req.currentUser;
    if (!user.email) throw new ApiError(400, "No email linked.");
    const otpCode = String(req.body?.otp_code || "").trim();
    if (!/^\d{6}$/.test(otpCode)) {
      throw new ApiError(422, "OTP code must be 6 digits.");
    }
    verifyEmailOtpCode(user.email, "email_verification", otpCode);
    user.emailVerified = true;
    createNotification(
      user.id,
      "account",
      "Email Verified",
      `Your email address ${user.email} has been verified.`
    );
    res.json({ message: "Email verified successfully.", email: user.email });
  } catch (err) {
    next(err);
  }
});

app.get("/api/auth/sessions", requireAuth, (req, res) => {
  const now = new Date();
  const rows = Array.from(db.sessions.values())
    .filter(
      (s) =>
        s.userId === req.currentUser.id &&
        s.revokedAt === null &&
        s.expiresAt > now
    )
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((s) => ({
      id: s.id,
      user_agent: s.userAgent,
      ip_address: s.ipAddress,
      created_at: s.createdAt.toISOString(),
      expires_at: s.expiresAt.toISOString(),
      is_current: s.id === req.currentSession.id,
    }));
  res.json(rows);
});

app.delete("/api/auth/sessions/:sessionId", requireAuth, (req, res, next) => {
  const target = db.sessions.get(req.params.sessionId);
  if (!target || target.userId !== req.currentUser.id) {
    return next(new ApiError(404, "Session not found."));
  }
  target.revokedAt = new Date();
  res.json({ message: "Session revoked." });
});

// ============================================================================
// API Routes: Accounts & Dashboard
// ============================================================================
app.get("/api/accounts/me", requireAuth, (req, res, next) => {
  const acct = getPrimaryAccount(req.currentUser.id);
  if (!acct) return next(new ApiError(404, "Customer account not found."));
  res.json(serializeAccount(acct));
});

app.get("/api/accounts/dashboard", requireAuth, (req, res, next) => {
  const user = req.currentUser;
  const acct = getPrimaryAccount(user.id);
  if (!acct) return next(new ApiError(404, "Customer account not found."));

  const acctTxs = Array.from(db.transactions.values()).filter(
    (t) => t.accountId === acct.id
  );
  const completedTxs = acctTxs.filter((t) => t.status === "completed");

  const totalReceivedKobo = completedTxs
    .filter((t) => t.direction === "credit")
    .reduce((acc, t) => acc + t.amountKobo, 0);
  const totalSentKobo = completedTxs
    .filter((t) => t.direction === "debit")
    .reduce((acc, t) => acc + t.amountKobo, 0);

  const unreadNotifications = db.notifications.filter(
    (n) => n.userId === user.id && !n.isRead
  ).length;

  const recentTxs = [...acctTxs]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 6)
    .map(serializeTransaction);

  const savings = db.savingsAccounts.get(user.id);
  const goalsCount = Array.from(db.savingsGoals.values()).filter(
    (g) => g.userId === user.id
  ).length;

  // 7-day inflow/outflow activity
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const now = new Date();
  const dailyMap = new Map();
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)
    );
    const iso = d.toISOString().slice(0, 10);
    dailyMap.set(iso, {
      day: dayNames[d.getUTCDay()],
      date: iso,
      inflowKobo: 0,
      outflowKobo: 0,
    });
  }
  for (const tx of completedTxs) {
    const iso = tx.createdAt.toISOString().slice(0, 10);
    const bucket = dailyMap.get(iso);
    if (bucket) {
      if (tx.direction === "credit") bucket.inflowKobo += tx.amountKobo;
      else bucket.outflowKobo += tx.amountKobo;
    }
  }
  const weeklyActivity = Array.from(dailyMap.values()).map((item) => ({
    day: item.day,
    date: item.date,
    inflow: formatDecimalString(item.inflowKobo),
    outflow: formatDecimalString(item.outflowKobo),
  }));

  res.json({
    account: serializeAccount(acct),
    secondary_currency: {
      currency: "USD",
      status: "coming_soon",
      enabled: false,
    },
    total_received: formatDecimalString(totalReceivedKobo),
    total_sent: formatDecimalString(totalSentKobo),
    unread_notifications: unreadNotifications,
    savings_summary: {
      balance: savings ? formatDecimalString(savings.balanceKobo) : "0.00",
      goals_count: goalsCount,
      annual_interest_rate: savings ? savings.annualInterestRate : "12.50",
    },
    weekly_activity: weeklyActivity,
    recent_transactions: recentTxs,
    prototype_disclosure:
      "BRAVEBANK is a simulated Nigerian digital banking prototype. All balances, transfers, cards, and bill payments are simulated.",
  });
});

app.post("/api/accounts/deposit", requireAuth, (req, res, next) => {
  try {
    const acct = getPrimaryAccount(req.currentUser.id);
    if (!acct) throw new ApiError(404, "Customer account not found.");
    const amountKobo = validatePositiveAmountKobo(req.body?.amount, "Deposit amount");
    const narration =
      String(req.body?.narration || "").trim() || "Simulated NGN Deposit";
    const idempotencyKey = req.body?.idempotency_key
      ? String(req.body.idempotency_key).slice(0, 120)
      : null;

    const tx = executeDeposit({
      user: req.currentUser,
      account: acct,
      amountKobo,
      narration,
      idempotencyKey,
      ipAddress: getClientIp(req),
    });
    res.status(201).json(serializeTransaction(tx));
  } catch (err) {
    next(err);
  }
});

app.post("/api/accounts/withdraw", requireAuth, (req, res, next) => {
  try {
    const acct = getPrimaryAccount(req.currentUser.id);
    if (!acct) throw new ApiError(404, "Customer account not found.");
    const amountKobo = validatePositiveAmountKobo(req.body?.amount, "Withdrawal amount");
    const pin = String(req.body?.pin || "").trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new ApiError(422, "Transaction PIN must be 4 digits.");
    }
    const narration =
      String(req.body?.narration || "").trim() || "Simulated NGN Withdrawal";
    const idempotencyKey = req.body?.idempotency_key
      ? String(req.body.idempotency_key).slice(0, 120)
      : null;

    const tx = executeDebit({
      user: req.currentUser,
      account: acct,
      amountKobo,
      pin,
      category: "withdrawal",
      narration,
      counterpartyName: `${req.currentUser.firstName} ${req.currentUser.surname}`.toUpperCase(),
      counterpartyAccount: acct.accountNumber,
      counterpartyBank: "BRAVEBANK Cash Out (Simulated)",
      idempotencyKey,
      ipAddress: getClientIp(req),
      auditAction: "account.withdraw",
      notificationTitle: "Withdrawal Completed",
    });
    res.status(201).json(serializeTransaction(tx));
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// API Routes: Transfers & Beneficiaries
// ============================================================================
app.get("/api/transfers/lookup-internal", requireAuth, (req, res, next) => {
  try {
    const cleaned = String(req.query?.query || "").trim();
    if (cleaned.length < 10 || cleaned.length > 20) {
      throw new ApiError(
        422,
        "Enter a valid 10-digit BraveBank account number or Nigerian phone number."
      );
    }

    let recipientAccount = null;
    if (/^\d{10}$/.test(cleaned)) {
      const acctId = db.accountsByNumber.get(cleaned);
      if (acctId) recipientAccount = db.accounts.get(acctId);
    }

    if (!recipientAccount) {
      let normalizedPhone;
      try {
        normalizedPhone = normalizeNigerianPhone(cleaned);
      } catch {
        if (/^\d{10}$/.test(cleaned)) {
          throw new ApiError(
            404,
            "No BraveBank recipient matched that phone or account number."
          );
        }
        throw new ApiError(
          422,
          "Enter a valid 10-digit BraveBank account number or Nigerian phone number."
        );
      }
      const userId = db.usersByPhone.get(normalizedPhone);
      if (userId) recipientAccount = getPrimaryAccount(userId);
    }

    if (!recipientAccount) {
      throw new ApiError(
        404,
        "No BraveBank recipient matched that phone or account number."
      );
    }
    if (recipientAccount.userId === req.currentUser.id) {
      throw new ApiError(400, "This is your own BraveBank account.");
    }
    const recipientUser = db.users.get(recipientAccount.userId);
    if (
      recipientAccount.status !== "active" ||
      !recipientUser ||
      !recipientUser.isActive
    ) {
      throw new ApiError(400, "Recipient account is inactive or unavailable.");
    }

    res.json({
      account_number: recipientAccount.accountNumber,
      account_name: recipientAccount.accountName,
      bank_name: "BRAVEBANK",
      status: recipientAccount.status,
      is_internal: true,
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/transfers/internal", requireAuth, (req, res, next) => {
  try {
    const senderAccount = getPrimaryAccount(req.currentUser.id);
    if (!senderAccount) throw new ApiError(404, "Account not found.");

    const recipientAcctNum = String(req.body?.recipient_account_number || "").trim();
    if (!/^\d{10}$/.test(recipientAcctNum)) {
      throw new ApiError(422, "Recipient account number must be 10 digits.");
    }
    const recipientAcctId = db.accountsByNumber.get(recipientAcctNum);
    const recipientAccount = recipientAcctId ? db.accounts.get(recipientAcctId) : null;
    if (!recipientAccount) {
      throw new ApiError(404, "Recipient BraveBank account number not found.");
    }

    const amountKobo = validatePositiveAmountKobo(req.body?.amount, "Transfer amount");
    const pin = String(req.body?.pin || "").trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new ApiError(422, "Transaction PIN must be 4 digits.");
    }
    const narration =
      String(req.body?.narration || "").trim() || "BraveBank Transfer";
    const idempotencyKey = req.body?.idempotency_key
      ? String(req.body.idempotency_key).slice(0, 120)
      : null;

    const tx = executeInternalTransfer({
      sender: req.currentUser,
      senderAccount,
      recipientAccount,
      amountKobo,
      pin,
      narration,
      idempotencyKey,
      ipAddress: getClientIp(req),
    });
    res.status(201).json(serializeTransaction(tx));
  } catch (err) {
    next(err);
  }
});

app.get("/api/transfers/banks", requireAuth, (_req, res) => {
  const banks = db.banks
    .filter((b) => b.is_active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b) => ({ id: b.id, code: b.code, name: b.name, nip_code: b.nip_code }));
  res.json(banks);
});

app.post("/api/transfers/external/resolve", requireAuth, (req, res, next) => {
  const bankCode = String(req.body?.bank_code || "").trim();
  const acctNum = String(req.body?.account_number || "").trim();
  const bank = db.banks.find((b) => b.code === bankCode && b.is_active);
  if (!bank) return next(new ApiError(404, "Selected bank not found."));
  if (!/^\d{10}$/.test(acctNum)) {
    return next(new ApiError(422, "Account number must be 10 digits."));
  }
  const firstNames = [
    "CHINEDUM",
    "OLUWASEUN",
    "AISHA",
    "IBRAHIM",
    "TEMITOPE",
    "NGOZI",
    "YUSUF",
    "ADAOBI",
    "BABATUNDE",
    "ZAINAB",
  ];
  const surnames = [
    "OKAFOR",
    "ADEBAYO",
    "BELLO",
    "DANJUMA",
    "EZE",
    "OGUNLEYE",
    "SANI",
    "NWOSU",
    "BALOGUN",
    "MUSA",
  ];
  const digest = crypto.createHash("sha256").update(`${bank.code}:${acctNum}`).digest();
  const resolvedName = `${surnames[digest[1] % surnames.length]} ${
    firstNames[digest[0] % firstNames.length]
  } ${firstNames[digest[2] % firstNames.length]}`;

  res.json({
    bank_code: bank.code,
    bank_name: bank.name,
    account_number: acctNum,
    account_name: resolvedName,
    simulated: true,
    external_transfers_available: false,
  });
});

app.post("/api/transfers/external", requireAuth, (_req, _res, next) => {
  next(new ApiError(400, EXTERNAL_TRANSFER_UNAVAILABLE_MESSAGE));
});

app.get("/api/transfers/beneficiaries", requireAuth, (req, res) => {
  const items = Array.from(db.beneficiaries.values())
    .filter((b) => b.userId === req.currentUser.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((b) => ({
      id: b.id,
      nickname: b.nickname,
      account_number: b.accountNumber,
      account_name: b.accountName,
      bank_code: b.bankCode,
      bank_name: b.bankName,
      is_internal: b.isInternal,
      created_at: b.createdAt.toISOString(),
    }));
  res.json(items);
});

app.post("/api/transfers/beneficiaries", requireAuth, (req, res, next) => {
  try {
    const nickname = String(req.body?.nickname || "").trim();
    const accountNumber = String(req.body?.account_number || "").trim();
    const accountName = String(req.body?.account_name || "").trim().toUpperCase();
    const bankCode = String(req.body?.bank_code || "").trim();
    const bankName = String(req.body?.bank_name || "").trim();
    const isInternal = Boolean(req.body?.is_internal);

    if (nickname.length < 2 || accountName.length < 2 || bankCode.length < 3) {
      throw new ApiError(422, "Invalid beneficiary details.");
    }
    if (!/^\d{10}$/.test(accountNumber)) {
      throw new ApiError(422, "Beneficiary account number must be 10 digits.");
    }

    const exists = Array.from(db.beneficiaries.values()).find(
      (b) =>
        b.userId === req.currentUser.id &&
        b.accountNumber === accountNumber &&
        b.bankCode === bankCode
    );
    if (exists) {
      throw new ApiError(409, "This beneficiary is already saved.");
    }

    const item = {
      id: crypto.randomUUID(),
      userId: req.currentUser.id,
      nickname,
      accountNumber,
      accountName,
      bankCode,
      bankName,
      isInternal,
      createdAt: new Date(),
    };
    db.beneficiaries.set(item.id, item);

    res.status(201).json({
      id: item.id,
      nickname: item.nickname,
      account_number: item.accountNumber,
      account_name: item.accountName,
      bank_code: item.bankCode,
      bank_name: item.bankName,
      is_internal: item.isInternal,
      created_at: item.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

app.delete("/api/transfers/beneficiaries/:beneficiaryId", requireAuth, (req, res, next) => {
  const item = db.beneficiaries.get(req.params.beneficiaryId);
  if (!item || item.userId !== req.currentUser.id) {
    return next(new ApiError(404, "Beneficiary not found."));
  }
  db.beneficiaries.delete(item.id);
  res.json({ message: "Beneficiary deleted." });
});

// ============================================================================
// API Routes: Transactions & Receipts
// ============================================================================
app.get("/api/transactions", requireAuth, (req, res) => {
  const search = String(req.query?.search || "").trim().toLowerCase();
  const category = String(req.query?.category || "").trim();
  const direction = String(req.query?.direction || "").trim();
  const txStatus = String(req.query?.status || "").trim();
  const limit = Math.min(100, Math.max(1, Number(req.query?.limit || 30)));
  const offset = Math.max(0, Number(req.query?.offset || 0));

  let rows = Array.from(db.transactions.values()).filter(
    (t) => t.userId === req.currentUser.id
  );
  if (category) rows = rows.filter((t) => t.category === category);
  if (direction) rows = rows.filter((t) => t.direction === direction);
  if (txStatus) rows = rows.filter((t) => t.status === txStatus);
  if (search) {
    rows = rows.filter(
      (t) =>
        (t.reference || "").toLowerCase().includes(search) ||
        (t.narration || "").toLowerCase().includes(search) ||
        (t.counterpartyName || "").toLowerCase().includes(search) ||
        (t.counterpartyAccount || "").toLowerCase().includes(search)
    );
  }
  rows.sort((a, b) => b.createdAt - a.createdAt);

  const total = rows.length;
  const paged = rows.slice(offset, offset + limit).map(serializeTransaction);

  res.json({
    total,
    limit,
    offset,
    items: paged,
  });
});

app.get("/api/transactions/:transactionId", requireAuth, (req, res, next) => {
  const tx = db.transactions.get(req.params.transactionId);
  if (!tx || tx.userId !== req.currentUser.id) {
    return next(new ApiError(404, "Transaction not found."));
  }
  const entries = db.ledgerEntries
    .filter((e) => e.transactionId === tx.id)
    .map((e) => ({
      id: e.id,
      entry_type: e.entryType,
      amount: formatDecimalString(e.amountKobo),
      balance_before: formatDecimalString(e.balanceBeforeKobo),
      balance_after: formatDecimalString(e.balanceAfterKobo),
      description: e.description,
      created_at: e.createdAt.toISOString(),
    }));

  res.json({
    transaction: serializeTransaction(tx),
    ledger_entries: entries,
    receipt: {
      bank: "BRAVEBANK",
      reference: tx.reference,
      currency: tx.currency,
      amount: formatDecimalString(tx.amountKobo),
      fee: formatDecimalString(tx.feeKobo || 0),
      status: tx.status,
      category: tx.category,
      direction: tx.direction,
      counterparty_name: tx.counterpartyName || null,
      counterparty_account: tx.counterpartyAccount || null,
      counterparty_bank: tx.counterpartyBank || null,
      narration: tx.narration,
      timestamp: tx.createdAt.toISOString(),
      disclosure: "Simulated digital banking receipt — BraveBank Prototype",
    },
  });
});

// ============================================================================
// API Routes: Savings, Virtual Cards, Bills
// ============================================================================
app.get("/api/savings", requireAuth, (req, res) => {
  const savings = getOrCreateSavingsAccount(req.currentUser.id);
  const goals = Array.from(db.savingsGoals.values())
    .filter((g) => g.userId === req.currentUser.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((g) => ({
      id: g.id,
      title: g.title,
      target_amount: formatDecimalString(g.targetAmountKobo),
      current_amount: formatDecimalString(g.currentAmountKobo),
      target_date: g.targetDate || null,
      status: g.status,
      progress_percent: Math.min(
        100,
        g.targetAmountKobo > 0
          ? (g.currentAmountKobo / g.targetAmountKobo) * 100
          : 0
      ),
    }));
  const contributions = db.savingsContributions
    .filter((c) => c.userId === req.currentUser.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20)
    .map((c) => ({
      id: c.id,
      goal_id: c.goalId,
      amount: formatDecimalString(c.amountKobo),
      created_at: c.createdAt.toISOString(),
    }));

  res.json({
    savings_account: {
      id: savings.id,
      account_number: savings.accountNumber,
      balance: formatDecimalString(savings.balanceKobo),
      annual_interest_rate: savings.annualInterestRate,
      accrued_interest: formatDecimalString(savings.accruedInterestKobo),
    },
    goals,
    contributions,
  });
});

app.post("/api/savings/goals", requireAuth, (req, res, next) => {
  try {
    const title = String(req.body?.title || "").trim();
    if (title.length < 2) {
      throw new ApiError(422, "Goal title must be at least 2 characters.");
    }
    const targetAmountKobo = validatePositiveAmountKobo(
      req.body?.target_amount,
      "Target amount"
    );
    const targetDate = req.body?.target_date || null;
    const savings = getOrCreateSavingsAccount(req.currentUser.id);

    const goal = {
      id: crypto.randomUUID(),
      userId: req.currentUser.id,
      savingsAccountId: savings.id,
      title,
      targetAmountKobo,
      currentAmountKobo: 0,
      targetDate,
      status: "active",
      createdAt: new Date(),
    };
    db.savingsGoals.set(goal.id, goal);

    res.status(201).json({
      id: goal.id,
      title: goal.title,
      target_amount: formatDecimalString(goal.targetAmountKobo),
      current_amount: formatDecimalString(goal.currentAmountKobo),
      target_date: goal.targetDate,
      status: goal.status,
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/savings/contribute", requireAuth, (req, res, next) => {
  try {
    const goal = db.savingsGoals.get(String(req.body?.goal_id || ""));
    if (!goal || goal.userId !== req.currentUser.id) {
      throw new ApiError(404, "Savings goal not found.");
    }
    const account = getPrimaryAccount(req.currentUser.id);
    if (!account) throw new ApiError(404, "Account not found.");

    const amountKobo = validatePositiveAmountKobo(
      req.body?.amount,
      "Contribution amount"
    );
    const pin = String(req.body?.pin || "").trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new ApiError(422, "Transaction PIN must be 4 digits.");
    }

    const savings = getOrCreateSavingsAccount(req.currentUser.id);
    const tx = executeDebit({
      user: req.currentUser,
      account,
      amountKobo,
      pin,
      category: "savings_contribution",
      narration: `Contribution to savings goal: ${goal.title}`,
      counterpartyName: goal.title,
      counterpartyAccount: savings.accountNumber,
      counterpartyBank: "BRAVEBANK Savings Vault",
      ipAddress: getClientIp(req),
      auditAction: "savings.contribute",
      notificationTitle: "Savings Contribution Posted",
    });

    savings.balanceKobo += amountKobo;
    goal.currentAmountKobo += amountKobo;
    if (goal.currentAmountKobo >= goal.targetAmountKobo) {
      goal.status = "completed";
    }
    db.savingsContributions.push({
      id: crypto.randomUUID(),
      userId: req.currentUser.id,
      goalId: goal.id,
      savingsAccountId: savings.id,
      transactionId: tx.id,
      amountKobo,
      createdAt: new Date(),
    });

    res.status(201).json({
      transaction_reference: tx.reference,
      savings_balance: formatDecimalString(savings.balanceKobo),
      goal_current_amount: formatDecimalString(goal.currentAmountKobo),
      goal_status: goal.status,
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/savings/simulate-interest", requireAuth, (req, res, next) => {
  const savings = getOrCreateSavingsAccount(req.currentUser.id);
  if (savings.balanceKobo <= 0) {
    return next(
      new ApiError(
        400,
        "Contribute funds to your savings vault before simulating interest."
      )
    );
  }
  const annualRate = Number(savings.annualInterestRate || "12.50");
  const interestKobo = Math.max(
    1,
    Math.round(savings.balanceKobo * (annualRate / 100 / 12))
  );
  savings.balanceKobo += interestKobo;
  savings.accruedInterestKobo += interestKobo;

  createNotification(
    req.currentUser.id,
    "account",
    "Simulated Interest Credited",
    `${formatNgnDisplay(
      interestKobo
    )} simulated monthly interest was added to your savings vault.`
  );

  res.json({
    interest_credited: formatDecimalString(interestKobo),
    savings_balance: formatDecimalString(savings.balanceKobo),
    accrued_interest: formatDecimalString(savings.accruedInterestKobo),
    simulated: true,
  });
});

app.get("/api/cards", requireAuth, (req, res) => {
  const cards = Array.from(db.virtualCards.values())
    .filter((c) => c.userId === req.currentUser.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((c) => ({
      id: c.id,
      label: c.label,
      brand: c.brand,
      masked_pan: c.maskedPan,
      last4: c.last4,
      expiry: `${String(c.expiryMonth).padStart(2, "0")}/${String(
        c.expiryYear
      ).slice(-2)}`,
      status: c.status,
      spending_limit: formatDecimalString(c.spendingLimitKobo),
      simulated: true,
    }));
  res.json(cards);
});

app.post("/api/cards", requireAuth, (req, res, next) => {
  try {
    const account = getPrimaryAccount(req.currentUser.id);
    if (!account) throw new ApiError(404, "Account not found.");
    const label = String(req.body?.label || "").trim();
    const brand = String(req.body?.brand || "Verve").trim();
    if (label.length < 2) {
      throw new ApiError(422, "Card label must be at least 2 characters.");
    }
    if (!["Verve", "Mastercard"].includes(brand)) {
      throw new ApiError(422, "Brand must be Verve or Mastercard.");
    }
    const spendingLimitKobo = validatePositiveAmountKobo(
      req.body?.spending_limit ?? "500000.00",
      "Spending limit"
    );

    const prefix = brand === "Verve" ? "5061" : "5399";
    const last4 = String(crypto.randomInt(0, 10000)).padStart(4, "0");
    const card = {
      id: crypto.randomUUID(),
      userId: req.currentUser.id,
      accountId: account.id,
      label,
      brand,
      maskedPan: `${prefix} •••• •••• ${last4}`,
      last4,
      expiryMonth: 11,
      expiryYear: 2029,
      status: "active",
      spendingLimitKobo,
      createdAt: new Date(),
    };
    db.virtualCards.set(card.id, card);

    createNotification(
      req.currentUser.id,
      "account",
      "Virtual Card Created",
      `Simulated ${card.brand} virtual card ending in ${card.last4} is ready.`
    );
    logAudit("card.created", "virtual_card", req.currentUser.id, card.id);

    res.status(201).json({
      id: card.id,
      label: card.label,
      brand: card.brand,
      masked_pan: card.maskedPan,
      last4: card.last4,
      expiry: `${String(card.expiryMonth).padStart(2, "0")}/${String(
        card.expiryYear
      ).slice(-2)}`,
      status: card.status,
      spending_limit: formatDecimalString(card.spendingLimitKobo),
      simulated: true,
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/cards/:cardId/toggle-freeze", requireAuth, (req, res, next) => {
  const card = db.virtualCards.get(req.params.cardId);
  if (!card || card.userId !== req.currentUser.id) {
    return next(new ApiError(404, "Virtual card not found."));
  }
  card.status = card.status === "active" ? "frozen" : "active";
  logAudit(`card.${card.status}`, "virtual_card", req.currentUser.id, card.id);
  res.json({ id: card.id, status: card.status });
});

app.get("/api/bills/providers", requireAuth, (_req, res) => {
  res.json(BILL_PROVIDERS);
});

app.post("/api/bills/pay", requireAuth, (req, res, next) => {
  try {
    const category = String(req.body?.category || "").trim();
    const provider = String(req.body?.provider || "").trim();
    const customerRef = String(req.body?.customer_reference || "").trim();
    const pin = String(req.body?.pin || "").trim();
    const idempotencyKey = req.body?.idempotency_key
      ? String(req.body.idempotency_key).slice(0, 120)
      : null;

    const allowed = BILL_PROVIDERS[category];
    if (!allowed || !allowed.includes(provider)) {
      throw new ApiError(400, "Invalid bill provider for the selected category.");
    }
    if (customerRef.length < 4) {
      throw new ApiError(422, "Customer reference must be at least 4 characters.");
    }
    if (!/^\d{4}$/.test(pin)) {
      throw new ApiError(422, "Transaction PIN must be 4 digits.");
    }
    const amountKobo = validatePositiveAmountKobo(req.body?.amount, "Bill amount");

    const account = getPrimaryAccount(req.currentUser.id);
    if (!account) throw new ApiError(404, "Account not found.");

    const catTitle = category.charAt(0).toUpperCase() + category.slice(1);
    const tx = executeDebit({
      user: req.currentUser,
      account,
      amountKobo,
      pin,
      category: "bill_payment",
      narration: `${catTitle} bill payment - ${provider} (${customerRef})`,
      counterpartyName: provider,
      counterpartyAccount: customerRef,
      counterpartyBank: "Nigeria Billers (Simulated)",
      idempotencyKey,
      ipAddress: getClientIp(req),
      metadata: { simulated: true, bill_category: category, provider },
      auditAction: "bill.paid",
      notificationTitle: "Bill Payment Successful",
    });

    const tokenOrReceipt =
      category === "electricity" || category === "education"
        ? `TOKEN-${String(crypto.randomInt(0, 1000000000000)).padStart(12, "0")}`
        : `BILL-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

    const bill = {
      id: crypto.randomUUID(),
      userId: req.currentUser.id,
      accountId: account.id,
      transactionId: tx.id,
      category,
      provider,
      customerReference: customerRef,
      amountKobo,
      tokenOrReceipt,
      status: "completed",
      createdAt: new Date(),
    };
    db.billPayments.unshift(bill);

    res.status(201).json({
      id: bill.id,
      reference: tx.reference,
      category: bill.category,
      provider: bill.provider,
      customer_reference: bill.customerReference,
      amount: formatDecimalString(bill.amountKobo),
      token_or_receipt: bill.tokenOrReceipt,
      status: bill.status,
      created_at: bill.createdAt.toISOString(),
      simulated: true,
    });
  } catch (err) {
    next(err);
  }
});

app.get("/api/bills/history", requireAuth, (req, res) => {
  const rows = db.billPayments
    .filter((b) => b.userId === req.currentUser.id)
    .slice(0, 30)
    .map((b) => ({
      id: b.id,
      category: b.category,
      provider: b.provider,
      customer_reference: b.customerReference,
      amount: formatDecimalString(b.amountKobo),
      token_or_receipt: b.tokenOrReceipt,
      status: b.status,
      created_at: b.createdAt.toISOString(),
    }));
  res.json(rows);
});

// ============================================================================
// API Routes: Notifications & Support
// ============================================================================
app.get("/api/notifications", requireAuth, (req, res) => {
  const rows = db.notifications
    .filter((n) => n.userId === req.currentUser.id)
    .slice(0, 40)
    .map((n) => ({
      id: n.id,
      category: n.category,
      title: n.title,
      message: n.message,
      is_read: n.isRead,
      created_at: n.createdAt.toISOString(),
    }));
  res.json(rows);
});

app.post("/api/notifications/read-all", requireAuth, (req, res) => {
  for (const n of db.notifications) {
    if (n.userId === req.currentUser.id && !n.isRead) n.isRead = true;
  }
  res.json({ message: "All notifications marked as read." });
});

app.post("/api/notifications/:notificationId/read", requireAuth, (req, res, next) => {
  const item = db.notifications.find((n) => n.id === req.params.notificationId);
  if (!item || item.userId !== req.currentUser.id) {
    return next(new ApiError(404, "Notification not found."));
  }
  item.isRead = true;
  res.json({ id: item.id, is_read: true });
});

app.get("/api/support/faqs", (_req, res) => {
  res.json(FAQS);
});

app.get("/api/support/tickets", requireAuth, (req, res) => {
  const rows = db.supportTickets
    .filter((t) => t.userId === req.currentUser.id)
    .map((t) => ({
      id: t.id,
      reference: t.reference,
      category: t.category,
      subject: t.subject,
      message: t.message,
      status: t.status,
      admin_response: t.adminResponse,
      created_at: t.createdAt.toISOString(),
    }));
  res.json(rows);
});

app.post("/api/support/tickets", requireAuth, (req, res, next) => {
  try {
    const category = String(req.body?.category || "").trim();
    const subject = String(req.body?.subject || "").trim();
    const message = String(req.body?.message || "").trim();
    if (category.length < 2 || subject.length < 4 || message.length < 10) {
      throw new ApiError(422, "Please provide a valid category, subject, and message.");
    }

    const ref = `SUP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const ticket = {
      id: crypto.randomUUID(),
      userId: req.currentUser.id,
      reference: ref,
      category,
      subject,
      message,
      status: "open",
      adminResponse:
        "Thank you for contacting BRAVEBANK Support. A specialist is reviewing your request.",
      createdAt: new Date(),
    };
    db.supportTickets.unshift(ticket);
    createNotification(
      req.currentUser.id,
      "account",
      "Support Ticket Logged",
      `Support ticket ${ref} (${ticket.subject}) has been opened.`
    );

    res.status(201).json({
      id: ticket.id,
      reference: ticket.reference,
      category: ticket.category,
      subject: ticket.subject,
      message: ticket.message,
      status: ticket.status,
      admin_response: ticket.adminResponse,
      created_at: ticket.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// Frontend Static Assets & SPA Fallback
// ============================================================================
app.use("/css", express.static(path.join(FRONTEND_DIR, "css")));
app.use("/js", express.static(path.join(FRONTEND_DIR, "js")));
app.use("/assets", express.static(path.join(FRONTEND_DIR, "assets")));

app.get("/manifest.webmanifest", (_req, res) => {
  res
    .type("application/manifest+json")
    .sendFile(path.join(FRONTEND_DIR, "manifest.webmanifest"));
});

app.get("/", (_req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, "index.html"));
});

app.use((req, res, next) => {
  if (req.path.startsWith("/api")) {
    return res.status(404).json({ detail: "API endpoint not found" });
  }
  if (req.method === "GET") {
    return res.sendFile(path.join(FRONTEND_DIR, "index.html"));
  }
  next();
});

// Centralized Error Handler matching FastAPI { detail } contract
app.use((err, _req, res, _next) => {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ detail: err.detail });
  }
  console.error("Unhandled BraveBank server error:", err);
  return res.status(500).json({
    detail: "An unexpected server error occurred. Please try again.",
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`BRAVEBANK Node.js server listening on http://0.0.0.0:${PORT}`);
});
