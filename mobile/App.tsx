import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState, BackHandler, Linking, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, View, useColorScheme, ActivityIndicator } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { ApiClient, ApiError } from "@kinsplit/shared/api";
import { formatMoney, parseMoney, parseShareValue, splitExpense, type Group, type GroupDetail, type Member, type SplitMode, type User } from "@kinsplit/shared";
import { clearStorage, readCache, readToken, saveCache, saveToken } from "./src/storage";
import { deletionNotice, supportEmail } from "@kinsplit/shared/privacy";

const apiUrl = process.env.EXPO_PUBLIC_API_URL || "http://10.0.2.2:3001";
const webUrl = process.env.EXPO_PUBLIC_WEB_URL || "http://localhost:5173";
// SECURITY_NOTE: only the explicitly marked CI build may use these exact emulator-only fixture origins.
const nativeFixture = process.env.EXPO_PUBLIC_NATIVE_TEST === "true" && apiUrl === "http://10.0.2.2:3101" && webUrl === "http://10.0.2.2:4173";
if (!__DEV__ && !nativeFixture && (!apiUrl.startsWith("https://") || !webUrl.startsWith("https://"))) {
  throw new Error("Release builds require HTTPS API and website URLs.");
}
const api = new ApiClient(apiUrl);
const date = () => new Date().toISOString().slice(0, 10);
type Screen = "home" | "group" | "trip" | "expense" | "transfer" | "family" | "register" | "forgot" | "account";

export default function App() {
  return <SafeAreaProvider><MobileApp /></SafeAreaProvider>;
}
function MobileApp() {
  const dark = useColorScheme() === "dark";
  const [user, setUser] = useState<User | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [screen, setScreen] = useState<Screen>("home");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [offline, setOffline] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [token, setToken] = useState("");
  const [invite, setInvite] = useState("");
  const [invitations, setInvitations] = useState<{ id: string; groupName: string }[]>([]);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [tab, setTab] = useState("Activity");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [expandedEntry, setExpandedEntry] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [screen]);
  const color = dark ? { bg: "#17241d", surface: "#203128", text: "#e1eadd", muted: "#a2b39a", line: "#364b39" } : { bg: "#f7f9f4", surface: "#ffffff", text: "#253f34", muted: "#7b8c72", line: "#e1e9db" };
  const current = (key: string, fallback = "") => fields[key] ?? fallback;
  const update = (key: string, val: string) => setFields(f => ({ ...f, [key]: val }));
  function go(next: Screen) { setScreen(next); setFields({}); setError(""); setMessage(""); }
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (screen === "home") return false;
      go(["expense", "transfer", "family"].includes(screen) ? "group" : "home");
      return true;
    });
    return () => subscription.remove();
  }, [screen]);
  function input(key: string, label: string, options: { secret?: boolean; numeric?: boolean; fallback?: string; placeholder?: string } = {}) {
    return <View style={s.field} key={key}><Text style={[s.label, { color: color.muted }]}>{label}</Text><TextInput
      testID={key} accessibilityLabel={label} style={[s.input, { color: color.text, borderColor: color.line, backgroundColor: color.surface }]}
      value={current(key, options.fallback)} onChangeText={text => update(key, text)}
      secureTextEntry={options.secret} keyboardType={options.numeric ? "decimal-pad" : key === "email" ? "email-address" : "default"}
      autoCapitalize={key === "email" || key === "username" || options.secret ? "none" : "sentences"}
      autoCorrect={!options.secret && key !== "email" && key !== "username"} placeholder={options.placeholder} placeholderTextColor={color.muted}
    /></View>;
  }
  function button(label: string, action: () => void, secondary = false, disabled = false) {
    return <Pressable accessibilityRole="button" disabled={busy || disabled} style={({ pressed }) => [s.button, secondary && { backgroundColor: color.surface, borderWidth: 1, borderColor: color.line }, (busy || disabled) && { opacity: .45 }, pressed && { opacity: .7 }]} onPress={action}><Text style={[s.buttonText, secondary && { color: color.text }]}>{label}</Text></Pressable>;
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try { await work(); }
    catch (error) {
      let message = error instanceof Error ? error.message : "Unable to complete this request.";
      if (error instanceof ApiError && error.status === 401) {
        api.setToken(); setToken(""); setUser(null); setDetail(null); setGroups([]);
        try { await clearStorage(); }
        catch (cleanupError) { message += ` Local storage cleanup also failed: ${cleanupError instanceof Error ? cleanupError.message : "Storage unavailable."}`; }
      }
      setError(message);
    } finally { setBusy(false); }
  }
  async function refresh(currentUser: User, selectedId?: string) {
    const [result, pending] = await Promise.all([
      api.listGroups(),
      api.request<{ invitations: { id: string; groupName: string }[] }>("/invitations")
    ]);
    const nextDetail = selectedId ? await api.request<GroupDetail>(`/groups/${selectedId}`) : null;
    const saved = new Date().toISOString();
    setUser(currentUser); setGroups(result); setInvitations(pending.invitations); setDetail(nextDetail);
    setOffline(false); setSavedAt(saved);
    try { await saveCache({ user: currentUser, groups: result, detail: nextDetail, savedAt: saved }); }
    catch (error) { setError(`Online data loaded, but offline storage failed: ${error instanceof Error ? error.message : "Storage unavailable."}`); }
  }
  useEffect(() => {
    let active = true;
    async function start() {
      try {
        const stored = await readToken();
        if (!stored) return;
        api.setToken(stored); setToken(stored);
        try {
          const currentUser = await api.request<User>("/me");
          if (active) await refresh(currentUser);
        } catch (error) {
          if (error instanceof ApiError) {
            if (error.status === 401) { await clearStorage(); api.setToken(); setToken(""); }
            throw error;
          }
          const cache = await readCache();
          if (!cache) throw error;
          if (active) {
            setUser(cache.user); setGroups(cache.groups); setDetail(cache.detail);
            setSavedAt(cache.savedAt); setOffline(true); setScreen(cache.detail ? "group" : "home");
            setMessage("Cannot reach the server. Showing encrypted, read-only saved data.");
          }
        }
      } catch (error) { if (active) setError(error instanceof Error ? error.message : "Unable to open KinSplit."); }
      finally { if (active) setBusy(false); }
    }
    const receive = ({ url }: { url: string }) => {
      const match = url.match(/[?&]invite=([A-Za-z0-9_-]{43})(?:&|$)/);
      if (match) setInvite(match[1]);
    };
    Linking.getInitialURL().then(url => { if (url) receive({ url }); }).catch(error => { if (active) setError(error.message); });
    const listener = Linking.addEventListener("url", receive);
    void start();
    return () => { active = false; listener.remove(); };
  }, []);
  useEffect(() => {
    if (!user || offline || screen !== "group" || !detail) return;
    const timer = setInterval(() => { if (!busy && AppState.currentState === "active") void run(() => refresh(user, detail.group.id)); }, 15000);
    return () => clearInterval(timer);
  }, [user?.id, detail?.group.id, offline, screen, busy]);
  const owner = detail?.group.ownerId === user?.id;
  const me = detail?.members.find(m => m.userId === user?.id);
  const names = new Map(detail?.members.map(m => [m.id, m.displayName]));
  const eligible = detail?.members.filter(m => m.status !== "removed" && m.familySize > 0) ?? [];
  async function mutate(path: string, body: unknown, method = "POST") {
    if (offline) throw new Error("Reconnect before changing trip records.");
    await api.request(path, method, body);
    if (user) await refresh(user, detail?.group.id);
  }
  async function report(format: "xlsx" | "pdf" | "docx") {
    if (!detail) return;
    const response = await fetch(`${apiUrl}/groups/${detail.group.id}/export/${format}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error((await response.json()).message);
    if (!await Sharing.isAvailableAsync()) throw new Error("File sharing is unavailable on this device.");
    const file = new File(Paths.cache, `KinSplit-${Crypto.randomUUID()}.${format}`);
    try {
      file.create();
      file.write(new Uint8Array(await response.arrayBuffer()));
      await Sharing.shareAsync(file.uri);
    } finally { if (file.exists) file.delete(); }
  }
  const card = (children: ReactNode, key?: string) => <View key={key} style={[s.card, { backgroundColor: color.surface, borderColor: color.line }]}>{children}</View>;
  const title = (text: string) => <Text style={[s.sectionTitle, { color: color.text }]}>{text}</Text>;
  const text = (value: string) => <Text style={[s.body, { color: color.muted }]}>{value}</Text>;
  const choose = (key: string, values: { id: string; label: string }[], fallback = "") => <View style={s.chips}>{values.map(v => <Pressable key={v.id} accessibilityRole="button" accessibilityState={{ selected: current(key, fallback) === v.id }} onPress={() => update(key, v.id)} style={[s.chip, { borderColor: color.line }, current(key, fallback) === v.id && s.chipActive]}><Text style={{ color: current(key, fallback) === v.id ? "#fff" : color.muted, fontSize: 13 }}>{v.label}</Text></Pressable>)}</View>;
  const selectFamily = (key: string, label: string, fallback?: string) => <View style={s.field}><Text style={[s.label, { color: color.muted }]}>{label}</Text>{choose(key, eligible.map(m => ({ id: m.id, label: m.displayName })), fallback ?? eligible[0]?.id)}</View>;

  return <SafeAreaView style={[s.safe, { backgroundColor: color.bg }]}><View style={[s.header, { borderColor: color.line }]}><Pressable accessibilityRole="button" onPress={() => go("home")}><Text style={[s.brand, { color: color.text }]}>kin<Text style={{ fontWeight: "400" }}>split</Text><Text style={{ color: "#188274" }}>.</Text></Text></Pressable><Text style={[s.headerNote, { color: color.muted }]}>{offline ? "Offline · read-only" : "Less math. More memories."}</Text></View>
    <ScrollView ref={scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false} overScrollMode="never"
      contentInsetAdjustmentBehavior="automatic" refreshControl={user ? <RefreshControl refreshing={busy} onRefresh={() => void run(() => refresh(user, detail?.group.id))} tintColor="#188274" colors={["#188274"]} /> : undefined}>
      {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
      {message ? <Text accessibilityLiveRegion="polite" style={s.notice}>{message}</Text> : null}
      {offline && text(`Saved ${new Date(savedAt).toLocaleString()}. Reconnect and pull to refresh before making changes.`)}
      {busy && <ActivityIndicator color="#188274" />}
      {!user ? <>
        <Text style={[s.eyebrow, { color: color.muted }]}>GOOD COMPANY. CLEAR BALANCES.</Text>
        <Text style={[s.heroTitle, { color: color.text }]}>{screen === "register" ? "Make yourself\nat home." : screen === "forgot" ? "Let's get you\nback in." : "More memories.\nLess keeping score."}</Text>
        {text(invite ? "Your trip invitation is ready. Sign in, then accept it below." : "Thoughtful expense sharing for every family in the group.")}
        {screen === "register" && input("displayName", "Display name")}
        {input("email", "Email address", { placeholder: "you@example.com" })}
        {screen !== "forgot" && input("password", "Password (at least 12 characters)", { secret: true })}
        {screen === "register" && <>{input("username", "Username (optional)")}{input("phone", "Phone (optional, unverified)", { placeholder: "+919876543210" })}</>}
        {button(screen === "register" ? "Create account" : screen === "forgot" ? "Send reset email" : "Sign in", () => void run(async () => {
          if (screen === "register") {
            const result = await api.request<{ message: string }>("/auth/register", "POST", { displayName: current("displayName").trim(), email: current("email").trim(), password: current("password"), ...(current("username") ? { username: current("username").trim() } : {}), ...(current("phone") ? { phone: current("phone").trim() } : {}) });
            go("home"); setMessage(`${result.message} Open the verification email in your browser, then return here to sign in.`);
          } else if (screen === "forgot") {
            const result = await api.request<{ message: string }>("/auth/forgot", "POST", { email: current("email").trim() }); setMessage(result.message);
          } else {
            const result = await api.request<{ token: string; user: User }>("/auth/login", "POST", { email: current("email").trim(), password: current("password"), client: "mobile" });
            await saveToken(result.token); api.setToken(result.token); setToken(result.token); await refresh(result.user); go("home");
          }
        }))}
        {button(screen === "register" || screen === "forgot" ? "Back to sign in" : "Create an account", () => go(screen === "register" || screen === "forgot" ? "home" : "register"), true)}
        {screen === "home" && button("Forgot password?", () => go("forgot"), true)}
        {text("Email verification is required. Phone numbers are not proof of identity. Trip members can see shared records and contact details.")}
        {button("Privacy policy", () => void run(async () => { await Linking.openURL(`${webUrl}/privacy`); }), true)}
        {button("Request account deletion", () => void run(async () => { await Linking.openURL(`${webUrl}/delete-account`); }), true)}
      </> : <>
        {screen !== "home" && button(screen === "group" || screen === "trip" ? "← Back to trips" : "← Back to trip", () => go(screen === "group" || screen === "trip" ? "home" : "group"), true)}
        {invite && !offline && card(<>{title("An adventure is waiting.")}{text("Accept your invite. A link or phone-only claim requires creator approval.")}{button("Accept invitation", () => void run(async () => {
          const result = await api.request<{ message: string; groupId: string | null }>("/invites/accept", "POST", { token: invite });
          setInvite(""); await refresh(user, result.groupId ?? undefined); go(result.groupId ? "group" : "home"); setMessage(result.message);
        }))}</>)}
        {invitations.map(invitation => card(<>{title(invitation.groupName)}{text("This invitation matches your verified email.")}{button("Join trip", () => void run(async () => {
          const result = await api.request<{ groupId: string }>(`/invitations/${invitation.id}/accept`, "POST", {});
          await refresh(user, result.groupId); go("group");
        }), false, offline)}</>, invitation.id))}
        {screen === "home" && <>
          <Text style={[s.eyebrow, { color: color.muted }]}>YOUR SHARED ADVENTURES</Text><Text style={[s.heroTitle, { color: color.text }]}>Good to see you,{'\n'}{user.displayName}.</Text>
          {groups.map(group => card(<><Text style={[s.sectionTitle, { color: color.text }]}>{group.name}</Text>{text(group.archived ? "Archived trip" : `${group.memberCount ?? ""} families · INR`)}{button("Open trip →", () => {
            if (offline) {
              if (detail?.group.id === group.id) go("group");
              else setError("Only the last opened trip is saved offline.");
            } else void run(async () => { await refresh(user, group.id); go("group"); });
          }, true)}</>, group.id))}
          {!groups.length && text("Your next adventure starts with a shared trip.")}
          {button("+ Create a new trip", () => go("trip"), false, offline)}
          {input("invite", "Paste an invite link or token")}
          {button("Open invitation", () => {
            const raw = current("invite").trim();
            const candidate = raw.match(/[?&]invite=([A-Za-z0-9_-]{43})(?:&|$)/)?.[1] ?? raw;
            if (!/^[A-Za-z0-9_-]{43}$/.test(candidate)) { setError("Enter a valid KinSplit invitation link."); return; }
            setInvite(candidate); setFields({});
          }, true, offline)}
          {text("Optional developer support is available on the website when configured. Mobile payments are intentionally not offered before a Play-policy review.")}
          {button("Open website", () => void run(async () => { await Linking.openURL(webUrl); }), true, offline)}
          {button("Account & privacy", () => go("account"), true)}
          {button("Sign out and remove saved data", () => void run(async () => {
            let logoutError: unknown;
            try { if (!offline) await api.request("/auth/logout", "POST"); }
            catch (error) { logoutError = error; }
            await clearStorage(); api.setToken(); setToken(""); setUser(null); setDetail(null); setGroups([]); setOffline(false);
            if (logoutError) throw new Error("Local data was removed, but server logout failed. That session will expire automatically.");
          }), true)}
        </>}
        {screen === "account" && <>{title("Your account. Your choice.")}{text(`Signed in as ${user.email}`)}
          {button("Privacy policy", () => void run(async () => { await Linking.openURL(`${webUrl}/privacy`); }), true, offline)}
          {button("Terms of use", () => void run(async () => { await Linking.openURL(`${webUrl}/terms`); }), true, offline)}
          {button("Contact Sayonara Labs", () => void run(async () => { await Linking.openURL(`mailto:${supportEmail}`); }), true)}
          {title("Delete account")}{text(deletionNotice)}
          {input("deletePassword", "Current password", { secret: true })}{input("deleteConfirmation", "Type DELETE to confirm")}
          {button("Permanently delete my account", () => Alert.alert("Delete your account?", "This permanently removes your access and redacts your identity. Shared trip amounts remain as described above. This cannot be undone.", [
            { text: "Cancel", style: "cancel" }, { text: "Delete account", style: "destructive", onPress: () => void run(async () => {
              await api.request("/account/delete", "POST", { password: current("deletePassword"), confirmation: current("deleteConfirmation") });
              api.setToken(); setToken(""); setUser(null); setDetail(null); setGroups([]); setInvitations([]); setInvite(""); setOffline(false); go("home");
              await clearStorage();
              setMessage("Your account was deleted and this device's saved data was removed.");
            }) }
          ]), false, offline)}
          {button("Or request deletion by email", () => void run(async () => { await Linking.openURL(`${webUrl}/delete-account`); }), true, offline)}
        </>}
        {screen === "trip" && <>{title("Make room for a new adventure.")}{input("name", "Trip name")}{input("familySize", "People in your family", { numeric: true, fallback: "1" })}{input("budget", "Budget in INR (optional)", { numeric: true })}{button("Create trip", () => void run(async () => {
          const result = await api.request<{ id: string }>("/groups", "POST", { name: current("name"), familySize: Number(current("familySize", "1")), budget: current("budget") ? parseMoney(current("budget")) : null });
          await refresh(user, result.id); go("group");
        }), false, offline)}</>}
        {screen === "group" && detail && <>
          <Text style={[s.heroTitle, { color: color.text }]}>{detail.group.name}</Text>{text(`${detail.members.filter(m => m.status !== "removed").length} families · INR${detail.group.archived ? " · Archived" : ""}`)}
          {card(<><Text style={[s.eyebrow, { color: color.muted }]}>TOTAL TRIP EXPENSES</Text><Text style={s.money}>{formatMoney(detail.ledger.totalExpenses)}</Text>{text("After refunds. Advances are never expenses.")}<View style={[s.divider, { borderColor: color.line }]} /><Text style={[s.label, { color: color.muted }]}>Your family: {(detail.ledger.balances.find(b => b.memberId === me?.id)?.net ?? 0) >= 0 ? "receives" : "owes"}</Text><Text style={[s.smallMoney, { color: color.text }]}>{formatMoney(Math.abs(detail.ledger.balances.find(b => b.memberId === me?.id)?.net ?? 0))}</Text>{text(`Confirmed advances: ${formatMoney(detail.ledger.advances)}\nAwaiting confirmation: ${formatMoney(detail.ledger.pendingTransfers)}`)}</>)}
          {button("+ Add expense", () => go("expense"), false, offline || detail.group.archived)}
          {button("Record an advance or settlement", () => go("transfer"), true, offline || detail.group.archived)}
          <View style={s.chips}>{["Activity", "Families", "Insights"].map(t => <Pressable key={t} accessibilityRole="button" style={[s.chip, { borderColor: color.line }, tab === t && s.chipActive]} onPress={() => setTab(t)}><Text style={{ color: tab === t ? "#fff" : color.muted }}>{t}</Text></Pressable>)}</View>
          {tab === "Activity" && <>
            <TextInput style={[s.input, { color: color.text, borderColor: color.line }]} accessibilityLabel="Search activity" placeholder="Search activity" placeholderTextColor={color.muted} value={query} onChangeText={setQuery} />
            <View style={s.chips}>{["all", "expense", "advance", "settlement", "refund"].map(t => <Pressable key={t} accessibilityRole="button" onPress={() => setFilter(t)} style={[s.chip, { borderColor: color.line }, filter === t && s.chipActive]}><Text style={{ color: filter === t ? "#fff" : color.muted, fontSize: 12 }}>{t}</Text></Pressable>)}</View>
            {detail.entries.slice().reverse().filter(e => e.description.toLowerCase().includes(query.toLowerCase()) && (filter === "all" || e.kind === filter)).map(entry => card(<>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandedEntry === entry.id }} onPress={() => setExpandedEntry(expandedEntry === entry.id ? null : entry.id)}>{title(entry.description)}<Text style={[s.smallMoney, { color: entry.voided ? color.muted : color.text }]}>{formatMoney(entry.amount)}</Text>
              {text(`${entry.occurredOn} · ${entry.kind} · ${entry.voided ? "Voided" : entry.confirmed ? "Confirmed" : "Awaiting recipient"}`)}<Text style={[s.detailText, { color: "#2b9478" }]}>{expandedEntry === entry.id ? "Hide details ↑" : "View details →"}</Text></Pressable>
              {expandedEntry === entry.id && <>
              {entry.fromId && text(`${names.get(entry.fromId)} → ${names.get(entry.toId ?? "")}`)}
              {entry.paid.map(p => <Text key={`paid-${p.memberId}`} style={[s.detailText, { color: color.muted }]}>Paid / returned to {names.get(p.memberId)}: {formatMoney(p.amount)}</Text>)}
              {entry.shares.map(p => <Text key={`share-${p.memberId}`} style={[s.detailText, { color: color.muted }]}>Share · {names.get(p.memberId)}: {formatMoney(p.amount)}</Text>)}
              {!entry.confirmed && entry.toId === me?.id && !entry.voided && button("Confirm money received", () => void run(() => mutate(`/groups/${detail.group.id}/entries/${entry.id}/confirm`, {})), false, offline || detail.group.archived)}
              {entry.kind === "expense" && !entry.voided && <>{input(`refund-${entry.id}`, "Refund amount in INR", { numeric: true })}{button("Record proportional refund", () => void run(() => mutate(`/groups/${detail.group.id}/entries`, { id: Crypto.randomUUID(), kind: "refund", originalId: entry.id, amount: parseMoney(current(`refund-${entry.id}`)), description: `Refund: ${entry.description}`.slice(0, 100), occurredOn: date() })), true, offline || detail.group.archived)}</>}
              {!entry.voided && (owner || entry.createdBy === user.id) && <>{input(`reason-${entry.id}`, "Correction / reversal reason")}{button("Reverse this record", () => Alert.alert("Reverse transaction?", "The record and your reason remain in history. Add a new record if this is a correction.", [{ text: "Cancel", style: "cancel" }, { text: "Reverse", style: "destructive", onPress: () => void run(() => mutate(`/groups/${detail.group.id}/entries/${entry.id}/void`, { reason: current(`reason-${entry.id}`) })) }]), true, offline || detail.group.archived)}</>}
              </>}
            </>, entry.id))}
          </>}
          {tab === "Families" && <>
            {detail.members.map(m => card(<>{title(m.displayName)}{text(`${m.familySize} people · ${m.status}\n${m.email ?? m.phone ?? ""}${m.phone ? " (phone unverified)" : ""}`)}<Text style={s.smallMoney}>{formatMoney(Math.abs(detail.ledger.balances.find(b => b.memberId === m.id)?.net ?? 0))}</Text>{text((detail.ledger.balances.find(b => b.memberId === m.id)?.net ?? 0) >= 0 ? "Gets back" : "Owes")}
              {owner && <>{input(`size-${m.id}`, "People (future expenses only)", { numeric: true, fallback: String(m.familySize) })}{button("Update family size", () => void run(() => mutate(`/groups/${detail.group.id}/members/${m.id}`, { familySize: Number(current(`size-${m.id}`, String(m.familySize))) }, "PATCH")), true, offline || detail.group.archived)}
                {m.userId !== user.id && (m.status !== "removed" || m.userId) && button(m.status === "removed" ? "Restore member access" : "Remove member access", () => Alert.alert("Change member access?", "Historical records and outstanding balances will be preserved.", [{ text: "Cancel" }, { text: "Confirm", onPress: () => void run(() => mutate(`/groups/${detail.group.id}/members/${m.id}`, { status: m.status === "removed" ? "active" : "removed" }, "PATCH")) }]), true, offline || detail.group.archived)}
              </>}
            </>, m.id))}
            {owner && <>{button("+ Add a family", () => go("family"), false, offline || detail.group.archived)}{button("Generate and share invite link", () => void run(async () => {
              const result = await api.request<{ url: string }>(`/groups/${detail.group.id}/invites`, "POST", {});
              await Share.share({ message: `Join our KinSplit trip in your browser or Android app: ${result.url}` });
            }), true, offline || detail.group.archived)}
            {detail.requests.map(r => card(<>{title(`${r.displayName} wants to join`)}{text(r.email)}{input(`join-${r.id}`, "People represented", { numeric: true, fallback: "1" })}{text("Optionally link to an existing pending family:")}{choose(`target-${r.id}`, [{ id: "", label: "Invitation default / new family" }, ...detail.members.filter(m => m.status === "pending").map(m => ({ id: m.id, label: m.displayName }))])}{button("Approve family", () => void run(() => mutate(`/groups/${detail.group.id}/requests/${r.id}`, { approve: true, familySize: Number(current(`join-${r.id}`, "1")), ...(current(`target-${r.id}`) ? { memberId: current(`target-${r.id}`) } : {}) })), false, offline || detail.group.archived)}{button("Decline", () => void run(() => mutate(`/groups/${detail.group.id}/requests/${r.id}`, { approve: false })), true, offline || detail.group.archived)}</>, r.id))}
            </>}
          </>}
          {tab === "Insights" && <>
            {card(<>{title("Where the money went")}{Object.entries(detail.ledger.categories).map(([category, amount]) => <Text key={category} style={[s.body, { color: color.text }]}>{category}: {formatMoney(amount)}</Text>)}{detail.group.budget && text(`Budget: ${formatMoney(detail.group.budget)}\nRemaining: ${formatMoney(detail.group.budget - detail.ledger.totalExpenses)}`)}</>)}
            {card(<>{title("Fewer transfers. Same fairness.")}{text("These are suggestions, not recorded payments.")}{detail.ledger.settlements.map((sug, i) => <Text key={i} style={[s.body, { color: color.text }]}>{names.get(sug.fromId)} → {names.get(sug.toId)}: {formatMoney(sug.amount)}</Text>)}</>)}
            {card(<>{title("Take the whole picture with you.")}{(["xlsx", "pdf", "docx"] as const).map(format => <View key={format}>{button(`Export ${format.toUpperCase()}`, () => void run(() => report(format)), true, offline)}</View>)}</>)}
            {card(<>{title("History stays visible")}{detail.audit.slice().reverse().map(a => <Text key={a.id} style={[s.detailText, { color: color.muted }]}>{a.actorName} · {a.action} · {new Date(a.createdAt).toLocaleString()}{'\n'}{JSON.stringify(a.detail)}</Text>)}</>)}
            {owner && button(detail.group.archived ? "Reopen trip" : "Archive trip", () => void run(() => mutate(`/groups/${detail.group.id}`, { archived: !detail.group.archived }, "PATCH")), true, offline)}
          </>}
        </>}
        {screen === "expense" && detail && <>{title("What did you spend on?")}<NativeExpense members={eligible} me={me} disabled={busy || offline || detail.group.archived} color={color} save={body => run(async () => { await mutate(`/groups/${detail.group.id}/entries`, body); go("group"); })} /></>}
        {screen === "transfer" && detail && <>{title("Money moved, not spent.")}{choose("kind", [{ id: "advance", label: "Advance" }, { id: "settlement", label: "Settlement" }], "advance")}{input("description", "Description")}{input("amount", "Amount in INR", { numeric: true })}{input("date", "Date (YYYY-MM-DD)", { fallback: date() })}{selectFamily("fromId", "From", me?.id)}{selectFamily("toId", "To")}{text("The recipient must confirm receipt before balances change. Your own receipts are confirmed immediately. Transfers are never trip expenses.")}{button("Record transfer", () => void run(async () => {
          await mutate(`/groups/${detail.group.id}/entries`, { id: Crypto.randomUUID(), kind: current("kind", "advance"), description: current("description"), amount: parseMoney(current("amount")), occurredOn: current("date", date()), fromId: current("fromId", me?.id ?? eligible[0]?.id), toId: current("toId", eligible[0]?.id) }); go("group");
        }), false, offline || detail.group.archived)}</>}
        {screen === "family" && detail && <>{title("Good company starts here.")}{input("displayName", "Family name")}{input("familySize", "People represented", { numeric: true, fallback: "1" })}{input("email", "Email (recommended)")}{input("phone", "Phone (optional, unverified)", { placeholder: "+919876543210" })}{choose("sendInvite", [{ id: "false", label: "Share manually" }, { id: "true", label: "Email invitation" }], "false")}{button("Add family and share invitation", () => void run(async () => {
          const result = await api.request<{ url: string }>(`/groups/${detail.group.id}/members`, "POST", { displayName: current("displayName"), familySize: Number(current("familySize", "1")), ...(current("email") ? { email: current("email") } : {}), ...(current("phone") ? { phone: current("phone") } : {}), sendInvite: current("sendInvite", "false") === "true" });
          await refresh(user, detail.group.id); go("group"); await Share.share({ message: result.url });
        }), false, offline || detail.group.archived)}</>}
      </>}
      <Text style={[s.footer, { color: color.muted }]}>A little clarity goes a long way.</Text>
    </ScrollView>
  </SafeAreaView>;
}

function NativeExpense({ members, me, save, color, disabled }: {
  members: Member[]; me?: Member; save: (body: unknown) => Promise<void>; disabled: boolean;
  color: { text: string; surface: string; muted: string; line: string };
}) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(date());
  const [category, setCategory] = useState("Travel");
  const [mode, setMode] = useState<SplitMode>("weighted");
  const [included, setIncluded] = useState(members.map(m => m.id));
  const [parts, setParts] = useState<Record<string, string>>(Object.fromEntries(members.map(m => [m.id, String(m.familySize)])));
  const [payers, setPayers] = useState([me?.id ?? members[0]?.id ?? ""]);
  const [paid, setPaid] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const field = (label: string, val: string, set: (val: string) => void, numeric = false) => <View style={s.field}><Text style={[s.label, { color: color.muted }]}>{label}</Text><TextInput testID={label.toLowerCase().replace(/[^a-z0-9]+/g, "-")} style={[s.input, { color: color.text, borderColor: color.line, backgroundColor: color.surface }]} accessibilityLabel={label} value={val} onChangeText={set} keyboardType={numeric ? "decimal-pad" : "default"} /></View>;
  const splitInput = () => ({ mode, parts: included.map(memberId => ({ memberId, value: parseShareValue(mode, parts[memberId] ?? "") })) });
  let preview: { memberId: string; amount: number }[] = [], previewError = "";
  if (amount) {
    try { preview = splitExpense(parseMoney(amount), splitInput()); }
    catch (error) { previewError = error instanceof Error ? error.message : "Invalid shares."; }
  }
  const toggle = (array: string[], id: string) => array.includes(id) ? array.filter(value => value !== id) : [...array, id];
  return <View>{field("Description", description, setDescription)}{field("Amount in INR", amount, setAmount, true)}{field("Date (YYYY-MM-DD)", occurredOn, setOccurredOn)}
    <Text style={[s.label, { color: color.muted }]}>Category</Text><View style={s.chips}>{["Travel", "Stay", "Food", "Activities", "Shopping", "Other"].map(c => <Pressable key={c} accessibilityRole="button" onPress={() => setCategory(c)} style={[s.chip, { borderColor: color.line }, category === c && s.chipActive]}><Text style={{ color: category === c ? "#fff" : color.muted }}>{c}</Text></Pressable>)}</View>
    <Text style={[s.label, { color: color.muted }]}>Split method</Text><View style={s.chips}>{(["weighted", "equal", "percentage", "exact"] as const).map(m => <Pressable key={m} accessibilityRole="button" onPress={() => {
      setMode(m); setParts(Object.fromEntries(members.map(member => [member.id, m === "weighted" ? String(member.familySize) : m === "equal" ? "1" : ""])));
    }} style={[s.chip, { borderColor: color.line }, mode === m && s.chipActive]}><Text style={{ color: mode === m ? "#fff" : color.muted }}>{m}</Text></Pressable>)}</View>
    <Text style={[s.sectionTitle, { color: color.text }]}>Who paid?</Text>{members.map(m => <View key={m.id}><Pressable accessibilityRole="checkbox" accessibilityState={{ checked: payers.includes(m.id) }} onPress={() => setPayers(toggle(payers, m.id))} style={s.checkRow}><Text style={{ color: color.text }}>{payers.includes(m.id) ? "☑" : "☐"} {m.displayName}</Text></Pressable>{payers.includes(m.id) && payers.length > 1 && field(`${m.displayName} paid INR`, paid[m.id] ?? "", val => setPaid({ ...paid, [m.id]: val }), true)}</View>)}
    <Text style={[s.sectionTitle, { color: color.text }]}>Who shares this?</Text>{members.map(m => <View key={m.id}><Pressable accessibilityRole="checkbox" accessibilityState={{ checked: included.includes(m.id) }} onPress={() => setIncluded(toggle(included, m.id))} style={s.checkRow}><Text style={{ color: color.text }}>{included.includes(m.id) ? "☑" : "☐"} {m.displayName} · {m.familySize} people</Text></Pressable>{included.includes(m.id) && <>{mode !== "equal" && field(mode === "exact" ? "Exact INR share" : mode === "percentage" ? "Percentage" : "People / weight", parts[m.id] ?? "", val => setParts({ ...parts, [m.id]: val }), true)}<Text style={[s.detailText, { color: color.muted }]}>Preview: {formatMoney(preview.find(p => p.memberId === m.id)?.amount ?? 0)}</Text></>}</View>)}
    <Text style={previewError ? s.error : s.notice}>{previewError || `Preview total: ${formatMoney(preview.reduce((sum, p) => sum + p.amount, 0))}. Changes apply only to this expense.`}</Text>
    {error ? <Text style={s.error}>{error}</Text> : null}
    <Pressable accessibilityRole="button" disabled={disabled} style={[s.button, disabled && { opacity: .5 }]} onPress={() => {
      try {
        if (previewError || !preview.length) throw new Error(previewError || "Enter a valid expense and split.");
        if (!payers.length) throw new Error("Choose at least one payer.");
        const total = parseMoney(amount);
        void save({ id: Crypto.randomUUID(), kind: "expense", description, amount: total, category, occurredOn, split: splitInput(), paid: payers.map(memberId => ({ memberId, amount: payers.length === 1 ? total : parseMoney(paid[memberId] ?? "") })) });
      } catch (error) { setError(error instanceof Error ? error.message : "Invalid expense."); }
    }}><Text style={s.buttonText}>Add expense →</Text></Pressable>
  </View>;
}
const s = StyleSheet.create({
  safe: { flex: 1 }, header: { paddingHorizontal: 23, paddingVertical: 17, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1 },
  brand: { fontSize: 27, fontWeight: "700", letterSpacing: -1.5 }, headerNote: { fontSize: 10 }, content: { padding: 23, paddingBottom: 55, maxWidth: 650, alignSelf: "center", width: "100%" },
  eyebrow: { fontSize: 10, letterSpacing: 1.7, fontWeight: "600", marginTop: 14, marginBottom: 10 },
  heroTitle: { fontSize: 34, fontWeight: "600", letterSpacing: -1.3, lineHeight: 40, marginBottom: 17, marginTop: 14 },
  sectionTitle: { fontSize: 18, fontWeight: "600", letterSpacing: -.4, marginBottom: 11, marginTop: 10 }, body: { fontSize: 14, lineHeight: 23, marginBottom: 14 },
  card: { borderWidth: 1, borderRadius: 20, padding: 23, marginVertical: 10, boxShadow: "0 4px 20px rgba(20, 50, 35, 0.035)" }, field: { marginBottom: 19, marginTop: 5 }, label: { fontSize: 13, fontWeight: "500", marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 9, padding: 13, fontSize: 15, minHeight: 48 }, button: { backgroundColor: "#188274", padding: 15, minHeight: 48, borderRadius: 10, alignItems: "center", marginVertical: 7 },
  buttonText: { color: "#fff", fontWeight: "600", fontSize: 14 }, chips: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginVertical: 13 }, chip: { paddingHorizontal: 13, paddingVertical: 10, borderRadius: 20, borderWidth: 1 }, chipActive: { backgroundColor: "#188274", borderColor: "#188274" },
  money: { fontSize: 35, fontWeight: "600", color: "#2b9478", letterSpacing: -1.5, marginVertical: 10 }, smallMoney: { fontSize: 23, fontWeight: "500", color: "#2b9478", marginBottom: 10 },
  detailText: { fontSize: 12, lineHeight: 21, marginBottom: 6 }, error: { backgroundColor: "#f9e7df", color: "#9a4938", padding: 14, borderRadius: 10, marginVertical: 10, lineHeight: 22 },
  notice: { backgroundColor: "#e8f0df", color: "#4c7050", padding: 14, borderRadius: 10, marginVertical: 10, lineHeight: 22 }, divider: { borderTopWidth: 1, marginVertical: 15 }, checkRow: { paddingVertical: 13 }, footer: { textAlign: "center", fontSize: 11, marginTop: 35 }
});
