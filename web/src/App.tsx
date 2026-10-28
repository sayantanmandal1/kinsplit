import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleHelp, Download,
  Heart, LayoutDashboard, Leaf, LogOut, Menu, Plus, Search, Settings2, ShieldCheck, Users, Wallet, X
} from "lucide-react";
import { ApiClient, ApiError } from "@kinsplit/shared/api";
import {
  formatMoney, parseMoney, parseShareValue, splitExpense, type Entry, type Group, type GroupDetail,
  type Member, type SplitInput, type SplitMode, type User
} from "@kinsplit/shared";
import { demoDetail, demoUser } from "./demo.js";
import Legal, { LegalLinks } from "./Legal.js";
import Support from "./Support.js";
import { deletionNotice } from "@kinsplit/shared/privacy";

const apiUrl = import.meta.env.PROD ? "/api" : import.meta.env.VITE_API_URL || "/api";
const api = new ApiClient(apiUrl);
type Config = { supportEnabled: boolean; playStoreUrl: string | null };
type Invitation = { id: string; groupName: string; groupId: string };
const today = () => new Date().toLocaleDateString("en-CA");
const value = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
const number = (data: FormData, name: string) => Number(value(data, name));
const initials = (name: string) => name.split(" ").map(w => w[0]).slice(0, 2).join("").toUpperCase();

function Form({ children, onSubmit, label = "Save", className = "" }: {
  children: ReactNode; onSubmit: (data: FormData) => Promise<void>; label?: string; className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try { await onSubmit(data); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to save. Please try again."); }
    finally { setBusy(false); }
  }
  return <form className={`form ${className}`} onSubmit={submit}>
    <fieldset disabled={busy}>{children}</fieldset>
    {error && <p className="alert error" role="alert">{error}</p>}
    <button className="button primary" disabled={busy} type="submit">{busy ? "Working..." : label}<ArrowRight size={16} /></button>
  </form>;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-labelledby={titleId} onCancel={close} onClick={e => { if (e.target === ref.current) close(); }}>
    <div className="modal-head"><div><span className="eyebrow">A LITTLE ORGANIZATION</span><h2 id={titleId}>{title}</h2></div><button className="icon-button" onClick={close} aria-label="Close dialog"><X /></button></div>
    {children}
  </dialog>;
}

export default function App() {
  if (["/privacy", "/terms", "/delete-account"].includes(location.pathname)) return <Legal api={api} />;
  return <Application />;
}
function Application() {
  const [user, setUser] = useState<User | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [config, setConfig] = useState<Config>({ supportEnabled: false, playStoreUrl: null });
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [demo, setDemo] = useState(false);
  const [tab, setTab] = useState("Overview");
  const [modal, setModal] = useState<"trip" | "expense" | "transfer" | "family" | "support" | "invite" | "help" | "menu" | "account" | null>(null);
  const modalTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => { if (!modal) modalTrigger.current?.focus({ preventScroll: true }); }, [modal]);
  const [shareUrl, setShareUrl] = useState("");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [initial] = useState(() => {
    const params = new URLSearchParams(location.search);
    const invite = params.get("invite");
    if (invite) sessionStorage.setItem("kinsplit-invite", invite);
    const result = { verify: params.get("verify"), reset: params.get("reset") };
    if (location.search) history.replaceState({}, "", location.pathname);
    return result;
  });
  const [inviteToken, setInviteToken] = useState(sessionStorage.getItem("kinsplit-invite"));
  async function refreshGroups() {
    const [result, pending] = await Promise.all([
      api.listGroups(),
      api.request<{ invitations: Invitation[] }>("/invitations")
    ]);
    setGroups(result); setInvitations(pending.invitations);
    return result;
  }
  async function signedIn(nextUser: User) {
    setUser(nextUser); setError(""); setDemo(false);
    const next = await refreshGroups();
    setSelected(next[0]?.id ?? "");
  }
  async function refreshDetail() {
    if (selected && !demo) {
      const data = await api.request<GroupDetail>(`/groups/${selected}`);
      setDetail(data);
      setGroups(previous => previous.map(group => group.id === data.group.id ? {
        ...data.group, memberCount: data.members.filter(member => member.status !== "removed").length
      } : group));
    }
  }
  useEffect(() => {
    let active = true;
    Promise.all([api.request<User>("/me"), api.request<Config>("/config")])
      .then(async ([current, cfg]) => { if (active) { setConfig(cfg); await signedIn(current); } })
      .catch(error => {
        if (active && !(error instanceof ApiError && error.status === 401)) setError(error instanceof Error ? error.message : "Cannot reach the service.");
        api.request<Config>("/config").then(cfg => { if (active) setConfig(cfg); }).catch(error => { if (active) setError(error.message); });
      }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!selected || demo) return;
    let active = true;
    setDetail(null);
    const load = async () => {
      try {
        const data = await api.request<GroupDetail>(`/groups/${selected}`);
        if (active) { setDetail(data); setError(""); }
      } catch (error) { if (active) setError(error instanceof Error ? error.message : "Cannot refresh this trip."); }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [selected, demo]);
  function signOutLocally() {
    if (demo) { exitDemo(); return; }
    setUser(null); setDetail(null); setGroups([]); setSelected(""); setDemo(false); setModal(null);
    setInvitations([]); clearInvite();
  }
  async function action(run: () => Promise<void>) {
    setError("");
    try { await run(); } catch (error) {
      if (error instanceof ApiError && error.status === 401) signOutLocally();
      setError(error instanceof Error ? error.message : "Unable to complete this action.");
    }
  }
  function explore() {
    setDemo(true); setUser(demoUser); setDetail(demoDetail); setGroups([demoDetail.group]);
    setSelected(demoDetail.group.id); setError("");
  }
  function exitDemo() {
    setUser(null); setDetail(null); setGroups([]); setSelected(""); setDemo(false);
    setModal(null); setNotice(""); setError(""); setTab("Overview");
    setQuery(""); setTypeFilter("all"); setDateFilter("");
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function open(next: typeof modal) {
    if (demo && next !== "help" && next !== "support" && next !== "menu") {
      setNotice("This is a read-only sample. Exit the demo and create an account to save your own trip."); return;
    }
    if (!modal && document.activeElement instanceof HTMLElement) modalTrigger.current = document.activeElement;
    setShareUrl(""); setModal(next);
  }
  function clearInvite() { sessionStorage.removeItem("kinsplit-invite"); setInviteToken(null); }
  async function download(format: string) {
    const response = await fetch(`${apiUrl}/groups/${selected}/export/${format}`, { credentials: "include" });
    if (!response.ok) throw new Error((await response.json()).message);
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `KinSplit-report.${format}`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (loading) return <div className="loading"><Leaf /><p>Making room for good memories...</p></div>;
  if (!user) return <Auth initial={initial} error={error} invite={!!inviteToken} config={config} signedIn={signedIn} explore={explore} />;
  const owner = detail?.group.ownerId === user.id;
  const me = detail?.members.find(m => m.userId === user.id);
  const myBalance = detail?.ledger.balances.find(b => b.memberId === me?.id)?.net ?? 0;
  const names = new Map(detail?.members.map(m => [m.id, m.displayName]));
  const entries = detail?.entries.filter(e => `${e.description} ${e.category} ${e.kind}`.toLowerCase().includes(query.toLowerCase()) && (typeFilter === "all" || e.kind === typeFilter) && (!dateFilter || e.occurredOn === dateFilter)).slice().reverse() ?? [];
  const readOnly = demo || detail?.group.archived;
  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="KinSplit home"><span className="brand-mark"><Leaf size={24} /></span>kin<span>split</span><i /></a>
      <span className="sidebar-caption">YOUR LITTLE CORNER</span>
      <button className="nav-item selected" onClick={() => setTab("Overview")}><LayoutDashboard size={18} />My trips<span>{groups.length}</span></button>
      <div className="sidebar-heading"><span>SHARED ADVENTURES</span><button className="icon-button" onClick={() => open("trip")} aria-label="Create trip"><Plus size={16} /></button></div>
      <div className="group-links">{groups.map(g => <button key={g.id} className={`group-link ${selected === g.id ? "current" : ""}`} onClick={() => { setSelected(g.id); setTab("Overview"); }}><span className="trip-icon">{g.archived ? "✓" : "↗"}</span><span>{g.name}<small>{g.archived ? "Archived" : `${g.memberCount ?? ""} families`}</small></span></button>)}</div>
      <button className="text-button new-trip" onClick={() => open("trip")}><Plus size={16} />Create a new trip</button>
      <div className="sidebar-bottom">
        <div className="support-card"><Heart size={21} /><h4>Made for people.<br />Supported by people.</h4><p>Help keep KinSplit growing.</p><button onClick={() => open("support")}>Support the developer <ArrowUpRight size={14} /></button></div>
        <button className="nav-item" onClick={() => open("help")}><CircleHelp size={18} />A little help</button>
        {!demo && <button className="nav-item" onClick={() => open("account")}><Settings2 size={18} />Account & privacy</button>}
        <LegalLinks />
        <div className="profile"><span className="avatar">{initials(user.displayName)}</span><div><strong>{user.displayName}</strong><small>@{user.username}</small></div><button className="icon-button" aria-label={demo ? "Exit demo" : "Sign out"} onClick={() => void action(async () => {
          if (demo) { exitDemo(); return; }
          if (!demo) await api.request("/auth/logout", "POST");
          setUser(null); setDetail(null); setGroups([]); setSelected(""); setDemo(false);
        })}><LogOut size={17} /></button></div>
      </div>
    </aside>
    <main className="main-content">
      <header className="topbar"><span>Less math. More memories.</span><div>{demo ? <button className="button secondary demo-exit" onClick={exitDemo}><LogOut size={16} />Exit demo</button> : <><span className="status-dot" />Your shared space</>}<span className="mini-avatar">{initials(user.displayName)}</span><button className="icon-button mobile-menu-button" onClick={() => open("menu")} aria-label="Open navigation"><Menu size={20} /></button></div></header>
      <div className="workspace">
        {error && <div className="alert error" role="alert">{error}<button onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button></div>}
        {notice && <div className="alert" role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss notice"><X size={16} /></button></div>}
        {inviteToken && !demo && <div className="invite-banner"><div><strong>An adventure is waiting.</strong><p>Accept your invitation, or send a join request for creator approval.</p></div><button className="button primary" onClick={() => void action(async () => {
          const result = await api.request<{ message: string; groupId: string | null }>("/invites/accept", "POST", { token: inviteToken });
          clearInvite(); setNotice(result.message); await refreshGroups(); if (result.groupId) setSelected(result.groupId);
        })}>Accept invitation</button><button className="text-button" onClick={clearInvite}>Dismiss</button></div>}
        {invitations.map(invite => <div className="invite-banner" key={invite.id}><div><strong>You're invited to {invite.groupName}</strong><p>Your verified email matches this family's invitation.</p></div><button className="button primary" onClick={() => void action(async () => {
          const result = await api.request<{ groupId: string; message: string }>(`/invitations/${invite.id}/accept`, "POST", {});
          await refreshGroups(); setSelected(result.groupId); setNotice(result.message);
        })}>Join trip</button></div>)}
        {!selected ? <section className="welcome empty-state"><span className="hero-leaf"><Leaf size={36} /></span><span className="eyebrow">GOOD COMPANY. CLEAR BALANCES.</span><h1>Your next adventure<br />starts here.</h1><p>One trip, one shared ledger. Every family gets a fair share.</p><button className="button primary" onClick={() => open("trip")}><Plus size={18} />Create your first trip</button></section> : !detail ? <p className="loading-inline">Loading your trip...</p> : <>
          <div className="breadcrumb">My trips <ChevronRight size={14} /><span>{detail.group.name}</span></div>
          <section className="trip-heading"><div><span className="eyebrow">A SHARED ADVENTURE</span><h1>{detail.group.name}<span className="pill">{detail.group.archived ? "Archived" : "In good company"}</span></h1><p><Users size={15} />{detail.members.filter(m => m.status !== "removed").length} families<span className="separator">·</span>{detail.members.filter(m => m.status !== "removed").reduce((n, m) => n + m.familySize, 0)} people<span className="separator">·</span>INR</p></div><div className="heading-actions">{owner && !readOnly && <button className="button secondary" onClick={() => open("invite")}><Users size={16} />Invite people</button>}<button className="button primary" onClick={() => open("expense")} disabled={detail.group.archived}><Plus size={18} />Add expense</button></div></section>
          <section className="trip-cover" aria-label="Trip introduction"><div className="cover-art"><span className="sun" /><span className="hill hill-one" /><span className="hill hill-two" /><span className="hill hill-three" /><Leaf className="cover-leaf leaf-one" /><Leaf className="cover-leaf leaf-two" /></div><div className="cover-text"><span className="eyebrow">COLLECT MOMENTS, NOT IOUs</span><h2>Good trips.<br />Even better company.</h2><p>We'll keep the numbers in balance.</p></div><span className="cover-badge"><ShieldCheck size={15} />Every paise accounted for</span></section>
          <section className="stats-grid" aria-label="Trip totals">
            <Stat label="Total trip expenses" amount={detail.ledger.totalExpenses} icon={<Wallet size={18} />} note="After refunds. Advances not included." />
            <Stat label={myBalance >= 0 ? "You receive" : "You owe"} amount={Math.abs(myBalance)} icon={myBalance >= 0 ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />} note={myBalance === 0 ? "You're all square. A lovely feeling." : "Your family's net position, including advances."} accent />
            <Stat label="Advance money" amount={detail.ledger.advances} icon={<ArrowRight size={18} />} note={detail.ledger.pendingTransfers ? `${formatMoney(detail.ledger.pendingTransfers)} transfers awaiting confirmation.` : "Confirmed transfers. Never counted as spending."} />
          </section>
          <div className="tabs-row"><nav className="tabs" aria-label="Trip sections">{["Overview", "Activity", "Families", "Insights"].map(t => <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{t}</button>)}</nav><div className="export-menu"><Download size={15} /><label className="sr-only" htmlFor="export">Export report</label><select id="export" value="" disabled={demo} onChange={e => { if (e.target.value) void action(() => download(e.target.value)); }}><option value="">Export report</option><option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF (.pdf)</option><option value="docx">Word (.docx)</option></select></div></div>
          {(tab === "Overview" || tab === "Activity") && <div className={`content-grid ${tab === "Activity" ? "single" : ""}`}>
            <section className="panel activity-panel"><div className="panel-title"><div><h2>{tab === "Overview" ? "The trip, so far" : "Every little detail"}</h2><p>A clear trail of what went where.</p></div><button className="text-button" disabled={detail.group.archived} onClick={() => open("transfer")}>Record transfer <Plus size={15} /></button></div>
              <div className="filters"><label className="search-field"><Search size={16} /><input aria-label="Search transactions" placeholder="Find an expense or transfer" value={query} onChange={e => setQuery(e.target.value)} /></label><select aria-label="Transaction type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}><option value="all">All activity</option><option value="expense">Expenses</option><option value="advance">Advances</option><option value="settlement">Settlements</option><option value="refund">Refunds</option></select>{tab === "Activity" && <input type="date" aria-label="Filter by date" value={dateFilter} onChange={e => setDateFilter(e.target.value)} />}</div>
              {!entries.length && <div className="empty-small"><Wallet /><h3>A fresh page.</h3><p>{query || typeFilter !== "all" ? "No records match these filters." : "Add the first expense, or record an advance."}</p></div>}
              {entries.slice(0, tab === "Overview" ? 5 : undefined).map(entry => <EntryRow key={entry.id} entry={entry} names={names} members={detail.members} user={user} owner={!!owner} readOnly={!!readOnly}
                confirm={() => action(async () => { await api.request(`/groups/${selected}/entries/${entry.id}/confirm`, "POST", {}); await refreshDetail(); })}
                refund={async data => { await api.request(`/groups/${selected}/entries`, "POST", { id: crypto.randomUUID(), kind: "refund", originalId: entry.id, description: value(data, "description"), amount: parseMoney(value(data, "amount")), occurredOn: value(data, "date") }); await refreshDetail(); }}
                reverse={async data => { await api.request(`/groups/${selected}/entries/${entry.id}/void`, "POST", { reason: value(data, "reason") }); await refreshDetail(); }} />)}
              {tab === "Overview" && entries.length > 5 && <button className="view-all" onClick={() => setTab("Activity")}>View all activity <ArrowRight size={15} /></button>}
            </section>
            {tab === "Overview" && <aside className="right-column"><section className="panel balances-panel"><div className="panel-title"><div><h2>A fair share</h2><p>Where every family stands.</p></div><Users size={18} /></div>{detail.members.map((m, i) => {
              const balance = detail.ledger.balances.find(b => b.memberId === m.id)!;
              return <div className="balance-row" key={m.id}><span className={`avatar tone-${i % 4}`}>{initials(m.displayName)}</span><div><strong>{m.displayName}{m.id === me?.id && <small className="you-tag">you</small>}</strong><small>{m.familySize} {m.familySize === 1 ? "person" : "people"}{m.status !== "active" ? ` · ${m.status}` : ""}</small></div><div className={`balance-amount ${balance.net >= 0 ? "positive" : "negative"}`}><strong>{formatMoney(Math.abs(balance.net))}</strong><small>{balance.net > 0 ? "gets back" : balance.net < 0 ? "owes" : "all square"}</small></div></div>;
            })}<div className="quiet-note"><ShieldCheck size={15} />Advances are already included in balances.</div></section><section className="tip-card"><span className="tip-icon"><Leaf size={21} /></span><span className="eyebrow">BUILT A LITTLE DIFFERENT</span><h3>Families aren't always<br />equal-sized.</h3><p>Your default split follows family size. Two kids don't need tickets? Adjust just that expense. The rest stays exactly as it was.</p></section></aside>}
          </div>}
          {tab === "Families" && <section className="panel"><div className="panel-title"><div><h2>The people make the trip.</h2><p>Future splits follow family size. Past records never change.</p></div>{owner && !readOnly && <button className="button primary" onClick={() => open("family")}><Plus size={16} />Add family</button>}</div>{detail.members.map(m => <div className="family-row" key={m.id}><span className="avatar">{initials(m.displayName)}</span><div className="grow"><strong>{m.displayName}</strong><small>{m.email || m.phone || "Joined by link"} · {m.status}{m.phone ? " · Phone unverified" : ""}</small></div>{owner && !readOnly ? <><Form className="inline-form" label="Update" onSubmit={async data => {
              await api.request(`/groups/${selected}/members/${m.id}`, "PATCH", { familySize: number(data, "familySize") }); await refreshDetail();
            }}><Field label="People"><input name="familySize" type="number" min="1" max="1000" defaultValue={m.familySize} required /></Field></Form>{m.userId !== user.id && <button className="text-button" onClick={() => void action(async () => {
              if (m.status !== "removed" && !window.confirm(`Remove ${m.displayName}'s access? Historical records and debts will remain.`)) return;
              await api.request(`/groups/${selected}/members/${m.id}`, "PATCH", { status: m.status === "removed" ? "active" : "removed" }); await refreshDetail();
            })}>{m.status === "removed" && m.userId ? "Restore" : m.status !== "removed" ? "Remove" : ""}</button>}</> : <span>{m.familySize} people</span>}</div>)}
            {owner && detail.requests.length > 0 && <><h3 className="section-heading">Waiting to join</h3>{detail.requests.map(r => <div className="join-request" key={r.id}><h4>{r.displayName}</h4><p>{r.email}</p><Form label="Approve family" onSubmit={async data => { await api.request(`/groups/${selected}/requests/${r.id}`, "POST", { approve: true, familySize: number(data, "familySize"), ...(value(data, "memberId") ? { memberId: value(data, "memberId") } : {}) }); await refreshDetail(); }}><Field label="People represented"><input type="number" name="familySize" min="1" max="1000" defaultValue="1" required /></Field><Field label="Link to an existing family (optional)"><select name="memberId"><option value="">Use invitation target or create a new family</option>{detail.members.filter(m => m.status === "pending").map(m => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select></Field></Form><button className="text-button" onClick={() => void action(async () => { await api.request(`/groups/${selected}/requests/${r.id}`, "POST", { approve: false }); await refreshDetail(); })}>Decline request</button></div>)}</>}
          </section>}
          {tab === "Insights" && <div className="content-grid"><section className="panel"><div className="panel-title"><div><h2>Spend on what matters.</h2><p>Net expense breakdown. Transfers stay out.</p></div></div>{Object.entries(detail.ledger.categories).map(([category, amount]) => <div className="category-row" key={category}><div><strong>{category}</strong><span>{formatMoney(amount)}</span></div><div className="bar-track"><span style={{ width: `${detail.ledger.totalExpenses > 0 ? amount / detail.ledger.totalExpenses * 100 : 0}%` }} /></div></div>)}{detail.group.budget && <div className="budget"><h3>Your trip budget</h3><strong>{formatMoney(detail.group.budget - detail.ledger.totalExpenses)} {detail.group.budget >= detail.ledger.totalExpenses ? "remaining" : "(over budget)"}</strong><p>{formatMoney(detail.ledger.totalExpenses)} of {formatMoney(detail.group.budget)}</p></div>}<h3 className="section-heading">Suggested settlements</h3><p className="muted">Fewer transfers, same balances. Suggestions do not move money.</p>{detail.ledger.settlements.map((s, i) => <div className="settlement-row" key={i}><span>{names.get(s.fromId)} <ArrowRight size={14} /> {names.get(s.toId)}</span><strong>{formatMoney(s.amount)}</strong></div>)}{!detail.ledger.settlements.length && <p>Everyone is all square.</p>}</section><section className="panel"><h2>Nothing disappears.</h2><p className="muted">An open history of changes to this trip.</p><div className="audit-list">{detail.audit.slice().reverse().map(a => <details key={a.id}><summary><strong>{a.action.replaceAll(".", " ")}</strong><small>{a.actorName} · {new Date(a.createdAt).toLocaleString()}</small></summary><pre>{JSON.stringify(a.detail, null, 2)}</pre></details>)}</div>{owner && !demo && <button className="button secondary" onClick={() => void action(async () => { await api.request(`/groups/${selected}`, "PATCH", { archived: !detail.group.archived }); await refreshDetail(); await refreshGroups(); })}><Settings2 size={16} />{detail.group.archived ? "Reopen trip" : "Archive trip"}</button>}</section></div>}
          <footer className="page-footer"><span><Leaf size={14} />A little clarity goes a long way.</span><span>{demo ? "Sample data · no payments are moved" : "INR only · refreshes every 15 seconds"}</span></footer>
        </>}
      </div>
    </main>
    {modal === "trip" && <Modal title="Make room for a new adventure." close={() => setModal(null)}><Form label="Create trip" onSubmit={async data => {
      const result = await api.request<{ id: string }>("/groups", "POST", { name: value(data, "name"), familySize: number(data, "familySize"), budget: value(data, "budget") ? parseMoney(value(data, "budget")) : null });
      await refreshGroups(); setSelected(result.id); setTab("Overview"); setModal(null);
    }}><Field label="Trip name"><input name="name" placeholder="Bali Trip 2026" maxLength={100} required autoFocus /></Field><div className="form-grid"><Field label="People in your family"><input name="familySize" type="number" defaultValue="1" min="1" max="1000" required /></Field><Field label="Budget in INR (optional)"><input name="budget" inputMode="decimal" placeholder="100000.00" /></Field></div><p className="muted">You are the creator. Only you can invite, remove, or assign family sizes.</p></Form></Modal>}
    {modal === "expense" && detail && <Modal title="What did you spend on?" close={() => setModal(null)}><ExpenseForm members={detail.members} me={me} save={async body => { await api.request(`/groups/${selected}/entries`, "POST", body); await refreshDetail(); setModal(null); }} /></Modal>}
    {modal === "transfer" && detail && <Modal title="Money moved, not spent." close={() => setModal(null)}><Form label="Record transfer" onSubmit={async data => {
      await api.request(`/groups/${selected}/entries`, "POST", { id: crypto.randomUUID(), kind: value(data, "kind"), description: value(data, "description"), amount: parseMoney(value(data, "amount")), occurredOn: value(data, "date"), fromId: value(data, "fromId"), toId: value(data, "toId") });
      await refreshDetail(); setModal(null);
    }}><Field label="Type"><select name="kind"><option value="advance">Advance for the trip</option><option value="settlement">Settle a balance</option></select></Field><Field label="Description"><input name="description" placeholder="Advance for bookings" maxLength={100} required /></Field><div className="form-grid"><Field label="From"><MemberSelect name="fromId" members={detail.members} defaultValue={me?.id} /></Field><Field label="To"><MemberSelect name="toId" members={detail.members} /></Field><Field label="Amount in INR"><input name="amount" inputMode="decimal" required /></Field><Field label="Date"><input name="date" type="date" defaultValue={today()} required /></Field></div><p className="alert">The recipient must confirm receipt before balances change. When you record money received by your own family, it is confirmed immediately. Transfers never increase trip expenses.</p></Form></Modal>}
    {modal === "family" && <Modal title="Good company starts here." close={() => setModal(null)}>{shareUrl ? <Share url={shareUrl} /> : <Form label="Add family" onSubmit={async data => {
      const result = await api.request<{ url: string }>(`/groups/${selected}/members`, "POST", { displayName: value(data, "displayName"), familySize: number(data, "familySize"), ...(value(data, "email") ? { email: value(data, "email") } : {}), ...(value(data, "phone") ? { phone: value(data, "phone") } : {}), sendInvite: data.get("sendInvite") === "on" });
      await refreshDetail(); setShareUrl(result.url);
    }}><Field label="Family / display name"><input name="displayName" maxLength={100} required /></Field><Field label="People represented"><input name="familySize" type="number" min="1" max="1000" defaultValue="1" required /></Field><Field label="Email (recommended)"><input name="email" type="email" /></Field><Field label="Phone (optional, not verified)"><input name="phone" type="tel" placeholder="+919876543210" /></Field><label className="checkbox"><input type="checkbox" name="sendInvite" />Email the invitation directly</label><p className="muted">Provide email or phone. Phone-only claims need your approval. You can record expenses for a pending family now.</p></Form>}</Modal>}
    {modal === "invite" && <Modal title="Bring everyone together." close={() => setModal(null)}>{shareUrl ? <Share url={shareUrl} /> : <><p className="muted">A private link, valid for seven days. Link joiners need your approval and assigned family size.</p><Form label="Create invite link" onSubmit={async data => { const result = await api.request<{ url: string }>(`/groups/${selected}/invites`, "POST", { revokePrevious: data.get("revoke") === "on" }); setShareUrl(result.url); }}><label className="checkbox"><input name="revoke" type="checkbox" />Revoke previous general invite links</label></Form><button className="text-button" onClick={() => setModal("family")}>Invite a specific family instead <ArrowRight size={14} /></button></>}</Modal>}
    {modal === "support" && <Modal title="A little support goes a long way." close={() => setModal(null)}><Support api={api} enabled={config.supportEnabled && !demo} /></Modal>}
    {modal === "account" && <Modal title="Your account. Your choice." close={() => setModal(null)}><p className="muted">Signed in as {user.email}</p><LegalLinks /><h3>Delete account</h3><p className="muted">{deletionNotice}</p><Form label="Permanently delete my account" onSubmit={async data => {
      await api.request("/account/delete", "POST", { password: String(data.get("password")), confirmation: value(data, "confirmation") });
      signOutLocally();
    }}><Field label="Current password"><input name="password" type="password" autoComplete="current-password" required /></Field><Field label="Type DELETE to confirm"><input name="confirmation" pattern="DELETE" required autoComplete="off" /></Field></Form><a className="text-button" href="/delete-account">Or request deletion by verified email</a></Modal>}
    {modal === "help" && <Modal title="A little clarity." close={() => setModal(null)}><div className="help-content"><h3>Families, not just individuals</h3><p>Each membership represents a family. Expense weights default to family size, but you can override them for one purchase without rewriting history.</p><h3>Advances aren't expenses</h3><p>Money sent between families changes balances after recipient confirmation. It is never counted as spending. An unused advance can mean the recipient owes money back.</p><h3>Clear, lasting records</h3><p>Record refunds against their original expenses. To correct a mistake, reverse the record with a reason and add its replacement. Removal preserves a family's historical shares and debts.</p><h3>Your data</h3><p>Trip members can see trip records and contact details. Do not enter sensitive banking information. This app tracks expenses; it does not transfer settlement money or verify external payments.</p></div></Modal>}
    {modal === "menu" && <Modal title="Your shared space." close={() => setModal(null)}><nav className="mobile-navigation" aria-label="Mobile navigation">{groups.map(g => <button className="group-link" key={g.id} onClick={() => { setSelected(g.id); setTab("Overview"); setModal(null); }}><Users size={18} /><span>{g.name}<small>{g.archived ? "Archived" : "Open trip"}</small></span><ChevronRight size={16} /></button>)}<button className="button primary" onClick={() => open("trip")}><Plus size={16} />Create new trip</button><button className="button secondary" onClick={() => open("support")}><Heart size={16} />Support the developer</button><button className="button secondary" onClick={() => open("help")}><CircleHelp size={16} />A little help</button>{!demo && <button className="button secondary" onClick={() => open("account")}><Settings2 size={16} />Account & privacy</button>}<LegalLinks /><button className="text-button" onClick={() => void action(async () => { if (!demo) await api.request("/auth/logout", "POST"); signOutLocally(); })}><LogOut size={16} />{demo ? "Exit demo" : "Sign out"}</button></nav></Modal>}
  </div>;
}

function Stat({ label, amount, note, icon, accent = false }: { label: string; amount: number; note: string; icon: ReactNode; accent?: boolean }) {
  return <article className={`stat-card ${accent ? "accent" : ""}`}><div><span>{label}</span><span className="stat-icon">{icon}</span></div><strong>{formatMoney(amount)}</strong><p>{note}</p></article>;
}
function MemberSelect({ name, members, defaultValue }: { name: string; members: Member[]; defaultValue?: string }) {
  return <select name={name} defaultValue={defaultValue} required>{members.filter(m => m.status !== "removed" && m.familySize > 0).map(m => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>;
}
function Share({ url }: { url: string }) {
  const [status, setStatus] = useState("");
  async function share(copy: boolean) {
    try {
      if (!copy && navigator.share) await navigator.share({ title: "Join my KinSplit trip", url });
      else { await navigator.clipboard.writeText(url); setStatus("Invitation link copied."); }
    } catch (error) { setStatus(error instanceof Error ? error.message : "Sharing failed. Select and copy the link manually."); }
  }
  return <div className="share-content"><span className="success-icon"><Check /></span><h3>You're one link away.</h3><p>Share privately. Anyone holding this link can request access.</p><input aria-label="Invitation link" readOnly value={url} onFocus={e => e.currentTarget.select()} /><div className="heading-actions"><button className="button primary" onClick={() => void share(true)}>Copy link</button><button className="button secondary" onClick={() => void share(false)}>Share via device</button></div>{status && <p role="status">{status}</p>}</div>;
}
function ExpenseForm({ members, me, save }: { members: Member[]; me?: Member; save: (body: unknown) => Promise<void> }) {
  const eligible = members.filter(m => m.status !== "removed" && m.familySize > 0);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<SplitMode>("weighted");
  const [parts, setParts] = useState<Record<string, string>>(Object.fromEntries(eligible.map(m => [m.id, String(m.familySize)])));
  const [included, setIncluded] = useState(eligible.map(m => m.id));
  const [payers, setPayers] = useState([me?.id ?? eligible[0]?.id ?? ""]);
  const [payerValues, setPayerValues] = useState<Record<string, string>>({});
  let preview: { memberId: string; amount: number }[] = [], previewError = "";
  let split: SplitInput | undefined;
  try {
    split = { mode, parts: included.map(memberId => ({
      memberId, value: parseShareValue(mode, parts[memberId] ?? "")
    })) };
    if (amount) preview = splitExpense(parseMoney(amount), split);
  } catch (error) { previewError = error instanceof Error ? error.message : "Invalid shares."; }
  function changeMode(next: SplitMode) {
    setMode(next); setParts(Object.fromEntries(eligible.map(m => [m.id, next === "weighted" ? String(m.familySize) : next === "equal" ? "1" : ""])));
  }
  return <Form label="Add expense" onSubmit={async data => {
    if (!split || previewError || !preview.length) throw new Error(previewError || "Enter the amount and valid participant shares.");
    if (!payers.length) throw new Error("Choose at least one payer.");
    const total = parseMoney(amount);
    await save({ id: crypto.randomUUID(), kind: "expense", description: value(data, "description"), amount: total,
      category: value(data, "category"), occurredOn: value(data, "date"), split,
      paid: payers.map(memberId => ({ memberId, amount: payers.length === 1 ? total : parseMoney(payerValues[memberId] || "") })) });
  }}><Field label="What was it for?"><input name="description" placeholder="Flights to Bali" maxLength={100} required autoFocus /></Field><div className="form-grid"><Field label="Amount in INR"><input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="10000.00" required /></Field><Field label="Category"><select name="category">{["Travel", "Stay", "Food", "Activities", "Shopping", "Other"].map(c => <option key={c}>{c}</option>)}</select></Field><Field label="Date"><input name="date" type="date" defaultValue={today()} required /></Field><Field label="Split method"><select value={mode} onChange={e => changeMode(e.target.value as SplitMode)}><option value="weighted">By people / weights</option><option value="equal">Equally per family</option><option value="percentage">By percentage</option><option value="exact">Exact INR amounts</option></select></Field></div>
    <h3 className="form-section-title">Who paid?</h3><p className="muted">Choose one or more payers. Multiple payer amounts must total the expense.</p>{eligible.map(m => <div className="split-row" key={m.id}><label className="checkbox"><input type="checkbox" checked={payers.includes(m.id)} onChange={e => setPayers(e.target.checked ? [...payers, m.id] : payers.filter(id => id !== m.id))} />{m.displayName}</label>{payers.includes(m.id) && payers.length > 1 && <input aria-label={`${m.displayName} paid INR`} inputMode="decimal" placeholder="INR paid" value={payerValues[m.id] ?? ""} onChange={e => setPayerValues({ ...payerValues, [m.id]: e.target.value })} required />}</div>)}
    <h3 className="form-section-title">Who's sharing this?</h3><p className="muted">Changes here apply only to this expense. {mode === "percentage" ? "Percentages must total 100." : mode === "weighted" ? "Use whole-number weights, including zero for no share." : ""}</p>
    {eligible.map(m => <div className="split-row" key={m.id}><label className="checkbox"><input type="checkbox" checked={included.includes(m.id)} onChange={e => setIncluded(e.target.checked ? [...included, m.id] : included.filter(id => id !== m.id))} />{m.displayName}<small>{m.familySize} people</small></label>{included.includes(m.id) && <><input aria-label={`${m.displayName} ${mode === "exact" ? "INR share" : mode === "percentage" ? "percentage" : "weight"}`} type="number" step={mode === "percentage" || mode === "exact" ? "0.01" : "1"} min="0" disabled={mode === "equal"} value={parts[m.id] ?? ""} onChange={e => setParts({ ...parts, [m.id]: e.target.value })} /><strong>{formatMoney(preview.find(p => p.memberId === m.id)?.amount ?? 0)}</strong></>}</div>)}
    {previewError && amount && <p className="alert error" role="status">{previewError}</p>}
    <div className="preview-note"><ShieldCheck size={17} /><span>Exact to the paise. Preview totals {formatMoney(preview.reduce((sum, p) => sum + p.amount, 0))}.</span></div>
  </Form>;
}
function EntryRow({ entry, names, members, user, owner, readOnly, confirm, refund, reverse }: {
  entry: Entry; names: Map<string, string>; members: Member[]; user: User; owner: boolean; readOnly: boolean;
  confirm: () => Promise<void>; refund: (data: FormData) => Promise<void>; reverse: (data: FormData) => Promise<void>;
}) {
  const [operation, setOperation] = useState<"refund" | "reverse" | null>(null);
  const icon = entry.kind === "advance" || entry.kind === "settlement" ? <ArrowRight size={18} /> : entry.category === "Food" ? <Heart size={17} /> : entry.category === "Stay" ? <Leaf size={18} /> : <Wallet size={18} />;
  return <details className={`entry ${entry.voided ? "voided" : ""}`}><summary><span className={`entry-icon category-${entry.category.toLowerCase()}`}>{icon}</span><span className="entry-main"><strong>{entry.description}</strong><small>{entry.kind === "expense" ? `Paid by ${entry.paid.map(p => names.get(p.memberId)).join(", ")}` : entry.kind === "refund" ? "Refund of an expense" : `${names.get(entry.fromId ?? "")} → ${names.get(entry.toId ?? "")}`}<span className="separator">·</span>{new Date(`${entry.occurredOn}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</small></span><span className="entry-amount"><strong>{formatMoney(entry.amount)}</strong><small className={entry.kind !== "expense" ? "teal-text" : ""}>{entry.voided ? "Voided" : !entry.confirmed ? "Awaiting receipt" : entry.kind === "expense" ? entry.category : entry.kind === "advance" ? "Advance · not expense" : entry.kind}</small></span><ChevronRight size={15} /></summary><div className="entry-details"><p>{entry.kind === "advance" || entry.kind === "settlement" ? "A money transfer between families. It does not increase trip spending." : "The allocations below are saved with this transaction and do not change when family sizes change."}</p>{entry.paid.map(p => <div className="detail-line" key={p.memberId}><span>{entry.kind === "refund" ? "Refund received" : "Paid"} · {names.get(p.memberId)}</span><strong>{formatMoney(p.amount)}</strong></div>)}{entry.shares.map(p => <div className="detail-line" key={p.memberId}><span>Share · {names.get(p.memberId)}</span><strong>{formatMoney(p.amount)}</strong></div>)}
    {!readOnly && !entry.voided && <div className="entry-actions">{!entry.confirmed && members.find(m => m.id === entry.toId)?.userId === user.id && <button className="button primary" onClick={() => void confirm()}><Check size={16} />Confirm receipt</button>}{entry.kind === "expense" && <button className="text-button" onClick={() => setOperation("refund")}>Record refund</button>}{(entry.createdBy === user.id || owner) && <button className="text-button" onClick={() => setOperation("reverse")}>Reverse with reason</button>}</div>}
    {operation === "refund" && <Form label="Record refund" onSubmit={async data => { await refund(data); setOperation(null); }}><Field label="Refund description"><input name="description" maxLength={100} defaultValue={`Refund: ${entry.description}`.slice(0, 100)} required /></Field><div className="form-grid"><Field label="Amount in INR"><input name="amount" inputMode="decimal" required /></Field><Field label="Date"><input name="date" type="date" defaultValue={today()} required /></Field></div><p className="muted">Returned money and shares follow the remaining original allocations.</p></Form>}
    {operation === "reverse" && <Form label="Reverse record" onSubmit={async data => { await reverse(data); setOperation(null); }}><Field label="Reason (retained in history)"><input name="reason" minLength={3} maxLength={300} required /></Field></Form>}
    {operation && <button className="text-button" onClick={() => setOperation(null)}>Cancel</button>}
  </div></details>;
}

function Auth({ initial, error, invite, config, signedIn, explore }: {
  initial: { verify: string | null; reset: string | null }; error: string; invite: boolean; config: Config;
  signedIn: (user: User) => Promise<void>; explore: () => void;
}) {
  const [mode, setMode] = useState(initial.reset ? "reset" : initial.verify ? "verify" : "login");
  const [message, setMessage] = useState("");
  return <main className="auth-shell"><section className="auth-story"><a href="/" className="brand"><span className="brand-mark"><Leaf size={25} /></span>kin<span>split</span><i /></a><div><span className="eyebrow">SHARED MOMENTS. FAIR SHARES.</span><h1>Good company.<br />Not complicated<br /><em>calculations.</em></h1><p>For the big trips, the little dinners, and every family in between. A thoughtful space to share expenses, without the awkward math.</p><button className="button secondary" onClick={explore}>Explore a sample trip <ArrowRight size={17} /></button></div><div className="auth-promises"><span><Users size={17} />Family-sized fairness</span><span><ShieldCheck size={17} />Every paise in its place</span></div><div className="auth-orbit"><Leaf /></div></section><section className="auth-panel"><div className="auth-card"><span className="eyebrow">{invite ? "YOU'RE INVITED" : "YOUR NEXT SHARED ADVENTURE"}</span><h2>{mode === "register" ? "Make yourself at home." : mode === "forgot" ? "Let's get you back in." : mode === "reset" ? "A fresh start." : mode === "verify" ? "One last little step." : "Welcome back."}</h2><p className="muted">{invite ? "Sign in or create an account, then accept your private trip invitation." : "Less keeping score. More being together."}</p>{error && <p className="alert error" role="alert">{error}</p>}{message && <p className="alert" role="status">{message}</p>}
    <Form label={mode === "register" ? "Create account" : mode === "forgot" ? "Send reset link" : mode === "reset" ? "Set new password" : mode === "verify" ? "Verify my email" : "Sign in"} onSubmit={async data => {
      if (mode === "login") {
        const result = await api.request<{ user: User }>("/auth/login", "POST", { email: value(data, "email"), password: String(data.get("password")), client: "web" });
        await signedIn(result.user);
      } else if (mode === "register") {
        const result = await api.request<{ message: string }>("/auth/register", "POST", { email: value(data, "email"), password: String(data.get("password")), displayName: value(data, "displayName"), ...(value(data, "username") ? { username: value(data, "username") } : {}), ...(value(data, "phone") ? { phone: value(data, "phone") } : {}) });
        setMessage(result.message); setMode("login");
      } else if (mode === "verify") {
        const result = await api.request<{ message: string }>("/auth/verify", "POST", { token: initial.verify });
        setMessage(result.message); setMode("login");
      } else if (mode === "reset") {
        const result = await api.request<{ message: string }>("/auth/reset", "POST", { token: initial.reset, password: String(data.get("password")) });
        setMessage(result.message); setMode("login");
      } else {
        const result = await api.request<{ message: string }>("/auth/forgot", "POST", { email: value(data, "email") }); setMessage(result.message);
      }
    }}>
      {mode === "register" && <Field label="Display name"><input name="displayName" autoComplete="name" maxLength={100} required /></Field>}
      {!["reset", "verify"].includes(mode) && <Field label="Email address"><input name="email" type="email" autoComplete="email" maxLength={254} placeholder="you@example.com" required /></Field>}
      {["login", "register", "reset"].includes(mode) && <Field label="Password"><input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={12} maxLength={128} placeholder="At least 12 characters" required /></Field>}
      {mode === "register" && <><Field label="Username (optional, generated if blank)"><input name="username" pattern="[a-z0-9_]{3,30}" minLength={3} maxLength={30} autoComplete="username" placeholder="san_travels" /></Field><Field label="Phone (optional, unverified)"><input name="phone" type="tel" placeholder="+919876543210" pattern="\+91[6-9][0-9]{9}" /></Field><p className="muted">Your email must be verified before sign-in. Trip members can see your trip records and contact information. We never use an unverified phone to grant account access.</p></>}
      {mode === "verify" && <p>Your email link expires in 30 minutes. Confirm to finish creating your account.</p>}
    </Form>
    <div className="auth-links">{mode === "login" ? <><button onClick={() => { setMode("register"); setMessage(""); }}>New here? Create an account <ArrowRight size={14} /></button><button onClick={() => { setMode("forgot"); setMessage(""); }}>Forgot password?</button></> : <button onClick={() => { setMode("login"); setMessage(""); }}><ArrowLeft size={14} />Back to sign in</button>}</div>
    {invite && <div className="auth-links"><a className="text-button" href={`kinsplit://join?invite=${sessionStorage.getItem("kinsplit-invite")}`}>Open in the installed Android app <ArrowUpRight size={16} /></a>{config.playStoreUrl && <a className="button secondary" href={config.playStoreUrl} target="_blank" rel="noopener noreferrer">Get the Android app <ArrowUpRight size={16} /></a>}<span className="muted">Or continue in your browser above.</span></div>}
    <div className="auth-security"><ShieldCheck size={15} />No bank account needed. No money moved.</div><LegalLinks /></div></section></main>;
}
