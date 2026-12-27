/**
 * Bundeli Bhaiya Local-First Database Engine (IndexedDB)
 * Version 1 - Zero-cost permanent local storage
 */

const DB_NAME = "BundeliBhaiyaDB";
const DB_VERSION = 1;

const DEFAULT_ACCOUNTS = [
  { id: "acc_biz_cash", name: "Business Cash", type: "CASH", scope: "BUSINESS", ownerRole: null, openingBalance: 0, active: true },
  { id: "acc_biz_upi", name: "Business UPI", type: "UPI", scope: "BUSINESS", ownerRole: null, openingBalance: 0, active: true },
  { id: "acc_biz_bank", name: "Business Bank", type: "BANK", scope: "BUSINESS", ownerRole: null, openingBalance: 0, active: true },
  { id: "acc_kamesh_bank", name: "Kamesh Personal Bank", type: "BANK", scope: "PERSONAL", ownerRole: "OWNER", openingBalance: 0, active: true },
  { id: "acc_kamesh_cash", name: "Kamesh Personal Cash", type: "CASH", scope: "PERSONAL", ownerRole: "OWNER", openingBalance: 0, active: true },
  { id: "acc_sudhanshu_bank", name: "Sudhanshu Personal Bank", type: "BANK", scope: "PERSONAL", ownerRole: "PARTNER", openingBalance: 0, active: true },
  { id: "acc_sudhanshu_cash", name: "Sudhanshu Personal Cash", type: "CASH", scope: "PERSONAL", ownerRole: "PARTNER", openingBalance: 0, active: true }
];

const DEFAULT_CATEGORIES = [
  // Income
  { id: "cat_inc_cash", name: "Cash Sales", kind: "INCOME", scope: "BUSINESS", active: true },
  { id: "cat_inc_upi", name: "UPI Sales", kind: "INCOME", scope: "BUSINESS", active: true },
  { id: "cat_inc_online", name: "Online Orders", kind: "INCOME", scope: "BUSINESS", active: true },
  { id: "cat_inc_bank", name: "Bank Receipts", kind: "INCOME", scope: "BUSINESS", active: true },
  { id: "cat_inc_other", name: "Other Business Income", kind: "INCOME", scope: "BUSINESS", active: true },

  // Business Expenses
  { id: "cat_exp_veg", name: "Vegetables", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_groc", name: "Groceries", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_oil", name: "Oil & Spices", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_pack", name: "Packaging", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_gas", name: "Gas", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_cart_rent", name: "Cart Rent", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_stor_rent", name: "Storage Rent", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_elec", name: "Electricity", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_trans", name: "Transportation", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_maint", name: "Maintenance", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_worker_sal", name: "Worker Salary", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_mgr_sal", name: "Manager Salary", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_staff_food", name: "Staff Food", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_mkt", name: "Marketing", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_equip", name: "Equipment", kind: "EXPENSE", scope: "BUSINESS", active: true },
  { id: "cat_exp_biz_other", name: "Other Business Expenses", kind: "EXPENSE", scope: "BUSINESS", active: true },

  // Personal Expenses (never mixed into business profit)
  { id: "cat_per_home", name: "Home Rent", kind: "EXPENSE", scope: "PERSONAL", active: true },
  { id: "cat_per_food", name: "Personal Food", kind: "EXPENSE", scope: "PERSONAL", active: true },
  { id: "cat_per_shop", name: "Personal Shopping", kind: "EXPENSE", scope: "PERSONAL", active: true },
  { id: "cat_per_travel", name: "Travel", kind: "EXPENSE", scope: "PERSONAL", active: true },
  { id: "cat_per_other", name: "Other Personal Expenses", kind: "EXPENSE", scope: "PERSONAL", active: true }
];

const DEFAULT_SETTINGS = [
  { key: "approvalThreshold", value: 1000, description: "Expenses above this INR amount require Owner approval" },
  { key: "lastBackupAt", value: null, description: "Timestamp of the last exported JSON backup" },
  { key: "businessName", value: "Bundeli Bhaiya", description: "Business display name" }
];

function generateId(prefix = "rec") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

class BundeliDB {
  constructor() {
    this.db = null;
  }

  async init() {
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains("accounts")) {
          const store = db.createObjectStore("accounts", { keyPath: "id" });
          store.createIndex("scope", "scope", { unique: false });
        }

        if (!db.objectStoreNames.contains("categories")) {
          const store = db.createObjectStore("categories", { keyPath: "id" });
          store.createIndex("kind", "kind", { unique: false });
          store.createIndex("scope", "scope", { unique: false });
        }

        if (!db.objectStoreNames.contains("transactions")) {
          const store = db.createObjectStore("transactions", { keyPath: "id" });
          store.createIndex("txnDate", "txnDate", { unique: false });
          store.createIndex("txnType", "txnType", { unique: false });
          store.createIndex("approvalStatus", "approvalStatus", { unique: false });
          store.createIndex("idempotencyKey", "idempotencyKey", { unique: true });
        }

        if (!db.objectStoreNames.contains("claims")) {
          const store = db.createObjectStore("claims", { keyPath: "id" });
          store.createIndex("partnerRole", "partnerRole", { unique: false });
          store.createIndex("status", "status", { unique: false });
          store.createIndex("transactionId", "transactionId", { unique: true });
        }

        if (!db.objectStoreNames.contains("settlements")) {
          const store = db.createObjectStore("settlements", { keyPath: "id" });
          store.createIndex("partnerRole", "partnerRole", { unique: false });
          store.createIndex("settlementDate", "settlementDate", { unique: false });
        }

        if (!db.objectStoreNames.contains("dailyClosings")) {
          const store = db.createObjectStore("dailyClosings", { keyPath: "id" });
          store.createIndex("closingDate", "closingDate", { unique: true });
        }

        if (!db.objectStoreNames.contains("auditLogs")) {
          const store = db.createObjectStore("auditLogs", { keyPath: "id" });
          store.createIndex("createdAt", "createdAt", { unique: false });
          store.createIndex("action", "action", { unique: false });
        }

        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings", { keyPath: "key" });
        }
      };

      request.onsuccess = async (event) => {
        this.db = event.target.result;
        await this.seedDefaultsIfEmpty();
        resolve(this.db);
      };

      request.onerror = (event) => reject(event.target.error);
    });
  }

  _tx(storeNames, mode = "readonly") {
    return this.db.transaction(storeNames, mode);
  }

  async getAll(storeName) {
    await this.init();
    return new Promise((resolve, reject) => {
      const req = this._tx(storeName, "readonly").objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getById(storeName, id) {
    await this.init();
    return new Promise((resolve, reject) => {
      const req = this._tx(storeName, "readonly").objectStore(storeName).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async getByIndex(storeName, indexName, value) {
    await this.init();
    return new Promise((resolve, reject) => {
      const req = this._tx(storeName, "readonly").objectStore(storeName).index(indexName).get(value);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async put(storeName, record) {
    await this.init();
    return new Promise((resolve, reject) => {
      const req = this._tx(storeName, "readwrite").objectStore(storeName).put(record);
      req.onsuccess = () => resolve(record);
      req.onerror = () => reject(req.error);
    });
  }

  async seedDefaultsIfEmpty() {
    const accounts = await this.getAll("accounts");
    if (accounts.length === 0) {
      for (const acc of DEFAULT_ACCOUNTS) {
        await this.put("accounts", { ...acc, updatedAt: new Date().toISOString(), syncStatus: "local" });
      }
    }

    const categories = await this.getAll("categories");
    if (categories.length === 0) {
      for (const cat of DEFAULT_CATEGORIES) {
        await this.put("categories", { ...cat, updatedAt: new Date().toISOString(), syncStatus: "local" });
      }
    }

    const settings = await this.getAll("settings");
    if (settings.length === 0) {
      for (const setting of DEFAULT_SETTINGS) {
        await this.put("settings", setting);
      }
    }
  }

  async getSetting(key, fallback = null) {
    const row = await this.getById("settings", key);
    return row ? row.value : fallback;
  }

  async setSetting(key, value, description = "") {
    return this.put("settings", { key, value, description, updatedAt: new Date().toISOString() });
  }

  async logAudit({ actorRole, action, entityType, entityId, oldValues = null, newValues = null, notes = "" }) {
    const log = {
      id: generateId("aud"),
      actorRole,
      action,
      entityType,
      entityId,
      oldValues,
      newValues,
      notes,
      createdAt: new Date().toISOString(),
      syncStatus: "local"
    };
    return this.put("auditLogs", log);
  }

  /**
   * Add a validated transaction with duplicate protection and audit trail.
   */
  async addTransaction(input) {
    await this.init();

    const amount = roundMoney(input.amount);
    if (amount <= 0) {
      throw new Error("Amount must be greater than ₹0.");
    }

    // Duplicate protection via idempotencyKey
    if (input.idempotencyKey) {
      const existing = await this.getByIndex("transactions", "idempotencyKey", input.idempotencyKey);
      if (existing) return existing;
    }

    const role = input.createdBy || "OWNER";
    if (input.txnType === "PERSONAL_EXPENSE" && role === "MANAGER") {
      throw new Error("Cart Manager is not allowed to record personal expenses.");
    }

    if (input.txnType === "ACCOUNT_TRANSFER") {
      if (!input.fromAccountId || !input.toAccountId || input.fromAccountId === input.toAccountId) {
        throw new Error("Please select two different accounts for a transfer.");
      }
    }

    // Approval threshold check (expenses above limit by Partner/Manager stay PENDING)
    const threshold = roundMoney(await this.getSetting("approvalThreshold", 1000));
    const isExpense = input.txnType === "BUSINESS_EXPENSE" || input.txnType === "PERSONAL_EXPENSE";
    const needsApproval = role !== "OWNER" && isExpense && amount > threshold;
    const approvalStatus = needsApproval ? "PENDING" : "APPROVED";

    const now = new Date().toISOString();
    const txn = {
      id: generateId("txn"),
      idempotencyKey: input.idempotencyKey || generateId("idem"),
      txnDate: input.txnDate || now.slice(0, 10),
      txnType: input.txnType,
      amount,
      categoryId: input.categoryId || null,
      fromAccountId: input.fromAccountId || null,
      toAccountId: input.toAccountId || null,
      paymentMethod: input.paymentMethod || "CASH",
      paidByRole: input.paidByRole || role,
      vendor: (input.vendor || "").trim(),
      notes: (input.notes || "").trim(),
      receiptDataUrl: input.receiptDataUrl || null,
      approvalStatus,
      approvedBy: approvalStatus === "APPROVED" ? role : null,
      approvedAt: approvalStatus === "APPROVED" ? now : null,
      rejectionReason: null,
      isReversed: false,
      reversalOfId: null,
      createdBy: role,
      createdAt: now,
      updatedAt: now,
      syncStatus: "local"
    };

    await this.put("transactions", txn);

    await this.logAudit({
      actorRole: role,
      action: "TRANSACTION_CREATED",
      entityType: "Transaction",
      entityId: txn.id,
      newValues: {
        txnType: txn.txnType,
        amount: txn.amount,
        txnDate: txn.txnDate,
        approvalStatus: txn.approvalStatus,
        notes: txn.notes
      }
    });

    return txn;
  }

  /**
   * Compute live account balance from opening balance + approved, non-reversed transactions.
   */
  async getAccountBalance(accountId) {
    const account = await this.getById("accounts", accountId);
    if (!account) return 0;
    const txns = await this.getAll("transactions");
    let balance = roundMoney(account.openingBalance);

    for (const t of txns) {
      if (t.approvalStatus !== "APPROVED" || t.isReversed) continue;
      if (t.toAccountId === accountId) balance += roundMoney(t.amount);
      if (t.fromAccountId === accountId) balance -= roundMoney(t.amount);
    }
    return roundMoney(balance);
  }
}

window.BBDB = new BundeliDB();
window.BBHelpers = { generateId, roundMoney };