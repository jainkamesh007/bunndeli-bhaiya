const ROLE_LABELS = {
  OWNER: "Kamesh (Owner)",
  PARTNER: "Sudhanshu (Partner)",
  MANAGER: "Cart Manager"
};

const TYPE_LABELS = {
  BUSINESS_INCOME: "Sale / Income",
  BUSINESS_EXPENSE: "Business Expense",
  PERSONAL_EXPENSE: "Personal Expense",
  PARTNER_SETTLEMENT: "Partner Settlement",
  CAPITAL_INTRODUCED: "Capital Introduced",
  LOAN_RECEIVED: "Loan Received",
  LOAN_REPAYMENT: "Loan Repayment",
  ACCOUNT_TRANSFER: "Account Transfer"
};

const AppState = {
  role: localStorage.getItem("bb_active_role") || "OWNER",
  activeScreen: "home",
  selectedPartner: "PARTNER",
  accounts: [],
  categories: [],
  receiptDataUrl: null,
  approvalThreshold: 1000
};

let currentClosingSummary = null;

function fmtINR(amount) {
  const num = Number(amount) || 0;
  return "₹" + num.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function todayISO() {
  const d = new Date();
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

function showAlert(message, type = "success") {
  const el = document.getElementById("appAlert");
  if (!el) return;
  el.className = `alert alert-${type} py-2 px-3 small fw-semibold`;
  el.textContent = message;
  el.classList.remove("d-none");
  setTimeout(() => el.classList.add("d-none"), 3500);
}

function updateDateBadge() {
  const badge = document.getElementById("todayDateBadge");
  if (!badge) return;
  badge.textContent = new Date().toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function updateConnectionStatus() {
  const el = document.getElementById("connectionStatus");
  if (!el) return;
  el.innerHTML = navigator.onLine
    ? '<i class="bi bi-wifi"></i> Local Storage Mode'
    : '<i class="bi bi-wifi-off"></i> Offline (Saving Locally)';
}

function applyRolePermissions(role) {
  AppState.role = role;
  localStorage.setItem("bb_active_role", role);

  const label = document.getElementById("activeRoleLabel");
  if (label) label.textContent = ROLE_LABELS[role] || ROLE_LABELS.OWNER;

  document.querySelectorAll(".owner-partner-only").forEach((el) => {
    el.style.display = role === "MANAGER" ? "none" : "";
  });

  document.querySelectorAll(".owner-only").forEach((el) => {
    el.style.display = role === "OWNER" ? "" : "none";
  });

  if (role === "MANAGER" && ["partners", "reports"].includes(AppState.activeScreen)) {
    navigateTo("home");
    return;
  }

  configureFormForType();
  renderTransactions();
  renderDashboard();
}

function navigateTo(screenId) {
  if (AppState.role === "MANAGER" && ["partners", "reports"].includes(screenId)) {
    screenId = "home";
  }
  AppState.activeScreen = screenId;

  document.querySelectorAll(".app-screen").forEach((section) => {
    section.classList.toggle("active", section.id === `screen-${screenId}`);
  });
  document.querySelectorAll(".nav-item-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.screen === screenId);
  });

  if (screenId === "home") renderDashboard();
  if (screenId === "transactions") renderTransactions();
  if (screenId === "partners") renderPartners();
  if (screenId === "reports") window.BBReports.render();
  if (screenId === "settings") renderClosingScreen(null);
  if (screenId === "add") {
    document.getElementById("idempotencyKey").value = window.BBHelpers.generateId("idem");
    configureFormForType();
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function loadMetadata() {
  AppState.accounts = await window.BBDB.getAll("accounts");
  AppState.categories = await window.BBDB.getAll("categories");
  AppState.approvalThreshold = await window.BBDB.getSetting("approvalThreshold", 1000);
  const tVal = document.getElementById("thresholdVal");
  if (tVal) tVal.textContent = AppState.approvalThreshold;
}

function populateSelect(selectEl, items, labelFn) {
  if (!selectEl) return;
  selectEl.innerHTML = items.map((item) => `<option value="${item.id}">${labelFn(item)}</option>`).join("");
}

function configureFormForType() {
  const typeEl = document.getElementById("txnType");
  if (!typeEl) return;

  if (
    AppState.role === "MANAGER" &&
    ["PERSONAL_EXPENSE", "CAPITAL_INTRODUCED", "LOAN_RECEIVED", "LOAN_REPAYMENT"].includes(typeEl.value)
  ) {
    typeEl.value = "BUSINESS_EXPENSE";
  }

  const type = typeEl.value;
  const catGroup = document.getElementById("categoryGroup");
  const fromGroup = document.getElementById("fromAccountGroup");
  const toGroup = document.getElementById("toAccountGroup");
  const paidByGroup = document.getElementById("paidByGroup");

  const visibleAccounts = AppState.accounts.filter((a) => {
    if (!a.active) return false;
    if (AppState.role === "MANAGER") return a.scope === "BUSINESS";
    return true;
  });
  const bizAccounts = visibleAccounts.filter((a) => a.scope === "BUSINESS");

  const catSelect = document.getElementById("txnCategory");
  const fromSelect = document.getElementById("txnFromAccount");
  const toSelect = document.getElementById("txnToAccount");

  if (type === "BUSINESS_INCOME") {
    catGroup.style.display = "";
    fromGroup.style.display = "none";
    toGroup.style.display = "";
    paidByGroup.style.display = "none";
    populateSelect(catSelect, AppState.categories.filter((c) => c.kind === "INCOME" && c.active), (c) => c.name);
    populateSelect(toSelect, bizAccounts, (a) => a.name);
  } else if (type === "BUSINESS_EXPENSE") {
    catGroup.style.display = "";
    fromGroup.style.display = "";
    toGroup.style.display = "none";
    paidByGroup.style.display = "";
    populateSelect(catSelect, AppState.categories.filter((c) => c.kind === "EXPENSE" && c.scope === "BUSINESS" && c.active), (c) => c.name);
    populateSelect(fromSelect, visibleAccounts, (a) => a.name);
  } else if (type === "PERSONAL_EXPENSE") {
    catGroup.style.display = "";
    fromGroup.style.display = "";
    toGroup.style.display = "none";
    paidByGroup.style.display = "";
    populateSelect(catSelect, AppState.categories.filter((c) => c.kind === "EXPENSE" && c.scope === "PERSONAL" && c.active), (c) => c.name);
    populateSelect(fromSelect, visibleAccounts.filter((a) => a.scope === "PERSONAL"), (a) => a.name);
  } else if (type === "ACCOUNT_TRANSFER") {
    catGroup.style.display = "none";
    fromGroup.style.display = "";
    toGroup.style.display = "";
    paidByGroup.style.display = "none";
    populateSelect(fromSelect, visibleAccounts, (a) => a.name);
    populateSelect(toSelect, visibleAccounts, (a) => a.name);
  } else if (type === "CAPITAL_INTRODUCED" || type === "LOAN_RECEIVED") {
    catGroup.style.display = "none";
    fromGroup.style.display = "none";
    toGroup.style.display = "";
    paidByGroup.style.display = "";
    populateSelect(toSelect, bizAccounts, (a) => a.name);
  } else if (type === "LOAN_REPAYMENT") {
    catGroup.style.display = "none";
    fromGroup.style.display = "";
    toGroup.style.display = "none";
    paidByGroup.style.display = "none";
    populateSelect(fromSelect, bizAccounts, (a) => a.name);
  }

  updateApprovalNotice();
}

function updateApprovalNotice() {
  const notice = document.getElementById("approvalNotice");
  if (!notice) return;
  const amt = Number(document.getElementById("txnAmount")?.value) || 0;
  const type = document.getElementById("txnType")?.value;
  const isExpense = type === "BUSINESS_EXPENSE" || type === "PERSONAL_EXPENSE";
  const show = AppState.role !== "OWNER" && isExpense && amt > AppState.approvalThreshold;
  notice.classList.toggle("d-none", !show);
}

async function handleTxnSubmit(event) {
  event.preventDefault();
  const type = document.getElementById("txnType").value;
  const amount = document.getElementById("txnAmount").value;
  const txnDate = document.getElementById("txnDate").value;
  const categoryId = document.getElementById("categoryGroup").style.display === "none" ? null : document.getElementById("txnCategory").value;
  const fromAccountId = document.getElementById("fromAccountGroup").style.display === "none" ? null : document.getElementById("txnFromAccount").value;
  const toAccountId = document.getElementById("toAccountGroup").style.display === "none" ? null : document.getElementById("txnToAccount").value;
  const paymentMethod = document.getElementById("txnMethod").value;
  const paidByRole = document.getElementById("paidByGroup").style.display === "none" ? AppState.role : document.getElementById("txnPaidBy").value;
  const notes = document.getElementById("txnNotes").value;
  const idempotencyKey = document.getElementById("idempotencyKey").value;

  try {
    const saved = await window.BBDB.addTransaction({
      idempotencyKey,
      txnDate,
      txnType: type,
      amount,
      categoryId,
      fromAccountId,
      toAccountId,
      paymentMethod,
      paidByRole,
      notes,
      receiptDataUrl: AppState.receiptDataUrl,
      createdBy: AppState.role
    });

    const claim = await window.BBAccounting.ensureClaimForTransaction(saved);

    document.getElementById("txnForm").reset();
    document.getElementById("txnDate").value = todayISO();
    document.getElementById("idempotencyKey").value = window.BBHelpers.generateId("idem");
    AppState.receiptDataUrl = null;
    document.getElementById("receiptPreviewWrap").classList.add("d-none");
    configureFormForType();

    let msg = `Saved ${fmtINR(saved.amount)} successfully.`;
    let alertType = "success";
    if (saved.approvalStatus === "PENDING") {
      msg = `Saved ${fmtINR(saved.amount)} as Pending Approval.`;
      alertType = "warning";
    } else if (claim) {
      const who = claim.partnerRole === "OWNER" ? "Kamesh" : "Sudhanshu";
      msg = `Saved ${fmtINR(saved.amount)} + created ${fmtINR(claim.originalAmount)} claim for ${who}.`;
    }

    showAlert(msg, alertType);
    await renderDashboard();
  } catch (err) {
    showAlert(err.message || "Could not save transaction.", "danger");
  }
}

function getCategoryName(id) {
  const c = AppState.categories.find((x) => x.id === id);
  return c ? c.name : "";
}

function getAccountName(id) {
  const a = AppState.accounts.find((x) => x.id === id);
  return a ? a.name : "";
}

function renderTxnCard(t) {
  const cat = getCategoryName(t.categoryId) || TYPE_LABELS[t.txnType] || t.txnType;
  const isIncome = t.txnType === "BUSINESS_INCOME";
  const isTransfer = t.txnType === "ACCOUNT_TRANSFER";
  const amtClass = isIncome ? "text-profit" : isTransfer ? "text-primary" : "text-loss";
  const sign = isIncome ? "+" : isTransfer ? "" : "-";

  const statusBadge =
    t.approvalStatus === "PENDING"
      ? '<span class="badge bg-warning text-dark">Pending</span>'
      : t.approvalStatus === "REJECTED"
        ? '<span class="badge bg-danger">Rejected</span>'
        : '<span class="badge bg-light text-success border">Approved</span>';

  const acctText = isTransfer
    ? `${getAccountName(t.fromAccountId)} → ${getAccountName(t.toAccountId)}`
    : getAccountName(t.toAccountId) || getAccountName(t.fromAccountId);

  const showOwnerActions = AppState.role === "OWNER" && t.approvalStatus === "PENDING" && !t.isReversed;
  const actionButtons = showOwnerActions
    ? `
      <div class="d-flex gap-2 mt-2 pt-2 border-top">
        <button type="button" class="btn btn-sm btn-success flex-fill fw-bold btn-approve-txn" data-txn-id="${t.id}">
          <i class="bi bi-check-lg"></i> Approve
        </button>
        <button type="button" class="btn btn-sm btn-outline-danger flex-fill fw-bold btn-reject-txn" data-txn-id="${t.id}">
          <i class="bi bi-x-lg"></i> Reject
        </button>
      </div>
    `
    : "";

  const rejectNote =
    t.approvalStatus === "REJECTED" && t.rejectionReason
      ? `<div class="text-danger mt-1" style="font-size:0.74rem;"><strong>Reason:</strong> ${t.rejectionReason}</div>`
      : "";

  return `
    <div class="border rounded-3 p-2 mb-2 bg-white">
      <div class="d-flex justify-content-between align-items-start">
        <div>
          <div class="fw-bold small">${cat} ${statusBadge}</div>
          <div class="text-muted" style="font-size:0.75rem;">
            ${t.txnDate} • ${t.paymentMethod} • ${acctText}
          </div>
          ${t.notes ? `<div class="small mt-1">${t.notes}</div>` : ""}
          ${rejectNote}
        </div>
        <div class="fw-bold ${amtClass}">${sign}${fmtINR(t.amount)}</div>
      </div>
      ${actionButtons}
    </div>
  `;
}

async function bindApprovalButtons(container) {
  if (!container) return;

  container.querySelectorAll(".btn-approve-txn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const { txn, claim } = await window.BBClosing.approveTransaction(btn.dataset.txnId, AppState.role);
        const msg = claim
          ? `Approved ${fmtINR(txn.amount)} and created partner claim.`
          : `Approved ${fmtINR(txn.amount)}.`;
        showAlert(msg, "success");
        await renderTransactions();
        await renderDashboard();
      } catch (err) {
        showAlert(err.message, "danger");
      }
    });
  });

  container.querySelectorAll(".btn-reject-txn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const reason = prompt("Enter reason for rejecting this expense:");
      if (reason === null) return;
      try {
        await window.BBClosing.rejectTransaction(btn.dataset.txnId, AppState.role, reason);
        showAlert("Expense rejected. History preserved.", "warning");
        await renderTransactions();
        await renderDashboard();
      } catch (err) {
        showAlert(err.message, "danger");
      }
    });
  });
}

async function renderTransactions() {
  const container = document.getElementById("transactionsListContainer");
  if (!container) return;

  let txns = await window.BBDB.getAll("transactions");
  if (AppState.role === "MANAGER") {
    txns = txns.filter((t) => t.txnType !== "PERSONAL_EXPENSE");
  }

  const q = (document.getElementById("filterSearch")?.value || "").toLowerCase().trim();
  const fType = document.getElementById("filterType")?.value || "ALL";
  const fStatus = document.getElementById("filterStatus")?.value || "ALL";
  const fDate = document.getElementById("filterDate")?.value || "";

  txns = txns.filter((t) => {
    if (fType !== "ALL" && t.txnType !== fType) return false;
    if (fStatus !== "ALL" && t.approvalStatus !== fStatus) return false;
    if (fDate && t.txnDate !== fDate) return false;
    if (q) {
      const hay = `${t.notes} ${t.amount} ${getCategoryName(t.categoryId)} ${TYPE_LABELS[t.txnType]}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  txns.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  document.getElementById("txnCountBadge").textContent = txns.length;

  container.innerHTML = txns.length
    ? txns.map(renderTxnCard).join("")
    : '<div class="text-muted small py-3 text-center">No matching transactions found.</div>';

  await bindApprovalButtons(container);
}

async function renderDashboard() {
  const today = todayISO();
  const thisMonth = today.slice(0, 7);

  const [todayPL, monthPL, txns, kameshSum, sudhanshuSum] = await Promise.all([
    window.BBAccounting.getBusinessPL((t) => t.txnDate === today),
    window.BBAccounting.getBusinessPL((t) => t.txnDate.startsWith(thisMonth)),
    window.BBDB.getAll("transactions"),
    window.BBAccounting.getPartnerSummary("OWNER"),
    window.BBAccounting.getPartnerSummary("PARTNER")
  ]);

  const pendingCount = txns.filter((t) => !t.isReversed && t.approvalStatus === "PENDING").length;

  document.getElementById("dashTodaySales").textContent = fmtINR(todayPL.income);
  document.getElementById("dashTodayExpenses").textContent = fmtINR(todayPL.expenses);
  document.getElementById("dashTodayNet").textContent = fmtINR(todayPL.profit);
  document.getElementById("dashTodayNet").className = `metric-value sm ${todayPL.profit >= 0 ? "text-profit" : "text-loss"}`;

  document.getElementById("dashMonthSales").textContent = fmtINR(monthPL.income);
  document.getElementById("dashMonthExpenses").textContent = fmtINR(monthPL.expenses);
  document.getElementById("dashMonthProfit").textContent = fmtINR(monthPL.profit);
  document.getElementById("dashMonthProfit").className = `fw-bold ${monthPL.profit >= 0 ? "text-profit" : "text-loss"}`;

  document.getElementById("balCash").textContent = fmtINR(await window.BBDB.getAccountBalance("acc_biz_cash"));
  document.getElementById("balUpi").textContent = fmtINR(await window.BBDB.getAccountBalance("acc_biz_upi"));
  document.getElementById("balBank").textContent = fmtINR(await window.BBDB.getAccountBalance("acc_biz_bank"));

  document.getElementById("dueKamesh").textContent = fmtINR(kameshSum.outstanding);
  document.getElementById("dueSudhanshu").textContent = fmtINR(sudhanshuSum.outstanding);
  document.getElementById("pendingCount").textContent = pendingCount;

  const recentEl = document.getElementById("recentTxnList");
  const visible = (AppState.role === "MANAGER" ? txns.filter((t) => t.txnType !== "PERSONAL_EXPENSE") : txns)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);

  recentEl.innerHTML = visible.length
    ? visible.map(renderTxnCard).join("")
    : 'No transactions recorded yet. Tap <strong>Add Sale</strong> or <strong>Add Expense</strong> to start.';

  await bindApprovalButtons(recentEl);
  if (window.BBBackup) await window.BBBackup.updateBackupBanner();
}

function updateSettlementPreview() {
  let total = 0;
  document.querySelectorAll(".claim-alloc-input").forEach((inp) => {
    const val = Number(inp.value) || 0;
    if (val > 0) total += val;
  });
  const el = document.getElementById("settlementTotalPreview");
  if (el) el.textContent = fmtINR(window.BBHelpers.roundMoney(total));
}

async function renderPartners() {
  const [kamesh, sudhanshu] = await Promise.all([
    window.BBAccounting.getPartnerSummary("OWNER"),
    window.BBAccounting.getPartnerSummary("PARTNER")
  ]);

  document.getElementById("partnerKameshDue").textContent = fmtINR(kamesh.outstanding);
  document.getElementById("partnerKameshCap").textContent = fmtINR(kamesh.totalCapital);
  document.getElementById("partnerSudhanshuDue").textContent = fmtINR(sudhanshu.outstanding);
  document.getElementById("partnerSudhanshuCap").textContent = fmtINR(sudhanshu.totalCapital);
  document.getElementById("partnerTotalLiability").textContent = fmtINR(kamesh.outstanding + sudhanshu.outstanding);

  const btnSud = document.getElementById("tabPartnerSudhanshu");
  const btnKam = document.getElementById("tabPartnerKamesh");
  const isSud = AppState.selectedPartner === "PARTNER";
  btnSud.className = isSud ? "btn btn-warning fw-bold active" : "btn btn-outline-warning fw-bold";
  btnKam.className = !isSud ? "btn btn-warning fw-bold active" : "btn btn-outline-warning fw-bold";

  const selected = isSud ? sudhanshu : kamesh;
  document.getElementById("selPartnerClaimed").textContent = fmtINR(selected.totalClaimed);
  document.getElementById("selPartnerSettled").textContent = fmtINR(selected.totalSettled);
  document.getElementById("selPartnerDue").textContent = fmtINR(selected.outstanding);

  const openContainer = document.getElementById("openClaimsContainer");
  const settleControls = document.getElementById("settlementControls");

  if (selected.openClaims.length === 0) {
    openContainer.innerHTML = '<div class="text-muted small text-center py-2">No open reimbursement claims for this partner.</div>';
    settleControls.classList.add("d-none");
  } else {
    openContainer.innerHTML = selected.openClaims.map((c) => `
      <div class="border rounded-3 p-2 mb-2 bg-white">
        <div class="d-flex justify-content-between align-items-center mb-1">
          <div>
            <div class="fw-bold small">${c.categoryName}</div>
            <div class="text-muted" style="font-size:0.74rem;">
              ${c.claimDate} • Paid: ${fmtINR(c.originalAmount)} • Settled: ${fmtINR(c.settledAmount)}
            </div>
          </div>
          <div class="text-end">
            <div class="fw-bold text-warning small">Due: ${fmtINR(c.remainingAmount)}</div>
            <button type="button" class="btn btn-link btn-sm p-0 text-decoration-none fill-full-btn" data-claim-id="${c.id}" data-max="${c.remainingAmount}">Fill Full</button>
          </div>
        </div>
        <div class="input-group input-group-sm mt-1">
          <span class="input-group-text">Settle ₹</span>
          <input type="number" step="0.01" min="0" max="${c.remainingAmount}" class="form-control claim-alloc-input" data-claim-id="${c.id}" placeholder="0.00">
        </div>
      </div>
    `).join("");

    populateSelect(
      document.getElementById("settleAccount"),
      AppState.accounts.filter((a) => a.scope === "BUSINESS" && a.active),
      (a) => a.name
    );
    document.getElementById("settleDate").value = todayISO();
    settleControls.classList.remove("d-none");

    openContainer.querySelectorAll(".claim-alloc-input").forEach((inp) => {
      inp.addEventListener("input", updateSettlementPreview);
    });
    openContainer.querySelectorAll(".fill-full-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = openContainer.querySelector(`.claim-alloc-input[data-claim-id="${btn.dataset.claimId}"]`);
        if (inp) {
          inp.value = btn.dataset.max;
          updateSettlementPreview();
        }
      });
    });
    updateSettlementPreview();
  }

  const histEl = document.getElementById("settlementHistoryContainer");
  if (selected.settlements.length === 0) {
    histEl.innerHTML = '<div class="text-muted small py-2 text-center">No settlements recorded yet for this partner.</div>';
  } else {
    histEl.innerHTML = selected.settlements.map((s) => `
      <div class="border rounded-3 p-2 mb-2 bg-light">
        <div class="d-flex justify-content-between align-items-center">
          <strong class="small">${s.settlementDate} • ${s.paidFromAccountName}</strong>
          <strong class="text-profit small">${fmtINR(s.totalAmount)}</strong>
        </div>
        <div class="text-muted mt-1" style="font-size:0.74rem;">
          ${s.allocations.map((a) => `${a.categoryName}: ₹${a.allocatedAmount} (left ₹${a.newRemaining})`).join(" | ")}
        </div>
      </div>
    `).join("");
  }
}

async function handleSettlementSubmit(event) {
  event.preventDefault();
  const allocations = [];
  document.querySelectorAll(".claim-alloc-input").forEach((inp) => {
    const val = Number(inp.value) || 0;
    if (val > 0) {
      allocations.push({ claimId: inp.dataset.claimId, amount: val });
    }
  });

  try {
    const stl = await window.BBAccounting.settlePartnerClaims({
      actorRole: AppState.role,
      partnerRole: AppState.selectedPartner,
      paidFromAccountId: document.getElementById("settleAccount").value,
      paymentMethod: document.getElementById("settleMethod").value,
      settlementDate: document.getElementById("settleDate").value,
      allocations,
      notes: document.getElementById("settleNotes").value
    });
    document.getElementById("settleNotes").value = "";
    showAlert(`Recorded settlement of ${fmtINR(stl.totalAmount)} against ${stl.allocations.length} claim(s).`, "success");
    await renderPartners();
    await renderDashboard();
  } catch (err) {
    showAlert(err.message || "Could not record settlement.", "danger");
  }
}

function updateClosingVarianceUI() {
  const box = document.getElementById("closingVarianceBox");
  const actualRaw = document.getElementById("closingActualCash").value;
  if (!currentClosingSummary || actualRaw === "") {
    box.classList.add("d-none");
    return;
  }
  const actual = Number(actualRaw) || 0;
  const variance = window.BBHelpers.roundMoney(actual - currentClosingSummary.expectedCash);
  box.classList.remove("d-none");

  if (variance === 0) {
    box.className = "alert alert-success py-2 px-3 small mb-2";
    box.innerHTML = '<i class="bi bi-check-circle me-1"></i> Cash matches perfectly! Variance: <strong>₹0</strong>';
  } else if (variance < 0) {
    box.className = "alert alert-danger py-2 px-3 small mb-2";
    box.innerHTML = `<i class="bi bi-exclamation-triangle me-1"></i> Cash <strong>SHORTAGE</strong> of <strong>${fmtINR(Math.abs(variance))}</strong>. Explanation required.`;
  } else {
    box.className = "alert alert-warning py-2 px-3 small mb-2";
    box.innerHTML = `<i class="bi bi-exclamation-circle me-1"></i> Cash <strong>EXCESS</strong> of <strong>${fmtINR(variance)}</strong>. Explanation required.`;
  }
}

async function renderClosingScreen(manualOpening = null) {
  const dateInput = document.getElementById("closingDate");
  if (!dateInput) return;
  if (!dateInput.value) dateInput.value = todayISO();
  const closingDate = dateInput.value;

  const summary = await window.BBClosing.calculateDaySummary(closingDate, manualOpening);
  currentClosingSummary = summary;

  if (manualOpening === null) {
    document.getElementById("closingOpeningCash").value = summary.openingCash;
  }

  document.getElementById("clsCashSales").textContent = fmtINR(summary.cashSales);
  document.getElementById("clsOtherCashIn").textContent = fmtINR(summary.otherCashReceived);
  document.getElementById("clsCashExpenses").textContent = fmtINR(summary.cashExpenses);
  document.getElementById("clsStaffCash").textContent = fmtINR(summary.cashPaidToStaff);
  document.getElementById("clsOtherCashOut").textContent = fmtINR(summary.cashTransferredToPartners + summary.otherCashPayments);
  document.getElementById("clsExpectedCash").textContent = fmtINR(summary.expectedCash);
  document.getElementById("clsUpiSales").textContent = fmtINR(summary.upiSales);

  const badge = document.getElementById("closingStatusBadge");
  const closeBtn = document.getElementById("closeDayBtn");
  const reopenBtn = document.getElementById("reopenDayBtn");
  const existing = summary.existingClosing;

  if (existing && existing.status === "CLOSED") {
    badge.className = "badge bg-success";
    badge.textContent = "Closed";
    document.getElementById("closingActualCash").value = existing.actualCash;
    document.getElementById("closingVarianceReason").value = existing.varianceReason || "";
    document.getElementById("closingNotes").value = existing.notes || "";
    closeBtn.disabled = true;
    reopenBtn.classList.toggle("d-none", AppState.role !== "OWNER");
  } else {
    badge.className = "badge bg-secondary";
    badge.textContent = "Open";
    closeBtn.disabled = false;
    reopenBtn.classList.add("d-none");
  }

  updateClosingVarianceUI();

  const all = (await window.BBDB.getAll("dailyClosings"))
    .sort((a, b) => b.closingDate.localeCompare(a.closingDate))
    .slice(0, 7);
  const listEl = document.getElementById("recentClosingsList");
  if (!all.length) {
    listEl.innerHTML = "No closed days yet.";
  } else {
    listEl.innerHTML = all.map((c) => {
      const vClass = c.variance === 0 ? "text-profit" : "text-loss";
      return `
        <div class="d-flex justify-content-between align-items-center border-bottom py-2 small text-start">
          <div>
            <strong>${c.closingDate}</strong> <span class="badge ${c.status === "CLOSED" ? "bg-success" : "bg-warning text-dark"}">${c.status}</span>
            <div class="text-muted" style="font-size:0.73rem;">Exp: ${fmtINR(c.expectedCash)} | Actual: ${fmtINR(c.actualCash)}</div>
          </div>
          <strong class="${vClass}">${c.variance === 0 ? "Matched" : fmtINR(c.variance)}</strong>
        </div>
      `;
    }).join("");
  }

  const thresholdInp = document.getElementById("settingThresholdInput");
  if (thresholdInp) thresholdInp.value = await window.BBDB.getSetting("approvalThreshold", 1000);
}

document.addEventListener("DOMContentLoaded", async () => {
  await window.BBDB.init();
  await loadMetadata();

  updateDateBadge();
  updateConnectionStatus();
  document.getElementById("txnDate").value = todayISO();
  document.getElementById("idempotencyKey").value = window.BBHelpers.generateId("idem");

  applyRolePermissions(AppState.role);

  window.addEventListener("online", updateConnectionStatus);
  window.addEventListener("offline", updateConnectionStatus);

  document.querySelectorAll(".nav-item-btn").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.screen));
  });

  document.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.preset) document.getElementById("txnType").value = btn.dataset.preset;
      if (btn.dataset.filterStatus) document.getElementById("filterStatus").value = btn.dataset.filterStatus;
      navigateTo(btn.dataset.jump);
    });
  });

  document.querySelectorAll("#roleModal [data-role]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyRolePermissions(btn.dataset.role);
      const modal = bootstrap.Modal.getInstance(document.getElementById("roleModal"));
      if (modal) modal.hide();
    });
  });

  document.getElementById("txnType")?.addEventListener("change", configureFormForType);
  document.getElementById("txnAmount")?.addEventListener("input", updateApprovalNotice);
  document.getElementById("txnForm")?.addEventListener("submit", handleTxnSubmit);
  document.getElementById("settlementForm")?.addEventListener("submit", handleSettlementSubmit);

  document.getElementById("tabPartnerSudhanshu")?.addEventListener("click", () => {
    AppState.selectedPartner = "PARTNER";
    renderPartners();
  });
  document.getElementById("tabPartnerKamesh")?.addEventListener("click", () => {
    AppState.selectedPartner = "OWNER";
    renderPartners();
  });

  document.getElementById("txnReceipt")?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) {
      AppState.receiptDataUrl = null;
      document.getElementById("receiptPreviewWrap").classList.add("d-none");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      AppState.receiptDataUrl = reader.result;
      document.getElementById("receiptPreview").src = reader.result;
      document.getElementById("receiptPreviewWrap").classList.remove("d-none");
    };
    reader.readAsDataURL(file);
  });

  ["filterSearch", "filterType", "filterStatus", "filterDate"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", renderTransactions);
    document.getElementById(id)?.addEventListener("change", renderTransactions);
  });

  document.getElementById("closingDate")?.addEventListener("change", () => renderClosingScreen(null));
  document.getElementById("closingOpeningCash")?.addEventListener("input", (e) => renderClosingScreen(e.target.value));
  document.getElementById("closingActualCash")?.addEventListener("input", updateClosingVarianceUI);

  document.getElementById("closingForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const rec = await window.BBClosing.closeDay({
        closingDate: document.getElementById("closingDate").value,
        openingCash: document.getElementById("closingOpeningCash").value,
        actualCash: document.getElementById("closingActualCash").value,
        varianceReason: document.getElementById("closingVarianceReason").value,
        notes: document.getElementById("closingNotes").value,
        actorRole: AppState.role
      });
      showAlert(`Day ${rec.closingDate} closed. Expected ${fmtINR(rec.expectedCash)}, Actual ${fmtINR(rec.actualCash)}.`, "success");
      await renderClosingScreen(null);
    } catch (err) {
      showAlert(err.message, "danger");
    }
  });

  document.getElementById("reopenDayBtn")?.addEventListener("click", async () => {
    const reason = prompt("Reason for reopening this closed day?");
    if (reason === null) return;
    try {
      await window.BBClosing.reopenDay(document.getElementById("closingDate").value, AppState.role, reason);
      showAlert("Day reopened for corrections.", "warning");
      await renderClosingScreen(null);
    } catch (err) {
      showAlert(err.message, "danger");
    }
  });

  document.getElementById("thresholdForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (AppState.role !== "OWNER") return;
    const val = window.BBHelpers.roundMoney(document.getElementById("settingThresholdInput").value);
    if (val < 0) return showAlert("Threshold cannot be negative.", "danger");
    await window.BBDB.setSetting("approvalThreshold", val, "Expenses above this INR amount require Owner approval");
    AppState.approvalThreshold = val;
    document.getElementById("thresholdVal").textContent = val;
    showAlert(`Approval threshold updated to ${fmtINR(val)}.`, "success");
  });

  document.getElementById("reportMonth")?.addEventListener("change", (e) => {
    window.BBReports.render(e.target.value);
  });
  document.getElementById("exportTxnCsvBtn")?.addEventListener("click", () => {
    window.BBReports.exportTransactionsCsv();
  });
  document.getElementById("exportPartnerCsvBtn")?.addEventListener("click", () => {
    window.BBReports.exportPartnerStatementCsv();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("./sw.js")
      .then(() => console.log("Bundeli Bhaiya Service Worker registered."))
      .catch((err) => console.warn("Service Worker registration skipped:", err));
  }

  await window.BBBackup.updateBackupBanner();

  document.getElementById("quickBackupBtn")?.addEventListener("click", async () => {
    try {
      const res = await window.BBBackup.exportJsonBackup();
      showAlert(`Backup saved: ${res.filename}`, "success");
    } catch (err) {
      showAlert(err.message || "Backup failed.", "danger");
    }
  });

  document.getElementById("exportJsonBackupBtn")?.addEventListener("click", async () => {
    try {
      const res = await window.BBBackup.exportJsonBackup();
      showAlert(`Exported ${res.counts.transactions} transaction(s) to ${res.filename}.`, "success");
    } catch (err) {
      showAlert(err.message || "Could not export backup.", "danger");
    }
  });

  document.getElementById("importJsonBackupBtn")?.addEventListener("click", async () => {
    const fileInput = document.getElementById("importBackupFile");
    const file = fileInput?.files?.[0];
    if (!file) {
      showAlert("Select a .json backup file first.", "warning");
      return;
    }
    const ok = confirm("Restoring will replace all current data on this phone with the backup file. Continue?");
    if (!ok) return;

    try {
      const info = await window.BBBackup.importJsonBackup(file);
      fileInput.value = "";
      await loadMetadata();
      await renderDashboard();
      await renderTransactions();
      await renderPartners();
      await renderClosingScreen(null);
      showAlert(`Restored ${info.transactions} transaction(s) and ${info.claims} claim(s).`, "success");
    } catch (err) {
      showAlert(err.message || "Restore failed.", "danger");
    }
  });

  document.getElementById("clearDbTestBtn")?.addEventListener("click", async () => {
    const ok = confirm("This will wipe all local transactions on this phone. Make sure you already exported a JSON backup. Continue?");
    if (!ok) return;
    try {
      await window.BBBackup.clearAllDataForTest();
      await loadMetadata();
      await renderDashboard();
      await renderTransactions();
      await renderPartners();
      await renderClosingScreen(null);
      showAlert("Local database cleared and reset to defaults.", "warning");
    } catch (err) {
      showAlert(err.message || "Could not clear data.", "danger");
    }
  });
});
