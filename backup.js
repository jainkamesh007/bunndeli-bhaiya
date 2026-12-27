/**
 * Bundeli Bhaiya Local Backup, Restore & Reminder Engine
 */

const BACKUP_FORMAT = "bundeli_bhaiya_backup";
const BACKUP_SCHEMA_VERSION = 1;
const STORE_NAMES = [
  "accounts",
  "categories",
  "transactions",
  "claims",
  "settlements",
  "dailyClosings",
  "auditLogs",
  "settings"
];

class BundeliBackup {
  async exportJsonBackup() {
    await window.BBDB.init();

    const data = {};
    for (const storeName of STORE_NAMES) {
      data[storeName] = await window.BBDB.getAll(storeName);
    }

    const now = new Date().toISOString();
    const payload = {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appName: "Bundeli Bhaiya Finance",
      exportedAt: now,
      recordCounts: Object.fromEntries(
        STORE_NAMES.map((name) => [name, data[name].length])
      ),
      data
    };

    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const dateTag = now.slice(0, 10);
    const timeTag = now.slice(11, 16).replace(":", "");
    const filename = `bundeli_bhaiya_backup_${dateTag}_${timeTag}.json`;

    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    await window.BBDB.setSetting(
      "lastBackupAt",
      now,
      "Timestamp of the last exported JSON backup"
    );

    await window.BBDB.logAudit({
      actorRole: AppState.role || "OWNER",
      action: "BACKUP_EXPORTED",
      entityType: "Backup",
      entityId: filename,
      newValues: payload.recordCounts,
      notes: "Full JSON backup downloaded locally"
    });

    await this.updateBackupBanner();
    return { filename, counts: payload.recordCounts };
  }

  validateBackupPayload(payload) {
    if (!payload || typeof payload !== "object") {
      throw new Error("Invalid backup file: not a JSON object.");
    }
    if (payload.format !== BACKUP_FORMAT) {
      throw new Error("Invalid backup file: this is not a Bundeli Bhaiya backup.");
    }
    if (
      typeof payload.schemaVersion !== "number" ||
      payload.schemaVersion > BACKUP_SCHEMA_VERSION
    ) {
      throw new Error(
        `Unsupported backup version (${payload.schemaVersion}). Please update the app before restoring.`
      );
    }
    if (!payload.data || typeof payload.data !== "object") {
      throw new Error("Invalid backup file: missing database records.");
    }
    for (const storeName of STORE_NAMES) {
      if (!Array.isArray(payload.data[storeName])) {
        throw new Error(`Invalid backup file: missing or corrupted "${storeName}" table.`);
      }
    }
    return true;
  }

  async _clearAndWriteStore(storeName, records) {
    const db = await window.BBDB.init();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      store.clear();

      for (const rec of records) {
        store.put(rec);
      }

      tx.oncomplete = () => resolve(records.length);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error(`Restore aborted on ${storeName}`));
    });
  }

  async importJsonBackup(file) {
    if (!file) throw new Error("Please select a .json backup file first.");

    const text = await file.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error("Could not read file: invalid JSON syntax.");
    }

    this.validateBackupPayload(payload);

    // Clear and restore every store cleanly
    for (const storeName of STORE_NAMES) {
      await this._clearAndWriteStore(storeName, payload.data[storeName]);
    }

    const now = new Date().toISOString();
    await window.BBDB.logAudit({
      actorRole: AppState.role || "OWNER",
      action: "BACKUP_RESTORED",
      entityType: "Backup",
      entityId: file.name,
      newValues: {
        exportedAt: payload.exportedAt,
        schemaVersion: payload.schemaVersion,
        transactions: payload.data.transactions.length,
        claims: payload.data.claims.length
      },
      notes: "Database restored from JSON backup"
    });

    await this.updateBackupBanner();
    return {
      exportedAt: payload.exportedAt,
      transactions: payload.data.transactions.length,
      claims: payload.data.claims.length,
      settlements: payload.data.settlements.length
    };
  }

  async updateBackupBanner() {
    const banner = document.getElementById("backupBanner");
    const bannerText = document.getElementById("backupBannerText");
    const lastBackupDetail = document.getElementById("lastBackupDetail");

    const lastBackupAt = await window.BBDB.getSetting("lastBackupAt", null);
    const txns = await window.BBDB.getAll("transactions");
    const count = txns.length;

    if (!lastBackupAt) {
      if (banner) {
        banner.className = "status-banner local";
      }
      if (bannerText) {
        bannerText.textContent =
          count > 0
            ? `Local Backup: ${count} record(s) not backed up yet`
            : "Local Backup: Not backed up yet";
      }
      if (lastBackupDetail) {
        lastBackupDetail.textContent = "Never backed up. Export a JSON file after closing each day.";
      }
      return;
    }

    const backupDate = new Date(lastBackupAt);
    const hoursAgo = Math.floor((Date.now() - backupDate.getTime()) / (1000 * 60 * 60));
    const formatted = backupDate.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit"
    });

    if (lastBackupDetail) {
      lastBackupDetail.textContent = `Last backup: ${formatted} (${hoursAgo}h ago)`;
    }

    if (banner && bannerText) {
      if (hoursAgo >= 48) {
        banner.className = "status-banner local";
        bannerText.textContent = `Backup due: last saved ${Math.floor(hoursAgo / 24)} day(s) ago`;
      } else {
        banner.className = "status-banner offline";
        bannerText.textContent = `Backed up: ${formatted}`;
      }
    }
  }

  /**
   * Utility for testing backup/restore on a test database (Owner only).
   */
  async clearAllDataForTest() {
    if (AppState.role !== "OWNER") {
      throw new Error("Only Kamesh (Owner) can clear local data.");
    }
    for (const storeName of STORE_NAMES) {
      await this._clearAndWriteStore(storeName, []);
    }
    await window.BBDB.seedDefaultsIfEmpty();
    await this.updateBackupBanner();
  }
}

window.BBBackup = new BundeliBackup();