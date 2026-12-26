import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Braces,
  Check,
  ChevronDown,
  Clock3,
  Code2,
  Copy,
  FileJson2,
  GitCompareArrows,
  Globe2,
  Inbox,
  KeyRound,
  LogOut,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  CapturedRequest,
  Endpoint,
  ReplayAttempt,
  SignatureStatus,
  User,
} from '@shared/types';
import { apiFetch, apiUrl } from './utils/api';
import { buildCurlCommand, computeLineDiff } from './utils/requests';

interface DashboardProps {
  token: string;
  user: User;
  onSignOut: () => void;
}

type StreamStatus = 'connecting' | 'connected' | 'reconnecting';
type InspectorTab = 'body' | 'headers' | 'replays' | 'diff';

const statusLabel: Record<SignatureStatus, string> = {
  VALID: 'Valid',
  TAMPERED: 'Tampered',
  MISSING: 'Missing',
  UNSIGNED: 'Unsigned',
};

function relativeTime(timestamp: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function bodyText(request: CapturedRequest): string {
  if (request.bodyJson !== null) {
    return JSON.stringify(request.bodyJson, null, 2);
  }
  return request.rawBody;
}

function headerText(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(', ');
  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value);
  }
  return String(value);
}

function SignatureBadge({ status }: { status: SignatureStatus }) {
  return (
    <span className={`signature-badge signature-${status.toLowerCase()}`}>
      <span className="badge-dot" />
      {statusLabel[status]}
    </span>
  );
}

export function Dashboard({ token, user, onSignOut }: DashboardProps) {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [selectedEndpointId, setSelectedEndpointId] = useState('');
  const [requests, setRequests] = useState<CapturedRequest[]>([]);
  const [selectedRequest, setSelectedRequest] = useState<CapturedRequest | null>(null);
  const [search, setSearch] = useState('');
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('connecting');
  const [activeTab, setActiveTab] = useState<InspectorTab>('body');
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [replays, setReplays] = useState<ReplayAttempt[]>([]);
  const [replayUrl, setReplayUrl] = useState('');
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayError, setReplayError] = useState('');
  const [diffRequestId, setDiffRequestId] = useState('');
  const [copied, setCopied] = useState<'url' | 'curl' | ''>('');
  const [now, setNow] = useState(Date.now());
  const searchRef = useRef<HTMLInputElement>(null);

  const selectedEndpoint = endpoints.find(({ id }) => id === selectedEndpointId) ?? null;
  const compareRequest = requests.find(({ id }) => id === diffRequestId) ?? null;
  const webhookUrl = selectedEndpoint
    ? new URL(apiUrl(`/hook/${selectedEndpoint.slug}`), window.location.origin).toString()
    : '';
  const diffLines = useMemo(
    () => selectedRequest && compareRequest
      ? computeLineDiff(bodyText(selectedRequest), bodyText(compareRequest))
      : [],
    [selectedRequest, compareRequest],
  );

  useEffect(() => {
    let active = true;
    apiFetch<{ endpoints: Endpoint[] }>('/api/endpoints', token)
      .then(({ endpoints: initialEndpoints }) => {
        if (!active) return;
        setEndpoints(initialEndpoints);
        setSelectedEndpointId((current) =>
          current && initialEndpoints.some(({ id }) => id === current)
            ? current
            : initialEndpoints[0]?.id ?? '',
        );
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : 'Could not load endpoints.');
        }
      });

    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedEndpointId) {
      setRequests([]);
      setSelectedRequest(null);
      return;
    }

    let active = true;
    const timeout = window.setTimeout(() => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      apiFetch<{ requests: CapturedRequest[]; nextCursor: string | null }>(
        `/api/endpoints/${selectedEndpointId}/requests?${params.toString()}`,
        token,
      )
        .then(({ requests: latestRequests }) => {
          if (!active) return;
          setRequests(latestRequests);
          setError('');
          setDiffRequestId((current) =>
            current && latestRequests.some(({ id }) => id === current)
              ? current
              : latestRequests.find(({ id }) => id !== selectedRequest?.id)?.id ?? '',
          );
        })
        .catch((reason: unknown) => {
          if (active) {
            setError(reason instanceof Error ? reason.message : 'Could not load requests.');
          }
        });
    }, search.trim() ? 220 : 0);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [selectedEndpointId, search, token]);

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }

    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  useEffect(() => {
    if (!selectedEndpointId) {
      setStreamStatus('connecting');
      return;
    }

    setStreamStatus('connecting');
    const source = new EventSource(
      apiUrl(
        `/api/endpoints/${selectedEndpointId}/stream?token=${encodeURIComponent(token)}`,
      ),
    );
    source.onopen = () => setStreamStatus('connected');
    source.onerror = () => setStreamStatus('reconnecting');
    source.addEventListener('webhook', (event) => {
      try {
        const incoming = JSON.parse((event as MessageEvent<string>).data) as CapturedRequest;
        setRequests((current) => [
          incoming,
          ...current.filter(({ id }) => id !== incoming.id),
        ].slice(0, 100));
      } catch {
        setError('A live webhook event could not be parsed.');
      }
    });

    return () => {
      source.close();
    };
  }, [selectedEndpointId, token]);

  useEffect(() => {
    if (activeTab !== 'replays' || !selectedRequest) return;

    let active = true;
    apiFetch<{ replays: ReplayAttempt[] }>(
      `/api/requests/${selectedRequest.id}/replays`,
      token,
    )
      .then(({ replays: history }) => {
        if (active) setReplays(history);
      })
      .catch((reason: unknown) => {
        if (active) {
          setReplayError(reason instanceof Error ? reason.message : 'Could not load replay history.');
        }
      });

    return () => {
      active = false;
    };
  }, [activeTab, selectedRequest?.id, token]);

  function selectEndpoint(endpointId: string) {
    setSelectedEndpointId(endpointId);
    setRequests([]);
    setSelectedRequest(null);
    setReplays([]);
    setSearch('');
    setError('');
  }

  async function createEndpoint(input: {
    name: string;
    slug?: string;
    hmacSecret?: string;
    signatureHeader: string;
  }) {
    const response = await apiFetch<{ endpoint: Endpoint }>(
      '/api/endpoints',
      token,
      { method: 'POST', body: JSON.stringify(input) },
    );
    setEndpoints((current) => [response.endpoint, ...current]);
    selectEndpoint(response.endpoint.id);
    setModalOpen(false);
  }

  async function deleteEndpoint() {
    if (!selectedEndpoint) return;
    if (!window.confirm(`Delete endpoint “${selectedEndpoint.name}” and its captured requests?`)) {
      return;
    }

    try {
      await apiFetch(`/api/endpoints/${selectedEndpoint.id}`, token, { method: 'DELETE' });
      const remaining = endpoints.filter(({ id }) => id !== selectedEndpoint.id);
      setEndpoints(remaining);
      selectEndpoint(remaining[0]?.id ?? '');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not delete endpoint.');
    }
  }

  async function sendDemo(preset: 'razorpay' | 'github' | 'tampered') {
    if (!selectedEndpoint) return;
    setError('');
    try {
      const captured = await apiFetch<CapturedRequest>(
        `/api/endpoints/${selectedEndpoint.id}/test-webhook`,
        token,
        { method: 'POST', body: JSON.stringify({ preset }) },
      );
      setRequests((current) => [
        captured,
        ...current.filter(({ id }) => id !== captured.id),
      ].slice(0, 100));
      setSelectedRequest(captured);
      setActiveTab('body');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not send the test webhook.');
    }
  }

  async function copyText(kind: 'url' | 'curl', value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied(''), 1600);
    } catch {
      setError('Clipboard access is unavailable in this browser.');
    }
  }

  const copyCurl = selectedRequest
    ? buildCurlCommand(selectedRequest, webhookUrl)
    : '';

  const chooseRequest = (captured: CapturedRequest) => {
    setSelectedRequest(captured);
    setActiveTab('body');
    setDiffRequestId(requests.find(({ id }) => id !== captured.id)?.id ?? '');
    setReplayError('');
  };

  const selectedRequestIsVisible = selectedRequest
    ? requests.some(({ id }) => id === selectedRequest.id)
    : false;

  return (
    <div className="dashboard-shell">
      <aside className="sidebar">
        <div className="sidebar-brand-row">
          <a className="brand" href="/" aria-label="RelayBox">
            <span className="brand-mark"><Zap size={17} fill="currentColor" /></span>
            <span>relaybox</span>
          </a>
          <span className={`stream-pill stream-${streamStatus}`}>
            <span className="status-dot" />
            {streamStatus === 'connected'
              ? 'Connected (SSE)'
              : streamStatus === 'connecting'
                ? 'Connecting…'
                : 'Reconnecting…'}
          </span>
        </div>

        <div className="sidebar-section">
          <div className="section-label">WORKSPACE</div>
          <div className="endpoint-select-wrap">
            <select
              aria-label="Select endpoint"
              value={selectedEndpointId}
              onChange={(event) => selectEndpoint(event.target.value)}
            >
              <option value="">Select an endpoint</option>
              {endpoints.map((endpoint) => (
                <option key={endpoint.id} value={endpoint.id}>{endpoint.name}</option>
              ))}
            </select>
            <ChevronDown size={15} />
          </div>
          <button
            className="button button-new-endpoint"
            onClick={() => setModalOpen(true)}
          >
            <Plus size={15} /> New endpoint
          </button>
          {selectedEndpoint && (
            <button className="delete-endpoint" onClick={deleteEndpoint}>
              <Trash2 size={14} /> Delete endpoint
            </button>
          )}
        </div>

        <div className="sidebar-section request-section">
          <div className="feed-heading">
            <div className="section-label">INCOMING REQUESTS</div>
            <span className="feed-count">{requests.length}</span>
          </div>
          <label className="search-box">
            <Search size={15} />
            <input
              aria-label="Search incoming requests"
              ref={searchRef}
              placeholder="Search payloads…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              disabled={!selectedEndpoint}
            />
            <kbd>⌘ K</kbd>
          </label>
          <div className="request-feed">
            {!selectedEndpoint ? (
              <div className="feed-empty">
                <Inbox size={20} />
                <span>Create an endpoint to start catching requests.</span>
              </div>
            ) : requests.length === 0 ? (
              <div className="feed-empty">
                <Radio size={19} />
                <span>{search ? 'No requests match this search.' : 'Waiting for your first webhook…'}</span>
              </div>
            ) : (
              requests.map((captured) => (
                <button
                  key={captured.id}
                  className={`request-item ${selectedRequest?.id === captured.id ? 'selected' : ''}`}
                  onClick={() => chooseRequest(captured)}
                >
                  <div className="request-item-top">
                    <span className={`method-chip method-${captured.method.toLowerCase()}`}>
                      {captured.method}
                    </span>
                    <span className="request-time">{relativeTime(captured.receivedAt, now)}</span>
                  </div>
                  <div className="request-item-bottom">
                    <span className="request-path">{captured.path}</span>
                    <SignatureBadge status={captured.signatureStatus} />
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          <div className="user-chip">
            <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
            <span className="user-meta">
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </span>
            <button className="icon-button signout-button" onClick={onSignOut} title="Sign out">
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Endpoints</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{selectedEndpoint?.name ?? 'Overview'}</strong>
          </div>
          <div className="topbar-tools">
            <span className="topbar-live"><span className="status-dot" /> PRIVATE WORKSPACE</span>
          </div>
        </header>

        {error && (
          <div className="global-error" role="alert">
            <AlertCircle size={15} /> {error}
            <button className="icon-button" aria-label="Dismiss" onClick={() => setError('')}>
              <X size={15} />
            </button>
          </div>
        )}

        {selectedEndpoint ? (
          <>
            <section className="endpoint-toolbar">
              <div className="endpoint-title">
                <div className="endpoint-icon"><Globe2 size={19} /></div>
                <div>
                  <div className="endpoint-title-row">
                    <h1>{selectedEndpoint.name}</h1>
                    <span className="active-indicator"><span /> Active</span>
                  </div>
                  <p>Listen, inspect, and replay incoming webhooks.</p>
                </div>
              </div>
              <div className="webhook-url">
                <span className="url-label">WEBHOOK URL</span>
                <code>{webhookUrl}</code>
                <button
                  className="copy-url-button"
                  onClick={() => copyText('url', webhookUrl)}
                  title="Copy webhook URL"
                >
                  {copied === 'url' ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
            </section>

            <section className="actionbar">
              <div className="actionbar-label"><Activity size={15} /> QUICK ACTIONS</div>
              <div className="actionbar-buttons">
                <details className="demo-menu">
                  <summary className="button button-secondary">
                    <Zap size={15} /> Test webhook <ChevronDown size={14} />
                  </summary>
                  <div className="demo-dropdown">
                    <button onClick={() => sendDemo('razorpay')}>
                      <span className="demo-icon demo-razorpay">R</span>
                      Send Razorpay <em>Valid</em>
                    </button>
                    <button onClick={() => sendDemo('github')}>
                      <span className="demo-icon demo-github">GH</span>
                      Send GitHub <em>Valid</em>
                    </button>
                    <button onClick={() => sendDemo('tampered')}>
                      <span className="demo-icon demo-tampered"><ShieldCheck size={14} /></span>
                      Send Tampered <em className="danger-label">Invalid</em>
                    </button>
                  </div>
                </details>
                <button
                  className="button button-secondary"
                  disabled={!selectedRequest}
                  onClick={() => copyText('curl', copyCurl)}
                >
                  {copied === 'curl' ? <Check size={15} /> : <Code2 size={15} />}
                  {copied === 'curl' ? 'Copied cURL' : 'Copy as cURL'}
                </button>
                <button
                  className="button button-primary"
                  disabled={!selectedRequest}
                  onClick={() => setActiveTab('replays')}
                >
                  <RefreshCw size={15} /> Replay request
                </button>
              </div>
            </section>

            <section className="inspector-shell">
              {selectedRequest ? (
                <>
                  <div className="inspector-heading">
                    <div className="inspector-request-title">
                      <span className={`method-chip method-${selectedRequest.method.toLowerCase()}`}>
                        {selectedRequest.method}
                      </span>
                      <code>{selectedRequest.path}</code>
                      <SignatureBadge status={selectedRequest.signatureStatus} />
                    </div>
                    <div className="request-meta">
                      <Clock3 size={14} />
                      Received {relativeTime(selectedRequest.receivedAt, now)}
                      <span className="meta-divider">·</span>
                      <code>{selectedRequest.id.slice(0, 8)}</code>
                    </div>
                  </div>
                  <div className="inspector-tabs" role="tablist" aria-label="Request details">
                    <InspectorTabButton
                      active={activeTab === 'body'}
                      icon={<FileJson2 size={15} />}
                      onClick={() => setActiveTab('body')}
                    >
                      Body (JSON)
                    </InspectorTabButton>
                    <InspectorTabButton
                      active={activeTab === 'headers'}
                      icon={<Braces size={15} />}
                      onClick={() => setActiveTab('headers')}
                    >
                      Headers
                    </InspectorTabButton>
                    <InspectorTabButton
                      active={activeTab === 'replays'}
                      icon={<RefreshCw size={14} />}
                      onClick={() => setActiveTab('replays')}
                    >
                      Replay history
                    </InspectorTabButton>
                    <InspectorTabButton
                      active={activeTab === 'diff'}
                      icon={<GitCompareArrows size={15} />}
                      onClick={() => setActiveTab('diff')}
                    >
                      Payload diff
                    </InspectorTabButton>
                  </div>
                  <div className="inspector-content">
                    {activeTab === 'body' && (
                      <BodyPanel request={selectedRequest} />
                    )}
                    {activeTab === 'headers' && (
                      <HeadersPanel headers={selectedRequest.headers} />
                    )}
                    {activeTab === 'replays' && (
                      <ReplayPanel
                        requestId={selectedRequest.id}
                        token={token}
                        targetUrl={replayUrl}
                        setTargetUrl={setReplayUrl}
                        replays={replays}
                        setReplays={setReplays}
                        busy={replayBusy}
                        setBusy={setReplayBusy}
                        error={replayError}
                        setError={setReplayError}
                      />
                    )}
                    {activeTab === 'diff' && (
                      <DiffPanel
                        requests={requests}
                        selectedRequest={selectedRequest}
                        compareRequestId={diffRequestId}
                        setCompareRequestId={setDiffRequestId}
                        diffLines={diffLines}
                      />
                    )}
                  </div>
                </>
              ) : (
                <EmptyInspector
                  hasRequests={requests.length > 0 || selectedRequestIsVisible}
                  onTest={() => sendDemo('razorpay')}
                />
              )}
            </section>
            <footer className="workspace-footer">
              <span><span className="status-dot status-dot-green" /> All systems operational</span>
              <span>RelayBox <span className="footer-version">PHASE 4</span></span>
            </footer>
          </>
        ) : (
          <EmptyWorkspace
            onCreate={() => setModalOpen(true)}
            hasEndpoints={endpoints.length > 0}
          />
        )}
      </main>

      {modalOpen && (
        <NewEndpointModal
          onClose={() => setModalOpen(false)}
          onCreate={createEndpoint}
        />
      )}
    </div>
  );
}

function InspectorTabButton({
  active,
  icon,
  onClick,
  children,
}: {
  active: boolean;
  icon: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      className={`inspector-tab ${active ? 'active' : ''}`}
      role="tab"
      aria-selected={active}
      onClick={onClick}
    >
      {icon}{children}
    </button>
  );
}

function BodyPanel({ request }: { request: CapturedRequest }) {
  const isJson = request.bodyJson !== null;
  const content = bodyText(request);
  return (
    <div className="code-panel">
      <div className="panel-toolbar">
        <span><FileJson2 size={14} /> {isJson ? 'application/json' : 'raw body'}</span>
        <span>{new Blob([content]).size} bytes</span>
      </div>
      {content ? (
        <pre className="code-block"><code>{content}</code></pre>
      ) : (
        <div className="panel-empty">This request has no body.</div>
      )}
    </div>
  );
}

function HeadersPanel({ headers }: { headers: Record<string, unknown> }) {
  const entries = Object.entries(headers);
  return entries.length > 0 ? (
    <div className="headers-table">
      <div className="header-table-head"><span>Header</span><span>Value</span></div>
      {entries.map(([name, value]) => (
        <div className="header-row" key={name}>
          <code>{name}</code>
          <code>{headerText(value)}</code>
        </div>
      ))}
    </div>
  ) : <div className="panel-empty">No headers were captured.</div>;
}

function ReplayPanel({
  requestId,
  token,
  targetUrl,
  setTargetUrl,
  replays,
  setReplays,
  busy,
  setBusy,
  error,
  setError,
}: {
  requestId: string;
  token: string;
  targetUrl: string;
  setTargetUrl: (value: string) => void;
  replays: ReplayAttempt[];
  setReplays: React.Dispatch<React.SetStateAction<ReplayAttempt[]>>;
  busy: boolean;
  setBusy: (value: boolean) => void;
  error: string;
  setError: (value: string) => void;
}) {
  async function replay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const attempt = await apiFetch<ReplayAttempt>(
        `/api/requests/${requestId}/replay`,
        token,
        { method: 'POST', body: JSON.stringify({ targetUrl }) },
      );
      setReplays((current) => [
        attempt,
        ...current.filter(({ id }) => id !== attempt.id),
      ]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Replay failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="replay-panel">
      <div className="replay-intro">
        <div className="replay-intro-icon"><RefreshCw size={17} /></div>
        <div>
          <h3>Replay this request</h3>
          <p>Send the captured method, headers, and raw body to a destination URL.</p>
        </div>
      </div>
      <form className="replay-form" onSubmit={replay}>
        <label className="field-label">
          TARGET URL
          <span className="url-input-row">
            <Globe2 size={15} />
            <input
              type="url"
              required
              placeholder="https://api.example.com/webhooks"
              value={targetUrl}
              onChange={(event) => setTargetUrl(event.target.value)}
            />
          </span>
        </label>
        <button className="button button-primary" type="submit" disabled={busy}>
          <Send size={15} /> {busy ? 'Sending…' : 'Send replay'}
        </button>
      </form>
      {error && <div className="replay-error"><AlertCircle size={15} />{error}</div>}

      <div className="history-heading">
        <span>ATTEMPTS</span><span>{replays.length}</span>
      </div>
      {replays.length === 0 ? (
        <div className="panel-empty history-empty">No replay attempts yet.</div>
      ) : (
        <div className="replay-list">
          {replays.map((attempt) => (
            <article className="replay-card" key={attempt.id}>
              <div className="replay-card-top">
                <div className="replay-result">
                  {attempt.error
                    ? <span className="replay-failed"><AlertCircle size={14} /> Failed</span>
                    : <span className="replay-success"><Check size={14} /> Response received</span>}
                  {attempt.statusCode !== null && (
                    <span className={`http-status ${attempt.statusCode < 400 ? 'http-ok' : 'http-bad'}`}>
                      HTTP {attempt.statusCode}
                    </span>
                  )}
                </div>
                <span className="latency">{attempt.latencyMs} ms</span>
              </div>
              <code className="replay-target">{attempt.targetUrl}</code>
              {attempt.error && <p className="replay-error-text">{attempt.error}</p>}
              {attempt.responseBody && (
                <pre className="replay-response">{attempt.responseBody}</pre>
              )}
              <time>{new Date(attempt.replayedAt).toLocaleString()}</time>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function DiffPanel({
  requests,
  selectedRequest,
  compareRequestId,
  setCompareRequestId,
  diffLines,
}: {
  requests: CapturedRequest[];
  selectedRequest: CapturedRequest;
  compareRequestId: string;
  setCompareRequestId: (value: string) => void;
  diffLines: ReturnType<typeof computeLineDiff>;
}) {
  const otherRequests = requests.filter(({ id }) => id !== selectedRequest.id);
  return (
    <div className="diff-panel">
      <div className="diff-controls">
        <div>
          <h3>Compare payloads</h3>
          <p>Review line-by-line changes between captured requests.</p>
        </div>
        <label className="diff-select">
          <span>COMPARE WITH</span>
          <select
            value={compareRequestId}
            onChange={(event) => setCompareRequestId(event.target.value)}
            disabled={otherRequests.length === 0}
          >
            <option value="">Choose a request</option>
            {otherRequests.map((request) => (
              <option key={request.id} value={request.id}>
                {request.method} · {relativeTime(request.receivedAt, Date.now())} · {request.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {compareRequestId ? (
        <div className="diff-code">
          {diffLines.map((line, index) => (
            <div className={`diff-line diff-${line.type}`} key={`${index}-${line.type}`}>
              <span className="diff-sign">
                {line.type === 'added' ? '+' : line.type === 'removed' ? '−' : ' '}
              </span>
              <code>{line.text || ' '}</code>
            </div>
          ))}
        </div>
      ) : (
        <div className="panel-empty diff-empty">
          <GitCompareArrows size={21} />
          {otherRequests.length > 0
            ? 'Select another request to see the payload diff.'
            : 'Capture another request to compare payloads.'}
        </div>
      )}
    </div>
  );
}

function EmptyInspector({
  hasRequests,
  onTest,
}: {
  hasRequests: boolean;
  onTest: () => void;
}) {
  return (
    <div className="empty-inspector">
      <div className="empty-art">
        <div className="empty-art-ring" />
        <div className="empty-art-card"><Braces size={22} /></div>
        <span className="empty-art-dot dot-one" />
        <span className="empty-art-dot dot-two" />
        <span className="empty-art-dot dot-three" />
      </div>
      <h2>{hasRequests ? 'Choose a request to inspect' : 'Your webhook inbox is ready'}</h2>
      <p>
        {hasRequests
          ? 'Select any request from the feed to inspect its body, headers, and replay history.'
          : 'Send a test event or point your integration at the URL above to see a live request.'}
      </p>
      {!hasRequests && (
        <button className="button button-secondary" onClick={onTest}>
          <Zap size={15} /> Send a demo webhook
        </button>
      )}
    </div>
  );
}

function EmptyWorkspace({
  onCreate,
  hasEndpoints,
}: {
  onCreate: () => void;
  hasEndpoints: boolean;
}) {
  return (
    <section className="empty-workspace">
      <div className="empty-workspace-icon"><Globe2 size={23} /></div>
      <h1>{hasEndpoints ? 'Select an endpoint' : 'Create your first endpoint'}</h1>
      <p>
        {hasEndpoints
          ? 'Choose an endpoint from the sidebar to open its live inspector.'
          : 'Each endpoint gets a unique URL where you can inspect and replay incoming webhooks.'}
      </p>
      {!hasEndpoints && (
        <button className="button button-primary" onClick={onCreate}>
          <Plus size={16} /> New endpoint
        </button>
      )}
    </section>
  );
}

function NewEndpointModal({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (input: {
    name: string;
    slug?: string;
    hmacSecret?: string;
    signatureHeader: string;
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [secret, setSecret] = useState('');
  const [signatureHeader, setSignatureHeader] = useState('x-relaybox-signature');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onCreate({
        name: name.trim(),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        ...(secret ? { hmacSecret: secret } : {}),
        signatureHeader: signatureHeader.trim() || 'x-relaybox-signature',
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create endpoint.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <div className="modal-icon"><Plus size={17} /></div>
          <div>
            <h2 id="modal-title">New endpoint</h2>
            <p>Create a dedicated inbox for a webhook integration.</p>
          </div>
          <button className="icon-button modal-close" onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </div>
        <form className="modal-form" onSubmit={submit}>
          <label className="field-label">
            LABEL
            <input
              autoFocus
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Production billing"
            />
          </label>
          <label className="field-label">
            CUSTOM SLUG <span>Optional</span>
            <span className="text-input-with-prefix">
              <span>/hook/</span>
              <input
                value={slug}
                maxLength={100}
                pattern="[A-Za-z0-9_-]{3,100}"
                onChange={(event) => setSlug(event.target.value)}
                placeholder="auto-generated"
              />
            </span>
          </label>
          <label className="field-label">
            HMAC SECRET <span>Optional</span>
            <span className="secret-input">
              <KeyRound size={15} />
              <input
                type="password"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
                placeholder="Used to verify incoming signatures"
              />
            </span>
          </label>
          <label className="field-label">
            SIGNATURE HEADER
            <input
              value={signatureHeader}
              maxLength={100}
              onChange={(event) => setSignatureHeader(event.target.value)}
              placeholder="x-relaybox-signature"
            />
          </label>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <div className="modal-actions">
            <button className="button button-secondary" type="button" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" type="submit" disabled={busy}>
              {busy ? 'Creating…' : 'Create endpoint'} <ArrowRight size={15} />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
