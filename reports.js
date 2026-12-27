/**
 * Bundeli Bhaiya Reports, Charts, CSV Export & Audit Log Module
 * Generates all figures directly from IndexedDB transactions.
 */

class BundeliReports {
  constructor() {
    this.charts = {
      pnl: null,
      category: null
    };
  }

  _inMonth(dateStr, monthStr) {
    return Boolean(dateStr && monthStr && dateStr.startsWith(monthStr));
  }

  _safeDestroy(chartKey) {
    if (this.charts[chartKey]) {
      this.charts[chartKey].destroy();
      this.charts[chartKey] = null;
    }
  }

  _csvEscape(value) {
    const str = value === null || value === undefined ? "" : String(value);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  _downloadCsv(filename, headers, rows) {
    const lines = [
      headers.map(h => this._csvEscape(h)).join(","),
      ...rows.map(row => row.map(cell => this._csvEscape(cell)).join(","))
    ];
    // UTF-8 BOM ensures Excel opens the INR (₹) symbol properly
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async getMonthData(monthStr) {
    const [txns, categories, accounts, claims, settlements, kamesh, sudhanshu, auditLogs] =
      await Promise.all([
        window.BBDB.getAll("transactions"),
        window.BBDB.getAll("categories"),
        window.BBDB.getAll("accounts"),
        window.BBDB.getAll("claims"),
        window.BBDB.getAll("settlements"),
        window.BBAccounting.getPartnerSummary("OWNER"),
        window.BBAccounting.getPartnerSummary("PARTNER"),
        window.BBDB.getAll("auditLogs")
      ]);

    const catMap = Object.fromEntries(categories.map(c => [c.id, c.name]));
    const accMap = Object.fromEntries(accounts.map(a => [a.id, a.name]));

    let bizIncome = 0;
    let bizExpense = 0;
    let cashIn = 0;
    let cashOut = 0;
    let capitalIn = 0;
    let loansIn = 0;
    let loansRepaid = 0;
    let transfersTotal = 0;
    let personalTotal = 0;

    const incomeByMethod = { CASH: 0, UPI: 0, BANK_TRANSFER: 0, OTHER: 0 };
    const bizExpByCategory = {};
    const personalItems = [];
    const monthTxns = [];

    for (const t of txns) {
      if (!this._inMonth(t.txnDate, monthStr)) continue;
      monthTxns.push(t);

      if (t.isReversed || t.approvalStatus !== "APPROVED") continue;
      const amt = Number(t.amount) || 0;

      if (t.txnType === "BUSINESS_INCOME") {
        bizIncome += amt;
        const mKey = incomeByMethod[t.paymentMethod] !== undefined ? t.paymentMethod : "OTHER";
        incomeByMethod[mKey] += amt;
      } else if (t.txnType === "BUSINESS_EXPENSE") {
        bizExpense += amt;
        const cName = catMap[t.categoryId] || "Uncategorized";
        bizExpByCategory[cName] = window.BBHelpers.roundMoney((bizExpByCategory[cName] || 0) + amt);
      } else if (t.txnType === "PERSONAL_EXPENSE") {
        personalTotal += amt;
        personalItems.push({
          ...t,
          categoryName: catMap[t.categoryId] || "Personal",
          accountName: accMap[t.fromAccountId] || ""
        });
      } else if (t.txnType === "CAPITAL_INTRODUCED") {
        capitalIn += amt;
      } else if (t.txnType === "LOAN_RECEIVED") {
        loansIn += amt;
      } else if (t.txnType === "LOAN_REPAYMENT") {
        loansRepaid += amt;
      } else if (t.txnType === "ACCOUNT_TRANSFER") {
        transfersTotal += amt;
      }

      if (t.toAccountId === "acc_biz_cash") cashIn += amt;
      if (t.fromAccountId === "acc_biz_cash") cashOut += amt;
    }

    const r = window.BBHelpers.roundMoney;
    return {
      monthStr,
      bizIncome: r(bizIncome),
      bizExpense: r(bizExpense),
      netProfit: r(bizIncome - bizExpense),
      incomeByMethod: {
        CASH: r(incomeByMethod.CASH),
        UPI: r(incomeByMethod.UPI),
        BANK_TRANSFER: r(incomeByMethod.BANK_TRANSFER),
        OTHER: r(incomeByMethod.OTHER)
      },
      bizExpByCategory,
      personalTotal: r(personalTotal),
      personalItems: personalItems.sort((a, b) => b.txnDate.localeCompare(a.txnDate)),
      cashFlow: {
        cashIn: r(cashIn),
        cashOut: r(cashOut),
        netCash: r(cashIn - cashOut)
      },
      financing: {
        capitalIn: r(capitalIn),
        loansIn: r(loansIn),
        loansRepaid: r(loansRepaid),
        transfersTotal: r(transfersTotal)
      },
      partners: { kamesh, sudhanshu },
      claims,
      settlements,
      monthTxns,
      catMap,
      accMap,
      auditLogs: auditLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    };
  }

  _renderCharts(data) {
    if (typeof Chart === "undefined") {
      // Offline without cached Chart.js CDN — show clean notice instead of throwing
      const wrap = document.getElementById("chartsOfflineNotice");
      if (wrap) wrap.classList.remove("d-none");
      return;
    }
    const wrap = document.getElementById("chartsOfflineNotice");
    if (wrap) wrap.classList.add("d-none");

    // 1. Income vs Expense vs Profit bar chart
    const pnlCanvas = document.getElementById("chartPnl");
    if (pnlCanvas) {
      this._safeDestroy("pnl");
      this.charts.pnl = new Chart(pnlCanvas, {
        type: "bar",
        data: {
          labels: ["Sales", "Expenses", "Operating Profit"],
          datasets: [{
            label: "INR (₹)",
            data: [data.bizIncome, data.bizExpense, data.netProfit],
            backgroundColor: [
              "#15803d",
              "#b91c1c",
              data.netProfit >= 0 ? "#b45309" : "#7f1d1d"
            ],
            borderRadius: 8
          }]
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: { y: { beginAtZero: true } }
        }
      });
    }

    // 2. Category-wise business expense chart
    const catCanvas = document.getElementById("chartCategory");
    if (catCanvas) {
      this._safeDestroy("category");
      const entries = Object.entries(data.bizExpByCategory).sort((a, b) => b[1] - a[1]);
      if (entries.length === 0) {
        catCanvas.parentElement.classList.add("d-none");
      } else {
        catCanvas.parentElement.classList.remove("d-none");
        const palette = [
          "#b45309", "#d97706", "#0284c7", "#15803d", "#7c3aed",
          "#dc2626", "#0d9488", "#4f46e5", "#ea580c", "#64748b"
        ];
        this.charts.category = new Chart(catCanvas, {
          type: "doughnut",
          data: {
            labels: entries.map(e => e[0]),
            datasets: [{
              data: entries.map(e => e[1]),
              backgroundColor: entries.map((_, i) => palette[i % palette.length]),
              borderWidth: 1
            }]
          },
          options: {
            responsive: true,
            plugins: {
              legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } }
            }
          }
        });
      }
    }
  }

  async render(monthOverride = null) {
    const monthInput = document.getElementById("reportMonth");
    if (!monthInput) return;
    const monthStr = monthOverride || monthInput.value || todayISO().slice(0, 7);
    monthInput.value = monthStr;

    const data = await this.getMonthData(monthStr);

    // Monthly P&L summary
    document.getElementById("repIncome").textContent = fmtINR(data.bizIncome);
    document.getElementById("repExpense").textContent = fmtINR(data.bizExpense);
    const profitEl = document.getElementById("repProfit");
    profitEl.textContent = fmtINR(data.netProfit);
    profitEl.className = `fw-bold fs-5 ${data.netProfit >= 0 ? "text-profit" : "text-loss"}`;

    document.getElementById("repCashSales").textContent = fmtINR(data.incomeByMethod.CASH);
    document.getElementById("repUpiSales").textContent = fmtINR(data.incomeByMethod.UPI);
    document.getElementById("repBankSales").textContent = fmtINR(data.incomeByMethod.BANK_TRANSFER);

    // Cash flow & non-operating items
    document.getElementById("repCashIn").textContent = fmtINR(data.cashFlow.cashIn);
    document.getElementById("repCashOut").textContent = fmtINR(data.cashFlow.cashOut);
    document.getElementById("repCapitalIn").textContent = fmtINR(data.financing.capitalIn);
    document.getElementById("repLoansNet").textContent = fmtINR(data.financing.loansIn - data.financing.loansRepaid);
    document.getElementById("repTransfers").textContent = fmtINR(data.financing.transfersTotal);

    // Category-wise business expense breakdown
    const catEntries = Object.entries(data.bizExpByCategory).sort((a, b) => b[1] - a[1]);
    const catListEl = document.getElementById("repCategoryList");
    if (catEntries.length === 0) {
      catListEl.innerHTML = '<div class="text-muted small text-center py-2">No approved business expenses for this month.</div>';
    } else {
      catListEl.innerHTML = catEntries.map(([name, amt]) => {
        const pct = data.bizExpense > 0 ? Math.round((amt / data.bizExpense) * 100) : 0;
        return `
          <div class="mb-2">
            <div class="d-flex justify-content-between small">
              <span>${name}</span>
              <strong>${fmtINR(amt)} <span class="text-muted fw-normal">(${pct}%)</span></strong>
            </div>
            <div class="progress" style="height: 6px;">
              <div class="progress-bar bg-warning" role="progressbar" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      }).join("");
    }

    // Partner reimbursement statement
    const { kamesh, sudhanshu } = data.partners;
    document.getElementById("repPartnerTable").innerHTML = `
      <tr>
        <td class="fw-bold">Kamesh</td>
        <td class="text-end">${fmtINR(kamesh.totalClaimed)}</td>
        <td class="text-end text-profit">${fmtINR(kamesh.totalSettled)}</td>
        <td class="text-end text-warning fw-bold">${fmtINR(kamesh.outstanding)}</td>
      </tr>
      <tr>
        <td class="fw-bold">Sudhanshu</td>
        <td class="text-end">${fmtINR(sudhanshu.totalClaimed)}</td>
        <td class="text-end text-profit">${fmtINR(sudhanshu.totalSettled)}</td>
        <td class="text-end text-warning fw-bold">${fmtINR(sudhanshu.outstanding)}</td>
      </tr>
    `;

    // Personal expense report (separate from business P&L)
    document.getElementById("repPersonalTotal").textContent = fmtINR(data.personalTotal);
    const perEl = document.getElementById("repPersonalList");
    if (data.personalItems.length === 0) {
      perEl.innerHTML = '<div class="text-muted small text-center py-2">No personal expenses recorded for this month.</div>';
    } else {
      perEl.innerHTML = data.personalItems.map(item => `
        <div class="d-flex justify-content-between align-items-center border-bottom py-1 small">
          <div>
            <strong>${item.categoryName}</strong>
            <div class="text-muted" style="font-size:0.72rem;">${item.txnDate} • ${item.accountName}${item.notes ? " • " + item.notes : ""}</div>
          </div>
          <strong class="text-loss">${fmtINR(item.amount)}</strong>
        </div>
      `).join("");
    }

    // Audit Log viewer (latest 40 entries)
    const auditEl = document.getElementById("repAuditList");
    const logs = data.auditLogs.slice(0, 40);
    if (logs.length === 0) {
      auditEl.innerHTML = '<div class="text-muted small text-center py-2">No audit activity yet.</div>';
    } else {
      auditEl.innerHTML = logs.map(log => {
        const dt = new Date(log.createdAt).toLocaleString("en-IN", {
          day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"
        });
        const actor = log.actorRole === "OWNER" ? "Kamesh" : (log.actorRole === "PARTNER" ? "Sudhanshu" : "Manager");
        const detail = log.newValues && log.newValues.amount !== undefined
          ? ` • ${fmtINR(log.newValues.amount)}`
          : "";
        return `
          <div class="border-bottom py-2 small">
            <div class="d-flex justify-content-between">
              <strong class="text-dark" style="font-size:0.78rem;">${log.action.replace(/_/g, " ")}</strong>
              <span class="text-muted" style="font-size:0.7rem;">${dt}</span>
            </div>
            <div class="text-muted" style="font-size:0.73rem;">
              By ${actor} • ${log.entityType}${detail}${log.notes ? " — " + log.notes : ""}
            </div>
          </div>
        `;
      }).join("");
    }

    this._renderCharts(data);
  }

  async exportTransactionsCsv() {
    const monthStr = document.getElementById("reportMonth")?.value || todayISO().slice(0, 7);
    const data = await this.getMonthData(monthStr);
    const headers = [
      "Date", "Type", "Category", "Amount (INR)", "Payment Method",
      "From Account", "To Account", "Paid By", "Approval Status", "Notes"
    ];
    const rows = data.monthTxns
      .sort((a, b) => a.txnDate.localeCompare(b.txnDate))
      .map(t => [
        t.txnDate,
        t.txnType,
        data.catMap[t.categoryId] || "",
        t.amount,
        t.paymentMethod,
        data.accMap[t.fromAccountId] || "",
        data.accMap[t.toAccountId] || "",
        t.paidByRole || "",
        t.approvalStatus,
        t.notes || ""
      ]);

    this._downloadCsv(`bundeli_bhaiya_transactions_${monthStr}.csv`, headers, rows);
    showAlert(`Exported ${rows.length} transaction(s) to CSV.`, "success");
  }

  async exportPartnerStatementCsv() {
    const claims = await window.BBDB.getAll("claims");
    const headers = [
      "Claim Date", "Partner", "Category", "Paid From",
      "Original Amount (INR)", "Settled (INR)", "Remaining (INR)", "Status", "Notes"
    ];
    const rows = claims
      .sort((a, b) => a.claimDate.localeCompare(b.claimDate))
      .map(c => [
        c.claimDate,
        c.partnerRole === "OWNER" ? "Kamesh" : "Sudhanshu",
        c.categoryName,
        c.fromAccountName,
        c.originalAmount,
        c.settledAmount,
        c.remainingAmount,
        c.status,
        c.notes || ""
      ]);

    this._downloadCsv(`bundeli_bhaiya_partner_claims_${todayISO()}.csv`, headers, rows);
    showAlert(`Exported ${rows.length} partner claim(s) to CSV.`, "success");
  }
}

window.BBReports = new BundeliReports();