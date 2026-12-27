/**
 * Bundeli Bhaiya Partnership Accounting Engine
 * Keeps business P&L, personal expenses, capital, loans, transfers,
 * and partner reimbursements strictly separated.
 */

class BundeliAccounting {
  /**
   * Auto-create a reimbursement claim when an APPROVED business expense
   * is paid from a partner's personal account (OWNER or PARTNER).
   */
  async ensureClaimForTransaction(txn) {
    if (!txn || txn.isReversed) return null;
    if (txn.txnType !== "BUSINESS_EXPENSE") return null;
    if (txn.approvalStatus !== "APPROVED") return null;
    if (!txn.fromAccountId) return null;

    const fromAccount = await window.BBDB.getById("accounts", txn.fromAccountId);
    if (!fromAccount || fromAccount.scope !== "PERSONAL") return null;
    if (!["OWNER", "PARTNER"].includes(fromAccount.ownerRole)) return null;

    // Prevent duplicate claims for the same transaction
    const existing = await window.BBDB.getByIndex("claims", "transactionId", txn.id);
    if (existing) return existing;

    const category = txn.categoryId
      ? await window.BBDB.getById("categories", txn.categoryId)
      : null;

    const now = new Date().toISOString();
    const claim = {
      id: window.BBHelpers.generateId("clm"),
      transactionId: txn.id,
      partnerRole: fromAccount.ownerRole,
      fromAccountName: fromAccount.name,
      categoryName: category ? category.name : "Business Expense",
      claimDate: txn.txnDate,
      originalAmount: window.BBHelpers.roundMoney(txn.amount),
      settledAmount: 0,
      remainingAmount: window.BBHelpers.roundMoney(txn.amount),
      status: "OPEN", // OPEN | PARTIAL | SETTLED
      notes: txn.notes || "",
      createdAt: now,
      updatedAt: now,
      syncStatus: "local"
    };

    await window.BBDB.put("claims", claim);

    await window.BBDB.logAudit({
      actorRole: txn.createdBy || fromAccount.ownerRole,
      action: "CLAIM_CREATED",
      entityType: "Claim",
      entityId: claim.id,
      newValues: {
        partnerRole: claim.partnerRole,
        transactionId: claim.transactionId,
        originalAmount: claim.originalAmount,
        categoryName: claim.categoryName
      },
      notes: `Auto-created from personal payment (${fromAccount.name})`
    });

    return claim;
  }

  /**
   * Compute full reimbursement and capital position for one partner.
   */
  async getPartnerSummary(partnerRole) {
    const [claims, settlements, txns] = await Promise.all([
      window.BBDB.getAll("claims"),
      window.BBDB.getAll("settlements"),
      window.BBDB.getAll("transactions")
    ]);

    const partnerClaims = claims
      .filter(c => c.partnerRole === partnerRole)
      .sort((a, b) => a.claimDate.localeCompare(b.claimDate) || a.createdAt.localeCompare(b.createdAt));

    let totalClaimed = 0;
    let totalSettled = 0;
    for (const c of partnerClaims) {
      totalClaimed += Number(c.originalAmount);
      totalSettled += Number(c.settledAmount);
    }

    const totalCapital = txns
      .filter(
        t =>
          !t.isReversed &&
          t.approvalStatus === "APPROVED" &&
          t.txnType === "CAPITAL_INTRODUCED" &&
          t.paidByRole === partnerRole
      )
      .reduce((sum, t) => sum + Number(t.amount), 0);

    const partnerSettlements = settlements
      .filter(s => s.partnerRole === partnerRole)
      .sort((a, b) => b.settlementDate.localeCompare(a.settlementDate) || b.createdAt.localeCompare(a.createdAt));

    return {
      partnerRole,
      totalClaimed: window.BBHelpers.roundMoney(totalClaimed),
      totalSettled: window.BBHelpers.roundMoney(totalSettled),
      outstanding: window.BBHelpers.roundMoney(totalClaimed - totalSettled),
      totalCapital: window.BBHelpers.roundMoney(totalCapital),
      openClaims: partnerClaims.filter(c => c.status !== "SETTLED"),
      allClaims: partnerClaims,
      settlements: partnerSettlements
    };
  }

  /**
   * Record a partner reimbursement allocated strictly to individual claims.
   * Never counts as a second business expense.
   */
  async settlePartnerClaims({
    actorRole,
    partnerRole,
    paidFromAccountId,
    paymentMethod,
    settlementDate,
    allocations,
    notes = ""
  }) {
    if (actorRole === "MANAGER") {
      throw new Error("Cart Manager is not allowed to record partner settlements.");
    }

    const paidFromAccount = await window.BBDB.getById("accounts", paidFromAccountId);
    if (!paidFromAccount || paidFromAccount.scope !== "BUSINESS") {
      throw new Error("Settlements must be paid from a business account (Cash, UPI, or Bank).");
    }

    const cleanAllocs = (allocations || [])
      .map(a => ({
        claimId: a.claimId,
        amount: window.BBHelpers.roundMoney(a.amount)
      }))
      .filter(a => a.amount > 0);

    if (cleanAllocs.length === 0) {
      throw new Error("Enter a settlement amount greater than ₹0 for at least one claim.");
    }

    // Validate every allocation before writing anything
    const verifiedItems = [];
    let totalSettlement = 0;

    for (const item of cleanAllocs) {
      const claim = await window.BBDB.getById("claims", item.claimId);
      if (!claim || claim.partnerRole !== partnerRole) {
        throw new Error(`Claim ${item.claimId} was not found for this partner.`);
      }
      const remaining = window.BBHelpers.roundMoney(claim.remainingAmount);
      if (item.amount > remaining) {
        throw new Error(
          `Over-settlement blocked for ${claim.categoryName}: remaining is ₹${remaining}, tried ₹${item.amount}.`
        );
      }
      verifiedItems.push({ claim, allocate: item.amount });
      totalSettlement += item.amount;
    }

    totalSettlement = window.BBHelpers.roundMoney(totalSettlement);

    // 1. Create the ledger payout transaction (NOT an expense)
    const txn = await window.BBDB.addTransaction({
      txnDate: settlementDate,
      txnType: "PARTNER_SETTLEMENT",
      amount: totalSettlement,
      fromAccountId: paidFromAccountId,
      toAccountId: null,
      paymentMethod,
      paidByRole: actorRole,
      notes: notes || `Reimbursement settlement to ${partnerRole === "OWNER" ? "Kamesh" : "Sudhanshu"}`,
      createdBy: actorRole
    });

    const now = new Date().toISOString();
    const allocationDetails = [];

    // 2. Apply allocations to each individual claim
    for (const { claim, allocate } of verifiedItems) {
      const prevRemaining = window.BBHelpers.roundMoney(claim.remainingAmount);
      const newSettled = window.BBHelpers.roundMoney(Number(claim.settledAmount) + allocate);
      const newRemaining = window.BBHelpers.roundMoney(Number(claim.originalAmount) - newSettled);

      claim.settledAmount = newSettled;
      claim.remainingAmount = newRemaining;
      claim.status = newRemaining === 0 ? "SETTLED" : "PARTIAL";
      claim.updatedAt = now;

      await window.BBDB.put("claims", claim);

      allocationDetails.push({
        claimId: claim.id,
        categoryName: claim.categoryName,
        claimDate: claim.claimDate,
        allocatedAmount: allocate,
        previousRemaining: prevRemaining,
        newRemaining
      });
    }

    // 3. Save settlement record with claim-level allocation breakdown
    const settlement = {
      id: window.BBHelpers.generateId("stl"),
      transactionId: txn.id,
      partnerRole,
      paidFromAccountId,
      paidFromAccountName: paidFromAccount.name,
      paymentMethod,
      totalAmount: totalSettlement,
      settlementDate,
      notes: notes.trim(),
      allocations: allocationDetails,
      createdBy: actorRole,
      createdAt: now,
      updatedAt: now,
      syncStatus: "local"
    };

    await window.BBDB.put("settlements", settlement);

    await window.BBDB.logAudit({
      actorRole,
      action: "PARTNER_SETTLEMENT_RECORDED",
      entityType: "Settlement",
      entityId: settlement.id,
      newValues: {
        partnerRole,
        totalAmount: totalSettlement,
        paidFromAccount: paidFromAccount.name,
        allocations: allocationDetails
      },
      notes: settlement.notes
    });

    return settlement;
  }

  /**
   * Calculate clean business operating Profit & Loss.
   * Excludes personal expenses, partner settlements, capital, loans, and transfers.
   */
  async getBusinessPL(predicateFn = null) {
    const txns = await window.BBDB.getAll("transactions");
    let income = 0;
    let expenses = 0;

    for (const t of txns) {
      if (t.isReversed || t.approvalStatus !== "APPROVED") continue;
      if (predicateFn && !predicateFn(t)) continue;
      if (t.txnType === "BUSINESS_INCOME") income += Number(t.amount);
      if (t.txnType === "BUSINESS_EXPENSE") expenses += Number(t.amount);
    }

    return {
      income: window.BBHelpers.roundMoney(income),
      expenses: window.BBHelpers.roundMoney(expenses),
      profit: window.BBHelpers.roundMoney(income - expenses)
    };
  }
}

window.BBAccounting = new BundeliAccounting();