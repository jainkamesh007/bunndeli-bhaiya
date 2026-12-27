/**
 * Bundeli Bhaiya Daily Cash Closing & Expense Approval Engine
 */

class BundeliClosing {
  /**
   * Calculate cash figures for a given YYYY-MM-DD date using approved,
   * non-reversed transactions tied to Business Cash (acc_biz_cash).
   * UPI and Bank transactions never enter physical cash totals.
   */
  async calculateDaySummary(closingDate, manualOpeningCash = null) {
    const [txns, existingClosing, allClosings] = await Promise.all([
      window.BBDB.getAll("transactions"),
      window.BBDB.getByIndex("dailyClosings", "closingDate", closingDate),
      window.BBDB.getAll("dailyClosings")
    ]);

    // Default opening cash to the previous closed day's actual counted cash
    let openingCash = 0;
    if (manualOpeningCash !== null && manualOpeningCash !== "") {
      openingCash = window.BBHelpers.roundMoney(manualOpeningCash);
    } else if (existingClosing) {
      openingCash = window.BBHelpers.roundMoney(existingClosing.openingCash);
    } else {
      const prior = allClosings
        .filter(c => c.closingDate < closingDate && c.status === "CLOSED")
        .sort((a, b) => b.closingDate.localeCompare(a.closingDate))[0];
      if (prior) {
        openingCash = window.BBHelpers.roundMoney(prior.actualCash);
      }
    }

    let cashSales = 0;
    let upiSales = 0;
    let otherCashReceived = 0;
    let cashExpenses = 0;
    let cashPaidToStaff = 0;
    let cashTransferredToPartners = 0;
    let otherCashPayments = 0;

    const categories = await window.BBDB.getAll("categories");
    const staffCatIds = new Set(
      categories
        .filter(c => ["Worker Salary", "Manager Salary", "Staff Food"].includes(c.name))
        .map(c => c.id)
    );

    for (const t of txns) {
      if (t.isReversed || t.approvalStatus !== "APPROVED") continue;
      if (t.txnDate !== closingDate) continue;

      const amt = Number(t.amount);
      const isCashIn = t.toAccountId === "acc_biz_cash";
      const isCashOut = t.fromAccountId === "acc_biz_cash";

      // Track UPI sales separately for visibility (excluded from expected cash)
      if (t.txnType === "BUSINESS_INCOME" && t.toAccountId === "acc_biz_upi") {
        upiSales += amt;
      }

      if (isCashIn) {
        if (t.txnType === "BUSINESS_INCOME") {
          cashSales += amt;
        } else {
          // Capital introduced in cash, loan received in cash, or transfer from bank/UPI to cash
          otherCashReceived += amt;
        }
      }

      if (isCashOut) {
        if (t.txnType === "BUSINESS_EXPENSE") {
          if (staffCatIds.has(t.categoryId)) {
            cashPaidToStaff += amt;
          } else {
            cashExpenses += amt;
          }
        } else if (t.txnType === "PARTNER_SETTLEMENT") {
          cashTransferredToPartners += amt;
        } else {
          // Loan repayment in cash or transfer from cash to bank/UPI
          otherCashPayments += amt;
        }
      }
    }

    const totalCashIn = cashSales + otherCashReceived;
    const totalCashOut = cashExpenses + cashPaidToStaff + cashTransferredToPartners + otherCashPayments;
    const expectedCash = window.BBHelpers.roundMoney(openingCash + totalCashIn - totalCashOut);

    return {
      closingDate,
      openingCash: window.BBHelpers.roundMoney(openingCash),
      cashSales: window.BBHelpers.roundMoney(cashSales),
      upiSales: window.BBHelpers.roundMoney(upiSales),
      otherCashReceived: window.BBHelpers.roundMoney(otherCashReceived),
      cashExpenses: window.BBHelpers.roundMoney(cashExpenses),
      cashPaidToStaff: window.BBHelpers.roundMoney(cashPaidToStaff),
      cashTransferredToPartners: window.BBHelpers.roundMoney(cashTransferredToPartners),
      otherCashPayments: window.BBHelpers.roundMoney(otherCashPayments),
      expectedCash,
      existingClosing
    };
  }

  /**
   * Save and close a business day. Requires a reason if physical cash != expected cash.
   */
  async closeDay({ closingDate, openingCash, actualCash, varianceReason = "", notes = "", actorRole }) {
    const existing = await window.BBDB.getByIndex("dailyClosings", "closingDate", closingDate);
    if (existing && existing.status === "CLOSED") {
      throw new Error(`Day ${closingDate} is already closed. Only the Owner can reopen it.`);
    }

    if (actualCash === "" || actualCash === null || isNaN(Number(actualCash))) {
      throw new Error("Enter the actual physical cash counted.");
    }

    const summary = await this.calculateDaySummary(closingDate, openingCash);
    const counted = window.BBHelpers.roundMoney(actualCash);
    const variance = window.BBHelpers.roundMoney(counted - summary.expectedCash);

    if (variance !== 0 && !varianceReason.trim()) {
      const label = variance < 0 ? `shortage of ₹${Math.abs(variance)}` : `excess of ₹${variance}`;
      throw new Error(`Cash does not match (${label}). Please enter a reason in Variance Explanation.`);
    }

    const now = new Date().toISOString();
    const record = {
      id: existing ? existing.id : window.BBHelpers.generateId("cls"),
      closingDate,
      openingCash: summary.openingCash,
      cashSales: summary.cashSales,
      upiSales: summary.upiSales,
      otherCashReceived: summary.otherCashReceived,
      cashExpenses: summary.cashExpenses,
      cashPaidToStaff: summary.cashPaidToStaff,
      cashTransferredToPartners: summary.cashTransferredToPartners,
      otherCashPayments: summary.otherCashPayments,
      expectedCash: summary.expectedCash,
      actualCash: counted,
      variance,
      varianceReason: varianceReason.trim(),
      notes: notes.trim(),
      status: "CLOSED",
      closedBy: actorRole,
      closedAt: now,
      reopenedBy: existing ? existing.reopenedBy : null,
      reopenedAt: existing ? existing.reopenedAt : null,
      updatedAt: now,
      syncStatus: "local"
    };

    await window.BBDB.put("dailyClosings", record);

    await window.BBDB.logAudit({
      actorRole,
      action: "DAILY_CLOSING_COMPLETED",
      entityType: "DailyClosing",
      entityId: record.id,
      newValues: {
        closingDate,
        expectedCash: record.expectedCash,
        actualCash: record.actualCash,
        variance: record.variance,
        varianceReason: record.varianceReason
      },
      notes: record.notes
    });

    return record;
  }

  /**
   * Reopen a closed day (Owner only) so corrections can be made with full audit trail.
   */
  async reopenDay(closingDate, actorRole, reason = "") {
    if (actorRole !== "OWNER") {
      throw new Error("Only Kamesh (Owner) can reopen a closed day.");
    }
    const existing = await window.BBDB.getByIndex("dailyClosings", "closingDate", closingDate);
    if (!existing) throw new Error("No closing record found for this date.");
    if (existing.status === "OPEN") return existing;

    const now = new Date().toISOString();
    const oldStatus = existing.status;
    existing.status = "OPEN";
    existing.reopenedBy = actorRole;
    existing.reopenedAt = now;
    existing.updatedAt = now;

    await window.BBDB.put("dailyClosings", existing);

    await window.BBDB.logAudit({
      actorRole,
      action: "DAILY_CLOSING_REOPENED",
      entityType: "DailyClosing",
      entityId: existing.id,
      oldValues: { status: oldStatus },
      newValues: { status: "OPEN" },
      notes: reason || "Reopened by Owner for correction"
    });

    return existing;
  }

  /**
   * Approve a pending transaction (Owner only).
   * Auto-creates a partner reimbursement claim if paid from a personal account.
   */
  async approveTransaction(txnId, actorRole) {
    if (actorRole !== "OWNER") {
      throw new Error("Only Kamesh (Owner) can approve pending expenses.");
    }
    const txn = await window.BBDB.getById("transactions", txnId);
    if (!txn) throw new Error("Transaction not found.");
    if (txn.approvalStatus !== "PENDING") {
      throw new Error("Only pending transactions can be approved.");
    }

    const now = new Date().toISOString();
    const oldStatus = txn.approvalStatus;
    txn.approvalStatus = "APPROVED";
    txn.approvedBy = actorRole;
    txn.approvedAt = now;
    txn.updatedAt = now;

    await window.BBDB.put("transactions", txn);

    // If this was a partner-funded business expense, create the claim now
    const claim = await window.BBAccounting.ensureClaimForTransaction(txn);

    await window.BBDB.logAudit({
      actorRole,
      action: "TRANSACTION_APPROVED",
      entityType: "Transaction",
      entityId: txn.id,
      oldValues: { approvalStatus: oldStatus },
      newValues: { approvalStatus: "APPROVED", claimId: claim ? claim.id : null }
    });

    return { txn, claim };
  }

  /**
   * Reject a pending transaction (Owner only). Preserves history.
   */
  async rejectTransaction(txnId, actorRole, reason) {
    if (actorRole !== "OWNER") {
      throw new Error("Only Kamesh (Owner) can reject pending expenses.");
    }
    if (!reason || !reason.trim()) {
      throw new Error("A rejection reason is required.");
    }
    const txn = await window.BBDB.getById("transactions", txnId);
    if (!txn) throw new Error("Transaction not found.");
    if (txn.approvalStatus !== "PENDING") {
      throw new Error("Only pending transactions can be rejected.");
    }

    const now = new Date().toISOString();
    const oldStatus = txn.approvalStatus;
    txn.approvalStatus = "REJECTED";
    txn.approvedBy = actorRole;
    txn.approvedAt = now;
    txn.rejectionReason = reason.trim();
    txn.updatedAt = now;

    await window.BBDB.put("transactions", txn);

    await window.BBDB.logAudit({
      actorRole,
      action: "TRANSACTION_REJECTED",
      entityType: "Transaction",
      entityId: txn.id,
      oldValues: { approvalStatus: oldStatus },
      newValues: { approvalStatus: "REJECTED", rejectionReason: txn.rejectionReason }
    });

    return txn;
  }
}

window.BBClosing = new BundeliClosing();