(function () {
  "use strict";

  var SEED = [
    { id: "ACC-1042", owner: "Mira Chen", page: 1, balance: 124000 },
    { id: "ACC-2087", owner: "Daniel Okafor", page: 1, balance: 86000 },
    { id: "ACC-3351", owner: "Priya Nair", page: 2, balance: 211000 },
    { id: "ACC-4093", owner: "Jonas Weber", page: 2, balance: 43000 }
  ];

  var DEFAULT_FROM = "ACC-1042";
  var DEFAULT_TO = "ACC-2087";
  var DEFAULT_AMOUNT = 25000;
  var START_SEQ = 411;

  var money = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  var els = {
    headerState: document.getElementById("header-state"),
    reset: document.getElementById("btn-reset"),
    txnId: document.getElementById("txn-id"),
    from: document.getElementById("from-account"),
    to: document.getElementById("to-account"),
    amount: document.getElementById("amount"),
    setup: document.getElementById("setup"),
    formError: document.getElementById("form-error"),
    planProgress: document.getElementById("plan-progress"),
    stmt1: document.getElementById("stmt-1"),
    stmt1Sql: document.getElementById("stmt-1-sql"),
    stmt1Detail: document.getElementById("stmt-1-detail"),
    stmt1State: document.getElementById("stmt-1-state"),
    stmt2: document.getElementById("stmt-2"),
    stmt2Sql: document.getElementById("stmt-2-sql"),
    stmt2Detail: document.getElementById("stmt-2-detail"),
    stmt2State: document.getElementById("stmt-2-state"),
    guardState: document.getElementById("guard-state"),
    notice: document.getElementById("notice"),
    undoCount: document.getElementById("undo-count"),
    undoList: document.getElementById("undo-list"),
    primary: document.getElementById("btn-primary"),
    rollback: document.getElementById("btn-rollback"),
    hint: document.getElementById("action-hint"),
    storageState: document.getElementById("storage-state"),
    frame1: document.getElementById("frame-1"),
    frame1State: document.getElementById("frame-1-state"),
    frame1Locks: document.getElementById("frame-1-locks"),
    frame2: document.getElementById("frame-2"),
    frame2State: document.getElementById("frame-2-state"),
    page1Body: document.getElementById("page-1-body"),
    page2Body: document.getElementById("page-2-body"),
    diskBody: document.getElementById("disk-body"),
    diskFlush: document.getElementById("disk-flush"),
    walList: document.getElementById("wal-list"),
    walCount: document.getElementById("wal-count"),
    acid: {
      atomicity: {
        state: document.getElementById("acid-atomicity-state"),
        note: document.getElementById("acid-atomicity-note")
      },
      consistency: {
        state: document.getElementById("acid-consistency-state"),
        note: document.getElementById("acid-consistency-note")
      },
      isolation: {
        state: document.getElementById("acid-isolation-state"),
        note: document.getElementById("acid-isolation-note")
      },
      durability: {
        state: document.getElementById("acid-durability-state"),
        note: document.getElementById("acid-durability-note")
      }
    }
  };

  var state = {
    baseline: [],
    work: [],
    phase: "idle",
    step: 0,
    from: DEFAULT_FROM,
    to: DEFAULT_TO,
    amountCents: DEFAULT_AMOUNT,
    txn: null,
    undo: [],
    wal: [],
    locks: [],
    error: "",
    formError: "",
    rejected: false,
    lsn: 0,
    seq: START_SEQ,
    lastFlushLsn: null
  };

  function cloneRows(rows) {
    return rows.map(function (row) {
      return { id: row.id, owner: row.owner, page: row.page, balance: row.balance };
    });
  }

  function seedRows() {
    return cloneRows(SEED);
  }

  function pad(n) {
    return String(n).padStart(3, "0");
  }

  function padTxn(n) {
    return String(n).padStart(4, "0");
  }

  function cash(cents) {
    return money.format(cents / 100);
  }

  function sqlCash(cents) {
    return (cents / 100).toFixed(2);
  }

  function rowFor(id, rows) {
    for (var i = 0; i < rows.length; i += 1) {
      if (rows[i].id === id) return rows[i];
    }
    return null;
  }

  function rowById(id) {
    return rowFor(id, state.baseline) || rowFor(id, state.work);
  }

  function findRow(id) {
    return rowFor(id, state.work);
  }

  function baseRow(id) {
    return rowFor(id, state.baseline);
  }

  function nextTxnId() {
    return "txn_" + padTxn(state.seq + 1);
  }

  function currentTxn() {
    if (state.txn) return state.txn;
    var fromRow = baseRow(state.from);
    var toRow = baseRow(state.to);
    return {
      id: nextTxnId(),
      from: state.from,
      to: state.to,
      amountCents: state.amountCents,
      fromBefore: fromRow ? fromRow.balance : 0,
      toBefore: toRow ? toRow.balance : 0
    };
  }

  function appliedIds() {
    var ids = [];
    if (!state.txn) return ids;
    if (state.step >= 1) ids.push(state.txn.from);
    if (state.step >= 2) ids.push(state.txn.to);
    return ids;
  }

  function touchedPages() {
    var ids = appliedIds();
    if (ids.length === 0 && state.txn) {
      ids = [state.txn.from, state.txn.to];
    }
    var pages = [];
    ids.forEach(function (id) {
      var row = baseRow(id);
      if (row && pages.indexOf(row.page) === -1) pages.push(row.page);
    });
    return pages.sort();
  }

  function pagesText() {
    var pages = touchedPages();
    if (pages.length === 0) return "no heap page";
    if (pages.length === 1) return "page 0x0" + pages[0];
    return "pages 0x0" + pages[0] + " and 0x0" + pages[1];
  }

  function addWal(type, detail, tone) {
    state.lsn += 1;
    state.wal.push({
      lsn: state.lsn,
      type: type,
      detail: detail,
      tone: tone || "buffered"
    });
    return state.wal[state.wal.length - 1];
  }

  function setState(el, text, tone, baseClass) {
    el.textContent = text;
    el.className = (baseClass || "state") + " state--" + tone;
  }

  function syncForm() {
    state.from = els.from.value || state.from;
    state.to = els.to.value || state.to;
    if (state.from === state.to) {
      var other = state.baseline.filter(function (row) {
        return row.id !== state.from;
      })[0];
      if (other) state.to = other.id;
    }
    var raw = els.amount.value.trim();
    var value = Number(raw);
    state.amountCents = raw !== "" && Number.isFinite(value) ? Math.round(value * 100) : 0;
  }

  function renderSelects() {
    var fromOptions = state.baseline.filter(function (row) {
      return row.id !== state.to;
    });
    var toOptions = state.baseline.filter(function (row) {
      return row.id !== state.from;
    });

    els.from.innerHTML = fromOptions.map(function (row) {
      return '<option value="' + row.id + '">' + row.owner + " (" + row.id + ")</option>";
    }).join("");
    els.to.innerHTML = toOptions.map(function (row) {
      return '<option value="' + row.id + '">' + row.owner + " (" + row.id + ")</option>";
    }).join("");
    els.from.value = state.from;
    els.to.value = state.to;
  }

  function renderForm() {
    renderSelects();
    var locked = state.phase === "active" || state.phase === "failed";
    els.from.disabled = locked;
    els.to.disabled = locked;
    els.amount.disabled = locked;
    els.formError.textContent = state.formError;
  }

  function stepState(index) {
    if (state.phase === "failed") {
      if (index < state.step) return "applied";
      return index === state.step ? "rejected" : "blocked";
    }
    if (state.phase === "committed") return "committed";
    if (state.phase === "rolled_back") {
      if (state.rejected) return index === 0 ? "blocked" : "waiting";
      return index < state.step ? "undone" : "waiting";
    }
    if (state.phase === "active") {
      return index < state.step ? "applied" : "waiting";
    }
    return "waiting";
  }

  function renderPlan() {
    var txn = currentTxn();
    var fromRow = rowById(txn.from);
    var toRow = rowById(txn.to);
    var amount = txn.amountCents;
    var fromBefore = txn.fromBefore;
    var toBefore = txn.toBefore;

    if (!state.txn) {
      fromBefore = fromRow ? fromRow.balance : 0;
      toBefore = toRow ? toRow.balance : 0;
    }

    els.stmt1Sql.textContent = "UPDATE accounts SET balance = balance - " + sqlCash(amount) + " WHERE id = '" + txn.from + "'";
    els.stmt2Sql.textContent = "UPDATE accounts SET balance = balance + " + sqlCash(amount) + " WHERE id = '" + txn.to + "'";
    els.stmt1Detail.textContent = (fromRow ? fromRow.owner : txn.from) + ": " + cash(fromBefore) + " to " + cash(fromBefore - amount);
    els.stmt2Detail.textContent = (toRow ? toRow.owner : txn.to) + ": " + cash(toBefore) + " to " + cash(toBefore + amount);

    var s1 = stepState(0);
    var s2 = stepState(1);
    els.stmt1.setAttribute("data-state", s1);
    els.stmt2.setAttribute("data-state", s2);
    els.stmt1State.textContent = s1;
    els.stmt2State.textContent = s2;

    if (state.phase === "failed") {
      setState(els.guardState, "blocked", "bad");
    } else if (state.phase === "rolled_back") {
      setState(els.guardState, "restored", "ok");
    } else if (state.step >= 1) {
      setState(els.guardState, "pass", "ok");
    } else {
      setState(els.guardState, "ready", "neutral");
    }

    if (state.phase === "idle") {
      els.planProgress.textContent = "0 of 2 run";
    } else if (state.phase === "failed") {
      els.planProgress.textContent = "stopped at statement 1";
    } else if (state.phase === "rolled_back") {
      els.planProgress.textContent = state.step === 0
        ? "rolled back, no writes"
        : "rolled back after " + state.step + " of 2";
    } else {
      els.planProgress.textContent = state.step + " of 2 run";
    }

    els.txnId.textContent = state.txn ? state.txn.id : nextTxnId();
  }

  function renderUndo() {
    els.undoCount.textContent = state.undo.length + (state.undo.length === 1 ? " record" : " records");

    if (state.undo.length === 0) {
      els.undoList.innerHTML = '<li class="undo__empty">Before images appear here as statements run.</li>';
      return;
    }

    var outcome = "held";
    if (state.phase === "committed") outcome = "released";
    if (state.phase === "rolled_back") outcome = "applied";

    els.undoList.innerHTML = state.undo.map(function (entry) {
      return '<li class="undo__item">' +
        '<span><span class="mono undo__ref">' + entry.id + "</span> restore " + cash(entry.before) + "</span>" +
        '<span class="undo__state" data-state="' + outcome + '">' + outcome + "</span>" +
        "</li>";
    }).join("");
  }

  function renderRows(tbody, rows, applied, locked) {
    tbody.innerHTML = rows.map(function (row) {
      var isLocked = locked.indexOf(row.id) !== -1;
      var isPending = applied.indexOf(row.id) !== -1 && baseRow(row.id) && row.balance !== baseRow(row.id).balance;
      return '<tr class="' + (isLocked ? "is-locked" : "") + '">' +
        '<td><span class="mono">' + row.id + "</span>" +
        (isLocked ? '<span class="visually-hidden">, locked</span>' : "") + "</td>" +
        "<td>" + row.owner + "</td>" +
        '<td class="num mono">' + cash(row.balance) +
        (isPending ? '<span class="visually-hidden">, uncommitted</span>' : "") + "</td>" +
        "</tr>";
    }).join("");
  }

  function renderStorage() {
    var applied = (state.phase === "active" || state.phase === "failed") ? appliedIds() : [];
    var locked = state.locks.slice();

    var page1 = state.work.filter(function (row) { return row.page === 1; });
    var page2 = state.work.filter(function (row) { return row.page === 2; });

    renderRows(els.page1Body, page1, applied, locked);
    renderRows(els.page2Body, page2, applied, locked);
    renderRows(els.diskBody, state.baseline, [], []);

    var page1Locks = locked.filter(function (id) {
      var row = baseRow(id);
      return row && row.page === 1;
    });
    var page2Locks = locked.filter(function (id) {
      var row = baseRow(id);
      return row && row.page === 2;
    });
    var appliedPage1 = applied.some(function (id) {
      var row = baseRow(id);
      return row && row.page === 1;
    });
    var appliedPage2 = applied.some(function (id) {
      var row = baseRow(id);
      return row && row.page === 2;
    });

    setState(els.frame1State, appliedPage1 ? "dirty" : "clean", appliedPage1 ? "warn" : "neutral", "frame__state");
    setState(els.frame2State, appliedPage2 ? "dirty" : "clean", appliedPage2 ? "warn" : "neutral", "frame__state");

    els.frame1Locks.hidden = page1Locks.length === 0;
    els.frame1Locks.textContent = page1Locks.length + " X-lock" + (page1Locks.length === 1 ? "" : "s");

    if (state.phase === "committed") {
      els.diskFlush.textContent = "accounts.dat, last flush LSN " + pad(state.lastFlushLsn);
    } else if (state.lastFlushLsn !== null) {
      els.diskFlush.textContent = "accounts.dat, last flush LSN " + pad(state.lastFlushLsn);
    } else {
      els.diskFlush.textContent = "accounts.dat, no flush yet";
    }

    if (state.phase === "idle") {
      setState(els.storageState, "consistent", "neutral", "session-state");
    } else if (state.phase === "active" && state.step === 0) {
      setState(els.storageState, "transaction open", "accent", "session-state");
    } else if (state.phase === "active") {
      setState(els.storageState, "uncommitted changes", "warn", "session-state");
    } else if (state.phase === "failed") {
      setState(els.storageState, "statement rejected", "bad", "session-state");
    } else if (state.phase === "committed") {
      setState(els.storageState, "committed", "ok", "session-state");
    } else {
      setState(els.storageState, "restored", "neutral", "session-state");
    }
  }

  function renderWal() {
    els.walCount.textContent = state.wal.length + (state.wal.length === 1 ? " record" : " records");

    if (state.wal.length === 0) {
      els.walList.innerHTML = '<li class="wal__empty">No records. Begin a transaction to write the first entry.</li>';
      return;
    }

    els.walList.innerHTML = state.wal.map(function (record) {
      return '<li class="wal__item">' +
        '<span class="wal__lsn mono">' + pad(record.lsn) + "</span>" +
        '<span class="wal__type">' + record.type + "</span>" +
        '<span class="wal__state" data-tone="' + record.tone + '">' + record.tone + "</span>" +
        '<span class="wal__detail">' + record.detail + "</span>" +
        "</li>";
    }).join("");
  }

  function renderAcid() {
    var a = els.acid.atomicity;
    var c = els.acid.consistency;
    var i = els.acid.isolation;
    var d = els.acid.durability;
    var writes = state.undo.length;
    var lockText = state.locks.length === 1 ? "1 X-lock" : state.locks.length + " X-locks";

    if (state.phase === "idle") {
      setState(a.state, "Idle", "neutral");
      a.note.textContent = "No writes in flight. The undo log is empty.";
      setState(c.state, "Ready", "neutral");
      c.note.textContent = "CHECK balance >= 0 is enforced before each write.";
      setState(i.state, "No locks", "neutral");
      i.note.textContent = "No row locks are held by this session.";
      setState(d.state, "At rest", "neutral");
      d.note.textContent = "Committed rows are on disk. The WAL tail is empty.";
      return;
    }

    if (state.phase === "active") {
      setState(a.state, "Watching", "accent");
      if (writes === 0) {
        a.note.textContent = "BEGIN is logged. No page writes yet.";
      } else if (writes === 2) {
        a.note.textContent = "2 writes held. Commit applies both; rollback undoes both.";
      } else {
        a.note.textContent = "1 write held. The undo log has one before image.";
      }

      setState(c.state, state.step >= 1 ? "Enforced" : "Armed", state.step >= 1 ? "ok" : "neutral");
      c.note.textContent = state.step >= 1
        ? "Every modified row still satisfies balance >= 0."
        : "The CHECK runs before the debit touches a page.";

      if (state.locks.length === 0) {
        setState(i.state, "No locks", "neutral");
        i.note.textContent = "Locks start with the first row write.";
      } else {
        setState(i.state, lockText, "accent");
        i.note.textContent = state.txn.from + (state.locks.length === 2 ? " and " + state.txn.to : "") + " held for this transaction.";
      }

      setState(d.state, "Pending", "warn");
      d.note.textContent = state.step === 0
        ? "WAL records are buffered. No heap page has been written."
        : "WAL and " + pagesText() + " are not durable yet.";
      return;
    }

    if (state.phase === "failed") {
      setState(a.state, "Needs rollback", "bad");
      a.note.textContent = "The rejected statement wrote nothing. Roll back to close the transaction.";
      setState(c.state, "Protected", "ok");
      c.note.textContent = "The debit was blocked. No inconsistent row reached the page.";
      if (state.locks.length === 0) {
        setState(i.state, "No locks", "neutral");
        i.note.textContent = "No row write means no row lock.";
      } else {
        setState(i.state, "Locks held", "warn");
        i.note.textContent = "The transaction keeps its locks until rollback.";
      }
      setState(d.state, "No writes", "neutral");
      d.note.textContent = "Nothing new reached disk.";
      return;
    }

    if (state.phase === "committed") {
      setState(a.state, "Held", "ok");
      a.note.textContent = "Both writes reached disk in one commit.";
      setState(c.state, "Verified", "ok");
      c.note.textContent = "Both rows satisfy the guard after the transfer.";
      setState(i.state, "Released", "ok");
      i.note.textContent = "Row locks released at commit.";
      setState(d.state, "Flushed", "ok");
      d.note.textContent = "WAL forced through LSN " + pad(state.lastFlushLsn) + ", " + pagesText() + " written.";
      return;
    }

    setState(a.state, "Held", "ok");
    a.note.textContent = state.step === 0
      ? "The transaction closed with no writes. The undo log was empty."
      : state.step === 1
        ? "The write was undone from its before image."
        : "Both writes were undone from their before images.";
    setState(c.state, "Verified", "ok");
    c.note.textContent = "Rows match the pre-transaction state.";
    setState(i.state, "Released", "ok");
    i.note.textContent = "Row locks released at rollback.";
    setState(d.state, "Recovered", "ok");
    d.note.textContent = "Abort record logged. Disk rows were never changed.";
  }

  function renderHeader() {
    if (state.phase === "idle") {
      setState(els.headerState, "No active transaction", "neutral", "session-state");
    } else if (state.phase === "active") {
      setState(els.headerState, "Transaction open", "accent", "session-state");
    } else if (state.phase === "failed") {
      setState(els.headerState, "Statement rejected", "bad", "session-state");
    } else if (state.phase === "committed") {
      setState(els.headerState, "Committed at LSN " + pad(state.lastFlushLsn), "ok", "session-state");
    } else {
      setState(els.headerState, "Rolled back", "warn", "session-state");
    }
  }

  function renderControls() {
    var primary = "Begin transaction";
    var hint = "Begin opens a transaction. Nothing is written to disk until commit.";
    var showRollback = state.phase === "active";

    if (state.phase === "active" && state.step === 0) {
      primary = "Run statement 1 of 2";
      hint = "The debit runs first. The CHECK guard can reject it before any page changes.";
    } else if (state.phase === "active" && state.step === 1) {
      primary = "Run statement 2 of 2";
      hint = "The debit is held in the buffer pool. The credit still has to run.";
    } else if (state.phase === "active" && state.step === 2) {
      primary = "Commit transaction";
      hint = "Both rows are held. Commit flushes the WAL and page; rollback restores the before images.";
    } else if (state.phase === "failed") {
      primary = "Roll back transaction";
      hint = "The debit was rejected. Roll back to release the transaction.";
    } else if (state.phase === "committed") {
      hint = "Committed. The disk table now matches the buffer pool.";
    } else if (state.phase === "rolled_back") {
      hint = "Rolled back. The disk rows were never changed.";
    }

    els.primary.textContent = primary;
    els.rollback.hidden = !showRollback;
    els.hint.textContent = hint;

    if (state.error) {
      els.notice.hidden = false;
      els.notice.textContent = state.error;
    } else {
      els.notice.hidden = true;
      els.notice.textContent = "";
    }
  }

  function render() {
    renderForm();
    renderPlan();
    renderUndo();
    renderStorage();
    renderWal();
    renderAcid();
    renderHeader();
    renderControls();
  }

  function prepareNext() {
    state.phase = "idle";
    state.txn = null;
    state.step = 0;
    state.undo = [];
    state.wal = [];
    state.locks = [];
    state.error = "";
    state.rejected = false;
  }

  function onFormChange() {
    var previous = state.phase;
    syncForm();
    state.formError = "";
    if (previous === "committed" || previous === "rolled_back") {
      prepareNext();
    }
    render();
  }

  function begin() {
    syncForm();
    state.formError = "";
    state.error = "";

    if (!state.from || !state.to || state.from === state.to) {
      state.formError = "Choose two different accounts.";
      els.to.focus();
      render();
      return;
    }
    if (!Number.isFinite(state.amountCents) || state.amountCents <= 0) {
      state.formError = "Enter an amount greater than 0.";
      els.amount.focus();
      render();
      return;
    }

    if (state.phase === "committed" || state.phase === "rolled_back") {
      prepareNext();
    }

    state.seq += 1;
    state.work = cloneRows(state.baseline);
    var fromRow = findRow(state.from);
    var toRow = findRow(state.to);
    state.txn = {
      id: "txn_" + padTxn(state.seq),
      from: state.from,
      to: state.to,
      amountCents: state.amountCents,
      fromBefore: fromRow.balance,
      toBefore: toRow.balance
    };
    state.step = 0;
    state.undo = [];
    state.wal = [];
    state.locks = [];
    state.phase = "active";
    state.formError = "";
    state.error = "";
    state.rejected = false;

    addWal("BEGIN", state.txn.id + " starts, autocommit off", "buffered");
    render();
  }

  function runNext() {
    if (state.phase !== "active" || !state.txn || state.step >= 2) return;

    if (state.step === 0) {
      var fromRow = findRow(state.txn.from);
      var after = fromRow.balance - state.txn.amountCents;
      if (after < 0) {
        state.phase = "failed";
        state.rejected = true;
        state.error = "Statement 1 rejected: " + state.txn.from + " would fall to " +
          cash(after) + ". The CHECK guard blocked the write.";
        render();
        return;
      }
      var before = fromRow.balance;
      fromRow.balance = after;
      state.undo.push({ id: fromRow.id, owner: fromRow.owner, before: before });
      if (state.locks.indexOf(fromRow.id) === -1) state.locks.push(fromRow.id);
      state.step = 1;
      addWal(
        "UPDATE",
        "accounts " + fromRow.id + " " + cash(before) + " \u2192 " + cash(after),
        "buffered"
      );
      render();
      return;
    }

    var toRow = findRow(state.txn.to);
    var toBefore = toRow.balance;
    var toAfter = toBefore + state.txn.amountCents;
    toRow.balance = toAfter;
    state.undo.push({ id: toRow.id, owner: toRow.owner, before: toBefore });
    if (state.locks.indexOf(toRow.id) === -1) state.locks.push(toRow.id);
    state.step = 2;
    addWal(
      "UPDATE",
      "accounts " + toRow.id + " " + cash(toBefore) + " \u2192 " + cash(toAfter),
      "buffered"
    );
    render();
  }

  function commit() {
    if (state.phase !== "active" || state.step !== 2) return;

    state.baseline = cloneRows(state.work);
    state.wal.forEach(function (record) {
      record.tone = "durable";
    });
    var commitRecord = addWal("COMMIT", "WAL forced to disk, " + pagesText() + " flushed", "durable");
    state.lastFlushLsn = commitRecord.lsn;
    state.undo.forEach(function (entry) {
      entry.outcome = "released";
    });
    state.locks = [];
    state.phase = "committed";
    render();
  }

  function rollback() {
    if (state.phase !== "active" && state.phase !== "failed") return;

    state.work = cloneRows(state.baseline);
    state.undo.forEach(function (entry) {
      entry.outcome = "applied";
    });
    state.wal.forEach(function (record) {
      record.tone = record.type === "UPDATE" ? "undone" : "durable";
    });
    addWal("ABORT", "undo log applied, buffer pool restored", "durable");
    state.locks = [];
    state.phase = "rolled_back";
    state.error = "";
    render();
  }

  function reset() {
    state.baseline = seedRows();
    state.work = seedRows();
    state.phase = "idle";
    state.step = 0;
    state.from = DEFAULT_FROM;
    state.to = DEFAULT_TO;
    state.amountCents = DEFAULT_AMOUNT;
    state.txn = null;
    state.undo = [];
    state.wal = [];
    state.locks = [];
    state.error = "";
    state.formError = "";
    state.rejected = false;
    state.lsn = 0;
    state.seq = START_SEQ;
    state.lastFlushLsn = null;
    els.amount.value = "250.00";
    render();
  }

  function onPrimary() {
    if (state.phase === "idle" || state.phase === "committed" || state.phase === "rolled_back") {
      begin();
      return;
    }
    if (state.phase === "active") {
      if (state.step >= 2) commit();
      else runNext();
      return;
    }
    if (state.phase === "failed") rollback();
  }

  els.from.addEventListener("change", onFormChange);
  els.to.addEventListener("change", onFormChange);
  els.amount.addEventListener("input", onFormChange);
  els.amount.addEventListener("change", onFormChange);
  els.setup.addEventListener("submit", function (event) {
    event.preventDefault();
  });
  els.primary.addEventListener("click", onPrimary);
  els.rollback.addEventListener("click", rollback);
  els.reset.addEventListener("click", reset);

  reset();
})();
