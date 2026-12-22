import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { AuthGate, Evaluation, Settings, UsageLogs, call } from "./admin.jsx";

const MAX_QUESTION_LEN = 500;

const SAMPLE_QUESTIONS = [
  "What is Section 43A of the IT Act?",
  "What are the objectives of DPDP Act?",
  "What are the penalties under DPDP Act?"
];

const NAV_ITEMS = [
  { id: "research", label: "Research" },
  { id: "documents", label: "Document Library" },
  { id: "sections", label: "Section Browser" },
  { id: "pins", label: "Pinned Sections" },
  { id: "history", label: "Research History" },
  { id: "notes", label: "Notes" },
  { id: "evaluation", label: "Evaluation" },
  { id: "usage", label: "Usage Logs", admin: true },
  { id: "settings", label: "Model Settings" }
];

const api = async (path, method = "GET", body) => {
  const res = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body)
  });
  if (res.status === 401) window.location.reload(); // session expired
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
};

const clean = (name = "") => name.replace(/\.(pdf|html?)$/i, "").replace(/_/g, " ");

const readJSON = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const writeJSON = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
};

const formatMs = (ms) => {
  if (ms == null || Number.isNaN(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
};

function getOutcome(result) {
  if (result?.supported) {
    return {
      kind: "supported",
      label: "Verified Response",
      dotClass: "dot-ok",
      detail: ""
    };
  }
  const msg = String(result?.answer || "").toLowerCase();
  if (msg.includes("citation check")) {
    return {
      kind: "withheld",
      label: "Withheld · Citation Check Failed",
      dotClass: "dot-warn",
      detail:
        "A draft answer was generated but withheld because an exact quote or section reference could not be verified verbatim against the loaded text. Closest matching provisions are shown below."
    };
  }
  if (msg.includes("groq_api_key") || msg.includes("answer service failed")) {
    return {
      kind: "error",
      label: "Service Unavailable",
      dotClass: "dot-err",
      detail: ""
    };
  }
  return {
    kind: "refused",
    label: "Not Supported by Documents",
    dotClass: "dot-warn",
    detail:
      "The loaded documents do not contain enough grounded authority to answer this question."
  };
}

function SendIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M21 3L10 14M21 3L14 21L10 14M21 3L3 10L10 14"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SourceRow({ c, pinned, onPin, expanded, onToggle }) {
  return (
    <div className={"source-item" + (expanded ? " is-open" : "")}>
      <div className="source-row">
        <div className="source-info">
          <span className="source-doc">{clean(c.document)}</span>
          <span className="source-sep">—</span>
          <span className="source-num">Section {c.number}</span>
          {c.heading && <span className="source-heading">· {c.heading}</span>}
          {c.page != null && <span className="source-page">p. {c.page}</span>}
        </div>
        <div className="source-actions">
          <button
            type="button"
            className={"source-pin" + (pinned ? " is-pinned" : "")}
            onClick={() => onPin(c.id)}
          >
            {pinned ? "Pinned" : "Pin"}
          </button>
          <button type="button" className="source-toggle" onClick={onToggle}>
            {expanded ? "Hide Source" : "View Source →"}
          </button>
        </div>
      </div>
      {expanded && (
        <div className="source-body">
          {c.quote && (
            <div className="source-quote-block">
              <span className="micro-label">Verified excerpt</span>
              <blockquote>{c.quote}</blockquote>
            </div>
          )}
          <div className="source-full-block">
            <span className="micro-label">Full statutory text</span>
            <pre>{c.text}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

function ResponseCard({
  entry,
  latencyMs,
  isViewingHistory,
  pinned,
  onPin,
  onCopy,
  copiedId,
  onJumpToNote,
  onBackToLatest
}) {
  const r = entry.result;
  const outcome = getOutcome(r);
  const list = r.supported ? r.citations || [] : r.closest || [];
  const [showSources, setShowSources] = useState(true);
  const [openSourceId, setOpenSourceId] = useState(null);
  const firstCitation = list[0];

  return (
    <article className={`response-card is-${outcome.kind}`}>
      <header className="response-head">
        <div className="response-title-group">
          <span className={`response-dot ${outcome.dotClass}`} aria-hidden="true" />
          <h3 className="response-label">{outcome.label}</h3>
          {latencyMs != null && (
            <span className="latency-chip">{formatMs(latencyMs)}</span>
          )}
          {isViewingHistory && (
            <button type="button" className="history-back-btn" onClick={onBackToLatest}>
              Back to latest
            </button>
          )}
        </div>
        {list.length > 0 && (
          <button
            type="button"
            className="sources-count-btn"
            onClick={() => setShowSources((v) => !v)}
          >
            {r.supported ? `Verified Sources: ${list.length}` : `Closest Provisions: ${list.length}`}{" "}
            {showSources ? "−" : "+"}
          </button>
        )}
      </header>

      <p className="response-question">{entry.question}</p>
      <div className="response-answer">{r.answer}</div>
      {outcome.detail && <p className="response-explain">{outcome.detail}</p>}
      {r.note && <p className="response-note">{r.note}</p>}

      {showSources && list.length > 0 && (
        <div className="sources-section">
          {!r.supported && (
            <span className="micro-label">Closest provisions (not relied on)</span>
          )}
          <div className="sources-list">
            {list.map((c) => (
              <SourceRow
                key={c.id}
                c={c}
                pinned={pinned.has(c.id)}
                onPin={onPin}
                expanded={openSourceId === c.id}
                onToggle={() => setOpenSourceId((prev) => (prev === c.id ? null : c.id))}
              />
            ))}
          </div>
        </div>
      )}

      <footer className="response-footer">
        <button type="button" className="action-btn" onClick={() => onCopy(entry)}>
          {copiedId === entry.id ? "Copied" : "Copy Answer"}
        </button>
        <button type="button" className="action-btn" onClick={() => onJumpToNote(entry)}>
          Save Note
        </button>
        {firstCitation && (
          <button
            type="button"
            className={"action-btn" + (pinned.has(firstCitation.id) ? " is-active" : "")}
            onClick={() => onPin(firstCitation.id)}
          >
            {pinned.has(firstCitation.id) ? "Section Pinned" : "Pin Section"}
          </button>
        )}
      </footer>
    </article>
  );
}

function App({ user }) {
  const [theme, setTheme] = useState(() => readJSON("lra_theme_v1", "dark"));
  const [view, setView] = useState("research");
  const [health, setHealth] = useState(null);
  const [docs, setDocs] = useState([]);
  const [scope, setScope] = useState("");
  const [threads, setThreads] = useState([]);
  const [tid, setTid] = useState(null);
  const [thread, setThread] = useState({ title: "", answers: [], pins: [] });
  const [activeAnswerId, setActiveAnswerId] = useState(null); // null = latest in thread
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  // Usage & response-time tracking (persisted in localStorage)
  const [metrics, setMetrics] = useState(() =>
    readJSON("lra_metrics_v1", { totalQueries: 0, lastMs: null, timings: [], byAnswerId: {} })
  );

  // Thread inline edit states
  const [renameId, setRenameId] = useState(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteId, setDeleteId] = useState(null);
  const renameInputRef = useRef(null);

  // Section browser states
  const [browseDocId, setBrowseDocId] = useState("");
  const [sectionQuery, setSectionQuery] = useState("");
  const [sectionList, setSectionList] = useState([]);
  const [sectionLoading, setSectionLoading] = useState(false);
  const [selectedSection, setSelectedSection] = useState(null);

  // Quick notes (persisted locally per thread)
  const [notes, setNotes] = useState([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSavedFlash, setNoteSavedFlash] = useState(false);

  const textareaRef = useRef(null);

  const pinned = new Set(thread.pins.map((p) => p.section_id));
  const ready = Boolean(health?.ready);
  const scopeName = scope
    ? clean(docs.find((d) => String(d.id) === scope)?.name || "")
    : "All documents";
  const trimmedLen = question.trim().length;
  const overLimit = trimmedLen > MAX_QUESTION_LEN;
  const canAsk = !busy && ready && trimmedLen >= 3 && !overLimit && Boolean(tid);

  const allAnswersReversed = [...thread.answers].reverse();
  const latestAnswer = allAnswersReversed[0] || null;
  const displayedAnswer =
    (activeAnswerId != null
      ? thread.answers.find((a) => a.id === activeAnswerId)
      : latestAnswer) || latestAnswer;
  const isViewingHistory =
    Boolean(displayedAnswer && latestAnswer && displayedAnswer.id !== latestAnswer.id);
  const earlierCount = Math.max(0, thread.answers.length - 1);

  const verifiedCount = thread.answers.filter((a) => a.result?.supported).length;
  const refusedCount = thread.answers.length - verifiedCount;
  const avgMs =
    metrics.timings.length > 0
      ? metrics.timings.reduce((acc, v) => acc + v, 0) / metrics.timings.length
      : null;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    writeJSON("lra_theme_v1", theme);
  }, [theme]);

  const fail = (text = "Could not reach the server. Make sure the backend is running.") =>
    setNotice({ tone: "error", text });

  async function loadThreads(select) {
    const list = await api("/threads");
    setThreads(list);
    setTid(select ?? list[0]?.id ?? null);
  }

  useEffect(() => {
    (async () => {
      try {
        if (!(await api("/threads")).length) {
          await api("/threads", "POST", { title: "New research" });
        }
        await loadThreads();
        const docList = await api("/documents");
        setDocs(docList);
        if (docList.length > 0) setBrowseDocId(String(docList[0].id));
      } catch {
        fail();
      }
    })();
  }, []);

  useEffect(() => {
    if (ready) return;
    const check = () => api("/health").then(setHealth).catch(() => {});
    check();
    const timer = setInterval(check, 2000);
    return () => clearInterval(timer);
  }, [ready]);

  const refresh = async () => {
    const data = await api(`/threads/${tid}`);
    setThread(data);
    return data;
  };

  useEffect(() => {
    if (tid) {
      refresh().catch(() => fail());
      setNotes(readJSON(`lra_notes_${tid}`, []));
      setActiveAnswerId(null);
    }
  }, [tid]);

  useEffect(() => {
    if (renameId != null) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renameId]);

  useEffect(() => {
    if (view !== "sections" || !browseDocId) return;
    let cancelled = false;
    setSectionLoading(true);
    const timer = setTimeout(async () => {
      try {
        const list = await api(
          `/documents/${browseDocId}/sections?q=${encodeURIComponent(sectionQuery)}`
        );
        if (!cancelled) {
          setSectionList(list);
          setSelectedSection((prev) =>
            prev && list.some((s) => s.id === prev.id) ? prev : null
          );
        }
      } catch {
        if (!cancelled) fail();
      } finally {
        if (!cancelled) setSectionLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [view, browseDocId, sectionQuery]);

  async function openSection(id) {
    try {
      setSelectedSection(await api(`/sections/${id}`));
    } catch {
      fail();
    }
  }

  async function ask() {
    if (!canAsk) return;
    setBusy(true);
    setNotice(null);
    setView("research");
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 120000);
    const startedAt = performance.now();
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          question: question.trim(),
          thread_id: tid,
          doc_id: scope ? Number(scope) : null
        })
      });
      if (res.status === 401) window.location.reload();
      if (!res.ok) throw new Error();
      const elapsedMs = Math.round(performance.now() - startedAt);
      const updated = await refresh();
      const newest = updated.answers[updated.answers.length - 1];
      setActiveAnswerId(null); // always focus the present Q&A below the bar
      setMetrics((prev) => {
        const next = {
          totalQueries: prev.totalQueries + 1,
          lastMs: elapsedMs,
          timings: [...prev.timings.slice(-49), elapsedMs],
          byAnswerId: newest
            ? { ...prev.byAnswerId, [newest.id]: elapsedMs }
            : prev.byAnswerId
        };
        writeJSON("lra_metrics_v1", next);
        return next;
      });
      await loadThreads(tid);
    } catch {
      fail("The question could not be answered. Use 3–500 characters and check the backend.");
    }
    clearTimeout(timer);
    setBusy(false);
  }

  const run = (fn) => async (...args) => {
    try {
      await fn(...args);
    } catch {
      fail();
    }
  };

  const newResearch = run(async () => {
    const created = await api("/threads", "POST", { title: "New research" });
    await loadThreads(created.id);
    setQuestion("");
    setActiveAnswerId(null);
    setView("research");
    setTimeout(() => textareaRef.current?.focus(), 0);
  });

  const submitRename = run(async (e) => {
    e.preventDefault();
    const title = renameDraft.trim();
    if (!title || renameId == null) return;
    await api(`/threads/${renameId}`, "PATCH", { title });
    await loadThreads(tid);
    if (renameId === tid) setThread((prev) => ({ ...prev, title }));
    setRenameId(null);
    setRenameDraft("");
  });

  const confirmDelete = run(async (id) => {
    await api(`/threads/${id}`, "DELETE");
    setDeleteId(null);
    const remaining = await api("/threads");
    if (!remaining.length) {
      await api("/threads", "POST", { title: "New research" });
    }
    await loadThreads(id === tid ? undefined : tid);
  });

  const togglePin = (id) =>
    run(async () => {
      if (!tid) return;
      await api(`/threads/${tid}/pins/${id}`, pinned.has(id) ? "DELETE" : "PUT");
      await refresh();
    })();

  async function onUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    setUploading(true);
    setNotice({ tone: "info", text: `Indexing ${file.name}…` });
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetch("/api/documents/upload", { method: "POST", body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || "Upload failed.");
      setHealth(null);
      const updatedDocs = await api("/documents");
      setDocs(updatedDocs);
      setScope(String(body.id));
      setBrowseDocId(String(body.id));
      setNotice({
        tone: "success",
        text: `Added ${clean(body.name)} (${body.sections} sections). Scope set to this document.`
      });
    } catch (err) {
      fail(err.message);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  function handleCopy(entry) {
    const r = entry.result;
    const cites = (r.supported ? r.citations : r.closest) || [];
    const citeText = cites.length
      ? "\n\nSources:\n" +
        cites.map((c) => `- ${clean(c.document)}, Section ${c.number} (${c.heading})`).join("\n")
      : "";
    const text = `Q: ${entry.question}\n\n${r.answer}${citeText}`;
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedId(entry.id);
        setTimeout(() => setCopiedId((prev) => (prev === entry.id ? null : prev)), 1800);
      })
      .catch(() => {});
  }

  function handleSaveQuickNote(textOverride) {
    const text = (textOverride ?? noteDraft).trim();
    if (!text || !tid) return;
    const next = [
      {
        id: Date.now(),
        text,
        createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      },
      ...notes
    ];
    setNotes(next);
    writeJSON(`lra_notes_${tid}`, next);
    if (textOverride == null) setNoteDraft("");
    setNoteSavedFlash(true);
    setTimeout(() => setNoteSavedFlash(false), 1600);
  }

  function handleDeleteNote(id) {
    const next = notes.filter((n) => n.id !== id);
    setNotes(next);
    writeJSON(`lra_notes_${tid}`, next);
  }

  function handleJumpToNote(entry) {
    handleSaveQuickNote(`${entry.question}\n${entry.result.answer}`);
  }

  function openSavedAnswer(entry) {
    setQuestion(entry.question);
    setActiveAnswerId(entry.id);
    setView("research");
  }

  function applySample(text) {
    setQuestion(text);
    setView("research");
    setTimeout(() => textareaRef.current?.focus(), 0);
  }

  let statusLabel = "Connecting";
  let statusClass = "is-pending";
  if (health?.error) {
    statusLabel = "Offline";
    statusClass = "is-error";
  } else if (ready) {
    statusLabel = "Online";
    statusClass = "is-online";
  } else if (health) {
    statusLabel = "Indexing";
    statusClass = "is-pending";
  }

  const recentEntries = allAnswersReversed.slice(0, 5);

  return (
    <div className="app-shell">
      {/* Left Sidebar */}
      <aside className="sidebar-left">
        <div className="brand-block">
          <div className="brand-mark" aria-hidden="true">LR</div>
          <h1 className="brand-name">Legal Research<br />Assistant</h1>
          <p className="brand-tagline">Search · Understand · Reference</p>
        </div>

        <button type="button" className="btn-new-research" onClick={newResearch}>
          New Research
        </button>

        <nav className="side-nav" aria-label="Workspace navigation">
          {NAV_ITEMS.filter((item) => !item.admin || user.role === "admin").map((item) => (
            <button
              key={item.id}
              type="button"
              className={"side-nav-item" + (view === item.id ? " is-active" : "")}
              onClick={() => setView(item.id)}
            >
              <span>{item.label}</span>
              {item.id === "pins" && thread.pins.length > 0 && (
                <span className="nav-badge">{thread.pins.length}</span>
              )}
              {item.id === "history" && thread.answers.length > 0 && (
                <span className="nav-badge">{thread.answers.length}</span>
              )}
              {item.id === "notes" && notes.length > 0 && (
                <span className="nav-badge">{notes.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button
            type="button"
            className="utility-toggle"
            onClick={() => call("/auth/logout", "POST").finally(() => window.location.reload())}
          >
            Sign out ({user.username})
          </button>
          <div className="sidebar-utility-row">
            <a
              className="utility-link"
              href={tid ? `/api/threads/${tid}/note` : "#"}
              target="_blank"
              rel="noreferrer"
            >
              Print Note
            </a>
            <button
              type="button"
              className="utility-toggle"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
          </div>

          <div className="partner-card">
            <strong>Cited Legal Engine</strong>
            <p>
              Hybrid BM25 + semantic retrieval with strict citation verification and automatic
              refusal for unsupported queries.
            </p>
          </div>
        </div>
      </aside>

      {/* Center Workspace */}
      <main className="main-canvas">
        <div className="canvas-topbar">
          <div className="canvas-thread-meta">
            <span className="thread-crumb">{thread.title || "Research"}</span>
            {scope && (
              <button type="button" className="scope-chip" onClick={() => setScope("")}>
                Scope: {scopeName} ×
              </button>
            )}
          </div>
          <div className={"status-pill " + statusClass} role="status" aria-live="polite">
            <span className="status-dot" aria-hidden="true" />
            <span>{statusLabel}</span>
          </div>
        </div>

        {health && !ready && (
          <div className={"notice-bar " + (health.error ? "is-error" : "is-info")}>
            <span>
              {health.error ||
                "Preparing the hybrid search index. This takes a few minutes on start-up and a few seconds after adding a document."}
            </span>
          </div>
        )}

        {notice && (
          <div className={"notice-bar is-" + notice.tone} role="alert">
            <span>{notice.text}</span>
            <button type="button" className="notice-dismiss" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        {view === "research" && (
          <div className="view-stack">
            <header className="hero">
              <h2 className="hero-title">
                Legal Research <span className="hero-accent">Assistant</span>
              </h2>
              <p className="hero-subtitle">
                Ask anything about Indian IT &amp; Data Protection Law — with accurate references.
              </p>
              <div className="feature-pills">
                <div className="feature-pill">
                  <strong>Exact Citations</strong>
                  <span>Verified quotes &amp; page refs</span>
                </div>
                <div className="feature-pill">
                  <strong>Hybrid Search</strong>
                  <span>
                    BM25 + semantic · {docs.length} docs
                    {health?.sections ? ` / ${health.sections} sec` : ""}
                  </span>
                </div>
                <div className="feature-pill">
                  <strong>Strict Refusal</strong>
                  <span>Withholds unverified answers</span>
                </div>
              </div>
            </header>

            <section className="search-shell" aria-label="Ask a legal question">
              <div className="search-bar">
                <textarea
                  ref={textareaRef}
                  rows="2"
                  className="search-input"
                  aria-label="Legal question"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      ask();
                    }
                  }}
                  placeholder={`Ask your legal question… (${scopeName})`}
                />
                <button
                  type="button"
                  className="send-btn"
                  aria-label="Submit question"
                  onClick={ask}
                  disabled={!canAsk}
                  title="Submit question"
                >
                  {busy ? "…" : <SendIcon />}
                </button>
              </div>
              <div className="search-meta">
                <span className="search-hint">
                  Enter to submit · Shift + Enter for new line
                </span>
                <div className="search-meta-right">
                  <span className={"char-counter" + (overLimit ? " is-over" : "")}>
                    {trimmedLen} / {MAX_QUESTION_LEN}
                  </span>
                  {question && (
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => {
                        setQuestion("");
                        textareaRef.current?.focus();
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </section>

            <div className="sample-row">
              {SAMPLE_QUESTIONS.map((q) => (
                <button key={q} type="button" className="sample-pill" onClick={() => applySample(q)}>
                  → {q}
                </button>
              ))}
            </div>

            {busy && (
              <div className="loading-card" role="status">
                <span className="loading-dot" aria-hidden="true" />
                <span>Searching documents and verifying citations…</span>
              </div>
            )}

            {!busy && !displayedAnswer && (
              <div className="empty-card">
                <h3>Ready for your research question</h3>
                <p>
                  Only the current question and answer are displayed here. Every previous query is
                  automatically saved in Research History.
                </p>
              </div>
            )}

            {!busy && displayedAnswer && (
              <>
                <ResponseCard
                  key={displayedAnswer.id}
                  entry={displayedAnswer}
                  latencyMs={metrics.byAnswerId[displayedAnswer.id]}
                  isViewingHistory={isViewingHistory}
                  pinned={pinned}
                  onPin={togglePin}
                  onCopy={handleCopy}
                  copiedId={copiedId}
                  onJumpToNote={handleJumpToNote}
                  onBackToLatest={() => setActiveAnswerId(null)}
                />

                <div className="telemetry-bar">
                  <div className="telemetry-items">
                    <span>
                      Queries: <strong>{thread.answers.length}</strong>
                    </span>
                    <span>
                      Verified: <strong>{verifiedCount}</strong>
                    </span>
                    <span>
                      Refused / Withheld: <strong>{refusedCount}</strong>
                    </span>
                    <span>
                      Last: <strong>{formatMs(metrics.lastMs)}</strong>
                    </span>
                    <span>
                      Avg: <strong>{formatMs(avgMs)}</strong>
                    </span>
                  </div>
                  {earlierCount > 0 && (
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => setView("history")}
                    >
                      {earlierCount} earlier {earlierCount === 1 ? "response" : "responses"} in
                      History →
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {view === "documents" && (
          <div className="view-stack">
            <header className="view-header">
              <div>
                <h2 className="view-title">Document Library</h2>
                <p className="view-subtitle">
                  Upload PDF or HTML legal documents and control which corpus powers hybrid search.
                </p>
              </div>
              <label className={"btn-violet" + (uploading ? " is-disabled" : "")}>
                {uploading ? "Uploading…" : "Add Document"}
                <input
                  type="file"
                  accept=".pdf,.html,.htm"
                  onChange={onUpload}
                  disabled={uploading}
                />
              </label>
            </header>

            <div className="doc-grid">
              <div
                className={"doc-card" + (scope === "" ? " is-selected" : "")}
                onClick={() => setScope("")}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setScope("")}
              >
                <div className="doc-card-head">
                  <span className="doc-tag">All</span>
                  {scope === "" && <span className="selected-label">Active scope</span>}
                </div>
                <h3>All Documents</h3>
                <p>Search across every loaded statute and rule.</p>
              </div>

              {docs.map((d) => {
                const active = String(d.id) === scope;
                return (
                  <div key={d.id} className={"doc-card" + (active ? " is-selected" : "")}>
                    <div className="doc-card-head">
                      <span className="doc-tag">DOC</span>
                      {active && <span className="selected-label">Active scope</span>}
                    </div>
                    <h3>{clean(d.name)}</h3>
                    <p>{d.sections} indexed sections</p>
                    <div className="doc-card-actions">
                      <button
                        type="button"
                        className="action-btn"
                        onClick={() => setScope(String(d.id))}
                      >
                        {active ? "Selected" : "Use as scope"}
                      </button>
                      <button
                        type="button"
                        className="action-btn"
                        onClick={() => {
                          setBrowseDocId(String(d.id));
                          setView("sections");
                        }}
                      >
                        Browse →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {view === "sections" && (
          <div className="view-stack">
            <header className="view-header">
              <div>
                <h2 className="view-title">Section Browser</h2>
                <p className="view-subtitle">
                  Filter and read full statutory provisions directly from the indexed corpus.
                </p>
              </div>
            </header>

            <div className="browser-controls">
              <select
                className="select-field"
                value={browseDocId}
                onChange={(e) => {
                  setBrowseDocId(e.target.value);
                  setSelectedSection(null);
                }}
                aria-label="Choose document"
              >
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {clean(d.name)} ({d.sections})
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="text-field"
                value={sectionQuery}
                onChange={(e) => setSectionQuery(e.target.value)}
                placeholder="Filter by section number, heading, or text…"
                aria-label="Filter sections"
              />
            </div>

            <div className="browser-split">
              <div className="section-list-panel">
                {sectionLoading && <p className="panel-empty">Searching sections…</p>}
                {!sectionLoading && sectionList.length === 0 && (
                  <p className="panel-empty">No matching sections found.</p>
                )}
                {!sectionLoading &&
                  sectionList.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={
                        "section-list-item" + (selectedSection?.id === s.id ? " is-active" : "")
                      }
                      onClick={() => openSection(s.id)}
                    >
                      <strong>Section {s.number}</strong>
                      <span>{s.heading}</span>
                      {s.page != null && <small>p. {s.page}</small>}
                    </button>
                  ))}
              </div>

              <div className="section-reader-panel">
                {!selectedSection ? (
                  <p className="panel-empty">Select a section on the left to read its full text.</p>
                ) : (
                  <>
                    <div className="reader-head">
                      <div>
                        <span className="micro-label">
                          {clean(selectedSection.document)}
                          {selectedSection.page != null ? ` · p. ${selectedSection.page}` : ""}
                        </span>
                        <h3>
                          Section {selectedSection.number} — {selectedSection.heading}
                        </h3>
                      </div>
                      <button
                        type="button"
                        className={
                          "action-btn" + (pinned.has(selectedSection.id) ? " is-active" : "")
                        }
                        onClick={() => togglePin(selectedSection.id)}
                      >
                        {pinned.has(selectedSection.id) ? "Pinned" : "Pin Section"}
                      </button>
                    </div>
                    <pre className="reader-text">{selectedSection.text}</pre>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {view === "pins" && (
          <div className="view-stack">
            <header className="view-header">
              <div>
                <h2 className="view-title">Pinned Sections</h2>
                <p className="view-subtitle">
                  Authorities saved for “{thread.title || "Research"}”.
                </p>
              </div>
            </header>

            {thread.pins.length === 0 ? (
              <div className="empty-card">
                <h3>No pinned sections yet</h3>
                <p>
                  Pin provisions from any research response or the Section Browser to keep them
                  here.
                </p>
              </div>
            ) : (
              <div className="responses-list">
                {thread.pins.map((p) => (
                  <article key={p.section_id} className="response-card is-supported">
                    <header className="response-head">
                      <div>
                        <span className="micro-label">{clean(p.document)}</span>
                        <h3 className="response-label">
                          Section {p.number} — {p.heading}
                        </h3>
                      </div>
                      <button
                        type="button"
                        className="action-btn"
                        onClick={() => togglePin(p.section_id)}
                      >
                        Remove
                      </button>
                    </header>
                    <pre className="reader-text">{p.text}</pre>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {view === "history" && (
          <div className="view-stack">
            <header className="view-header">
              <div>
                <h2 className="view-title">Research History</h2>
                <p className="view-subtitle">
                  All previous responses and saved research threads are stored here.
                </p>
              </div>
              <button type="button" className="btn-violet" onClick={newResearch}>
                New Research
              </button>
            </header>

            {/* Usage & Response-Time Summary */}
            <div className="stats-grid">
              <div className="stat-card">
                <span className="stat-label">Thread Queries</span>
                <strong className="stat-value">{thread.answers.length}</strong>
              </div>
              <div className="stat-card">
                <span className="stat-label">Verified Answers</span>
                <strong className="stat-value is-ok">{verifiedCount}</strong>
              </div>
              <div className="stat-card">
                <span className="stat-label">Refused / Withheld</span>
                <strong className="stat-value is-warn">{refusedCount}</strong>
              </div>
              <div className="stat-card">
                <span className="stat-label">Avg Response Time</span>
                <strong className="stat-value">{formatMs(avgMs)}</strong>
              </div>
            </div>

            <section className="history-section">
              <h3 className="section-subhead">
                Saved Responses in “{thread.title || "Research"}” ({thread.answers.length})
              </h3>
              {allAnswersReversed.length === 0 ? (
                <div className="empty-card">
                  <h3>No saved responses in this thread</h3>
                  <p>Questions you submit will appear here after being answered.</p>
                </div>
              ) : (
                <div className="history-list">
                  {allAnswersReversed.map((a) => {
                    const outcome = getOutcome(a.result);
                    const cites = (a.result.supported ? a.result.citations : a.result.closest) || [];
                    const ms = metrics.byAnswerId[a.id];
                    return (
                      <article key={a.id} className="saved-qa-card">
                        <div className="saved-qa-top">
                          <div className="saved-qa-badges">
                            <span className={`response-dot ${outcome.dotClass}`} aria-hidden="true" />
                            <span className="saved-qa-status">{outcome.label}</span>
                            {ms != null && <span className="latency-chip">{formatMs(ms)}</span>}
                            {cites.length > 0 && (
                              <span className="saved-qa-count">
                                {cites.length} {cites.length === 1 ? "source" : "sources"}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="action-btn"
                            onClick={() => openSavedAnswer(a)}
                          >
                            View in Research →
                          </button>
                        </div>
                        <h4 className="saved-qa-question">{a.question}</h4>
                        <p className="saved-qa-preview">{a.result.answer}</p>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="history-section">
              <h3 className="section-subhead">Research Threads ({threads.length})</h3>
              <div className="history-list">
                {threads.map((t) => {
                  const isActive = t.id === tid;
                  return (
                    <div key={t.id} className={"history-card" + (isActive ? " is-active" : "")}>
                      {renameId === t.id ? (
                        <form className="inline-rename-form" onSubmit={submitRename}>
                          <input
                            ref={renameInputRef}
                            type="text"
                            className="text-field"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => e.key === "Escape" && setRenameId(null)}
                          />
                          <button type="submit" className="btn-violet-sm">Save</button>
                          <button
                            type="button"
                            className="action-btn"
                            onClick={() => setRenameId(null)}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : deleteId === t.id ? (
                        <div className="inline-confirm-row">
                          <span>Delete “{t.title}” with all answers and pins?</span>
                          <div className="inline-confirm-btns">
                            <button
                              type="button"
                              className="btn-danger-sm"
                              onClick={() => confirmDelete(t.id)}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className="action-btn"
                              onClick={() => setDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="history-main"
                            onClick={() => {
                              setTid(t.id);
                              setView("research");
                            }}
                          >
                            <strong>{t.title}</strong>
                            <span>{isActive ? "Active thread" : "Open thread →"}</span>
                          </button>
                          <div className="history-actions">
                            <button
                              type="button"
                              className="action-btn"
                              onClick={() => {
                                setRenameId(t.id);
                                setRenameDraft(t.title);
                              }}
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              className="action-btn is-danger"
                              onClick={() => setDeleteId(t.id)}
                            >
                              Delete
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {view === "notes" && (
          <div className="view-stack">
            <header className="view-header">
              <div>
                <h2 className="view-title">Notes</h2>
                <p className="view-subtitle">
                  Local notes for “{thread.title || "Research"}” and printable research summary.
                </p>
              </div>
              {tid && (
                <a
                  className="btn-violet"
                  href={`/api/threads/${tid}/note`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open Printable Note →
                </a>
              )}
            </header>

            <div className="note-composer-card">
              <textarea
                rows="3"
                className="note-textarea"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Write a research note or observation for this thread…"
              />
              <div className="note-composer-foot">
                <span className="muted-caption">Saved locally in your browser per thread</span>
                <button
                  type="button"
                  className="btn-violet-sm"
                  disabled={!noteDraft.trim()}
                  onClick={() => handleSaveQuickNote()}
                >
                  {noteSavedFlash ? "Saved" : "Save Note"}
                </button>
              </div>
            </div>

            {notes.length === 0 ? (
              <div className="empty-card">
                <h3>No saved notes yet</h3>
                <p>Use the Quick Note panel on the right or click Save Note on any response.</p>
              </div>
            ) : (
              <div className="notes-list">
                {notes.map((n) => (
                  <article key={n.id} className="note-card">
                    <div className="note-card-head">
                      <span className="muted-caption">{n.createdAt}</span>
                      <button
                        type="button"
                        className="text-action is-danger"
                        onClick={() => handleDeleteNote(n.id)}
                      >
                        Delete
                      </button>
                    </div>
                    <p>{n.text}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
        {view === "evaluation" && <Evaluation />}
        {view === "usage" && <UsageLogs />}
        {view === "settings" && <Settings isAdmin={user.role === "admin"} />}
      </main>

      {/* Right Utility Rail */}
      <aside className="sidebar-right">
        <section className="rail-card">
          <div className="rail-head">
            <h3>Pinned Sections</h3>
            <button type="button" className="rail-link" onClick={() => setView("pins")}>
              View All →
            </button>
          </div>
          {thread.pins.length === 0 ? (
            <p className="rail-empty">Pin a provision from any answer to keep it here.</p>
          ) : (
            <div className="rail-list">
              {thread.pins.slice(0, 4).map((p) => (
                <div key={p.section_id} className="rail-pin-item">
                  <div className="rail-pin-text">
                    <strong>{clean(p.document)}</strong>
                    <span>Section {p.number}</span>
                  </div>
                  <button
                    type="button"
                    className="rail-remove"
                    aria-label={`Remove Section ${p.number}`}
                    onClick={() => togglePin(p.section_id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rail-card">
          <div className="rail-head">
            <h3>Recent Searches</h3>
            <button type="button" className="rail-link" onClick={() => setView("history")}>
              History →
            </button>
          </div>
          {recentEntries.length === 0 ? (
            <p className="rail-empty">Previous questions are stored in Research History.</p>
          ) : (
            <div className="rail-list">
              {recentEntries.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={
                    "rail-query-item" + (displayedAnswer?.id === a.id ? " is-active" : "")
                  }
                  onClick={() => openSavedAnswer(a)}
                  title="Open this saved response"
                >
                  {a.question}
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rail-card">
          <div className="rail-head">
            <h3>Documents</h3>
            <button type="button" className="rail-link" onClick={() => setView("documents")}>
              View All →
            </button>
          </div>
          <div className="rail-list">
            {docs.map((d) => {
              const active = String(d.id) === scope;
              return (
                <button
                  key={d.id}
                  type="button"
                  className={"rail-doc-item" + (active ? " is-active" : "")}
                  onClick={() => setScope(active ? "" : String(d.id))}
                >
                  <span className="rail-doc-name">{clean(d.name)}</span>
                  <span className="rail-doc-count">{d.sections}</span>
                </button>
              );
            })}
            <label className={"rail-upload" + (uploading ? " is-disabled" : "")}>
              {uploading ? "Uploading…" : "Upload PDF / HTML"}
              <input
                type="file"
                accept=".pdf,.html,.htm"
                onChange={onUpload}
                disabled={uploading}
              />
            </label>
          </div>
        </section>

        <section className="rail-card">
          <div className="rail-head">
            <h3>Quick Note</h3>
            <button type="button" className="rail-link" onClick={() => setView("notes")}>
              All ({notes.length})
            </button>
          </div>
          <div className="quick-note-box">
            <textarea
              rows="3"
              className="quick-note-input"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Add a note…"
            />
            <div className="quick-note-foot">
              {noteSavedFlash && <span className="saved-flash">Saved</span>}
              <button
                type="button"
                className="btn-violet-sm"
                disabled={!noteDraft.trim()}
                onClick={() => handleSaveQuickNote()}
              >
                Save
              </button>
            </div>
          </div>
        </section>
      </aside>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<AuthGate>{(user) => <App user={user} />}</AuthGate>);
