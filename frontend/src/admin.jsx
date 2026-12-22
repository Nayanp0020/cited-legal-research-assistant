import { useEffect, useState } from "react";

export async function call(path, method = "GET", body) {
  const isFile = body instanceof FormData;
  const res = await fetch("/api" + path, {
    method,
    headers: isFile || !body ? {} : { "Content-Type": "application/json" },
    body: isFile ? body : body && JSON.stringify(body)
  });
  if (res.status === 401 && !path.startsWith("/auth/")) window.location.reload();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `Request failed (${res.status})`);
  return data;
}

export function AuthGate({ children }) {
  const [state, setState] = useState(null);
  const [form, setForm] = useState({ username: "", password: "" });
  const [error, setError] = useState("");
  const load = () => call("/auth/status").then(setState).catch(() => setError("Could not reach the server."));
  useEffect(() => { load(); }, []);
  if (state?.user) return children(state.user);
  const setup = state?.setup_needed;
  const submit = async () => {
    setError("");
    try {
      await call(setup ? "/auth/setup" : "/auth/login", "POST", form);
      await load();
    } catch (e) {
      setError(e.message);
    }
  };
  const field = (key, label, type) => (
    <label className="adm-field">
      {label}
      <input type={type} value={form[key]} autoComplete={key === "password" ? "current-password" : "username"}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        onKeyDown={(e) => e.key === "Enter" && submit()} />
    </label>
  );
  return (
    <div className="login-page">
      <div className="adm-card login-card">
        <h2>{setup ? "Create the administrator account" : "Sign in"}</h2>
        {setup && <p>First start only. Use a password of at least 8 characters.</p>}
        {field("username", "Username", "text")}
        {field("password", "Password", "password")}
        {error && <p className="adm-error" role="alert">{error}</p>}
        <button type="button" className="btn-violet-sm" onClick={submit} disabled={!state}>
          {setup ? "Create account" : "Sign in"}
        </button>
      </div>
    </div>
  );
}

const pct = (v) => (v == null ? "—" : `${v}%`);
const METRICS = [
  ["pass_rate", "Pass rate"], ["citation_accuracy", "Citation accuracy"],
  ["expected_section_hit", "Expected section cited"], ["quote_verification", "Quotes verified"],
  ["refusal_rate", "Refusal rate"], ["correct_refusal", "Correct refusals"], ["false_refusal", "False refusals"]
];

export function Evaluation() {
  const [runs, setRuns] = useState([]);
  const [runId, setRunId] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const running = runs.some((r) => r.state === "running");

  const refresh = async (select) => {
    const list = await call("/eval/runs");
    setRuns(list);
    const id = select ?? runId ?? list[0]?.id;
    if (id) {
      setRunId(id);
      setData(await call(`/eval/runs/${id}`));
    }
  };
  useEffect(() => { refresh().catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => refresh().catch(() => {}), 2500);
    return () => clearInterval(timer);
  }, [running, runId]);

  const act = async (path, body) => {
    setError("");
    try {
      const res = await call(path, "POST", body);
      await refresh(res.id);
    } catch (e) {
      setError(e.message);
    }
  };
  const upload = (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    act("/eval/upload", form);
  };

  const s = data?.summary;
  const rows = (data?.results || []).filter((r) => filter === "all" || r.status === filter);
  return (
    <div className="view-stack">
      <header className="view-header">
        <h2 className="view-title">Evaluation</h2>
        <p className="view-subtitle">Run all questions at once, then check citations and refusals.</p>
      </header>
      <div className="adm-row">
        <button type="button" className="btn-violet-sm" disabled={running} onClick={() => act("/eval/run")}>
          Run All Tests (40 built-in)
        </button>
        <label className="action-btn">
          Upload question file (.json / .csv)
          <input type="file" accept=".json,.csv" hidden disabled={running} onChange={upload} />
        </label>
        {running && <button type="button" className="action-btn" onClick={() => act("/eval/stop")}>Stop</button>}
        {!running && s && (s.errors > 0 || s.completed < s.total) && (
          <button type="button" className="action-btn" onClick={() => act(`/eval/runs/${runId}/retry`)}>
            Retry errors and unfinished
          </button>
        )}
        {s && <a className="action-btn" href={`/api/eval/runs/${runId}/csv`}>Download CSV</a>}
      </div>
      {error && <p className="adm-error" role="alert">{error}</p>}
      {runs.length > 0 && (
        <label className="adm-field">
          Run
          <select value={runId ?? ""} onChange={(e) => refresh(Number(e.target.value))}>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                #{r.id} · {r.name} · {r.state} · {new Date(r.ts * 1000).toLocaleString()}
              </option>
            ))}
          </select>
        </label>
      )}
      {s && (
        <>
          <p role="status">
            {s.completed} of {s.total} done · {s.passed} passed · {s.failed} failed · {s.errors} service errors ·
            model {data.model}
          </p>
          <progress className="adm-progress" value={s.completed} max={s.total} />
          <div className="adm-grid">
            {METRICS.map(([key, label]) => (
              <div key={key} className="adm-card"><span>{label}</span><strong>{pct(s[key])}</strong></div>
            ))}
            <div className="adm-card">
              <span>Average time</span>
              <strong>{s.avg_latency_ms == null ? "—" : `${(s.avg_latency_ms / 1000).toFixed(1)} s`}</strong>
            </div>
          </div>
          <p className="adm-help">
            A pass means an expected section was cited, or an out-of-scope question was refused. It does not check the
            wording of the answer, so read the answers before relying on them. Service errors are not counted.
          </p>
          <select aria-label="Filter results" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {["all", "pass", "fail", "error", "pending"].map((f) => <option key={f}>{f}</option>)}
          </select>
          {rows.map((r) => (
            <details key={r.pos} className="adm-card">
              <summary>
                <b className={`adm-${r.status}`}>{r.status.toUpperCase()}</b> {r.pos}. {r.question}
              </summary>
              <p>Expected: {r.answerable ? `${r.document} s.${r.sections.join(", ")}` : "refusal"}</p>
              <p>Cited: {r.cited?.join("; ") || "nothing"}</p>
              <p className="adm-pre">{r.answer}</p>
            </details>
          ))}
        </>
      )}
    </div>
  );
}

export function UsageLogs() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = () => call("/logs").then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const s = data?.summary;
  return (
    <div className="view-stack">
      <header className="view-header">
        <h2 className="view-title">Usage &amp; Latency</h2>
        <p className="view-subtitle">Stored on the server. Question text is not logged.</p>
      </header>
      <div className="adm-row"><button type="button" className="action-btn" onClick={load}>Refresh</button></div>
      {error && <p className="adm-error">{error}</p>}
      {s && (
        <>
          <div className="adm-grid">
            {[["API requests", s.request.count], ["Average request ms", s.request.avg_ms], ["95th percentile ms", s.request.p95_ms],
              ["Model calls", s.llm.count], ["Average model ms", s.llm.avg_ms],
              ["Tokens in / out", `${s.tokens.prompt} / ${s.tokens.completion}`]].map(([label, value]) => (
              <div key={label} className="adm-card"><span>{label}</span><strong>{value ?? "—"}</strong></div>
            ))}
          </div>
          <div className="adm-scroll">
            <table className="adm-table">
              <thead><tr>{["Time", "Type", "User", "Path / model", "Status", "ms"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {data.recent.map((r) => (
                  <tr key={r.id}>
                    <td>{new Date(r.ts * 1000).toLocaleString()}</td><td>{r.kind}</td><td>{r.username}</td>
                    <td>{r.path}</td><td>{r.status}</td><td>{r.latency_ms}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function Settings({ isAdmin }) {
  const [form, setForm] = useState(null);
  const [message, setMessage] = useState("");
  useEffect(() => { call("/settings").then(setForm).catch((e) => setMessage(e.message)); }, []);
  const save = async () => {
    try {
      await call("/settings", "PUT", { model: form.model, base_url: form.base_url, min_similarity: Number(form.min_similarity) });
      setMessage("Saved. New questions use these settings.");
    } catch (e) {
      setMessage(e.message);
    }
  };
  const field = (key, label, type = "text") => (
    <label className="adm-field">
      {label}
      <input type={type} step="0.01" value={form[key]} disabled={!isAdmin}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <div className="view-stack">
      <header className="view-header">
        <h2 className="view-title">Model Settings</h2>
        <p className="view-subtitle">Model endpoint and refusal threshold.</p>
      </header>
      {form && (
        <div className="adm-card">
          {field("base_url", "Endpoint base URL (must serve /openai/v1/chat/completions)")}
          {field("model", "Model name")}
          {field("min_similarity", "Minimum similarity (higher refuses more)", "number")}
          <p>API key: {form.key_set ? "set in .env" : "missing (add GROQ_API_KEY to .env and restart)"}</p>
          <p className="adm-help">Your API key is sent to the endpoint above, so only enter one you trust.</p>
          {isAdmin && <button type="button" className="btn-violet-sm" onClick={save}>Save settings</button>}
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
