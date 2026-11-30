/**
 * Backend abstraction layer.
 *
 * By default this uses a localStorage-backed implementation so the app runs
 * with zero setup. When Supabase env vars are present you can swap the
 * implementation for the real one (see `supabaseBackend` stub at the bottom)
 * without touching any UI code — every screen talks only to the `backend`
 * object exported here.
 */

const LS = {
  users: "appshots:users",
  session: "appshots:session",
  projects: "appshots:projects",
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}
function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
function delay(ms = 250) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ----------------------------- localStorage backend ----------------------------- */

const localBackend = {
  /* --- auth --- */
  async signUp({ name, email, password }) {
    await delay();
    const users = read(LS.users, []);
    if (users.find((u) => u.email === email.toLowerCase())) {
      throw new Error("An account with this email already exists.");
    }
    const user = {
      id: uid(),
      name: name || email.split("@")[0],
      email: email.toLowerCase(),
      password, // demo only — never store plaintext in a real backend
      plan: "free",
      createdAt: Date.now(),
    };
    users.push(user);
    write(LS.users, users);
    return this._startSession(user);
  },

  async signIn({ email, password }) {
    await delay();
    const users = read(LS.users, []);
    const user = users.find(
      (u) => u.email === email.toLowerCase() && u.password === password
    );
    if (!user) throw new Error("Invalid email or password.");
    return this._startSession(user);
  },

  // Offline demo has no mailbox to send to; behave like a real backend (don't
  // reveal whether the address exists) and resolve.
  async requestPasswordReset({ email }) {
    await delay();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || "")) throw new Error("Enter a valid email address.");
  },

  async signOut() {
    localStorage.removeItem(LS.session);
  },

  async getCurrentUser() {
    const session = read(LS.session, null);
    if (!session) return null;
    const users = read(LS.users, []);
    const user = users.find((u) => u.id === session.userId);
    return user ? this._publicUser(user) : null;
  },

  // No external auth changes for localStorage; return a no-op unsubscribe.
  onAuthChange() {
    return () => {};
  },

  async upgradePlan(plan) {
    await delay();
    const session = read(LS.session, null);
    if (!session) throw new Error("Not signed in.");
    const users = read(LS.users, []);
    const idx = users.findIndex((u) => u.id === session.userId);
    if (idx === -1) throw new Error("Account not found.");
    users[idx].plan = plan;
    write(LS.users, users);
    return this._publicUser(users[idx]);
  },

  // Billing (offline demo): no hosted Checkout — simulate the upgrade and signal
  // "no redirect" by returning null so the UI just navigates on.
  async startCheckout({ plan }) {
    await this.upgradePlan(plan);
    return null;
  },
  async openBillingPortal() {
    return null;
  },
  async getEntitlement() {
    const u = await this.getCurrentUser();
    const plan = u?.plan || "free";
    return { plan, status: plan !== "free" ? "active" : "none" };
  },

  async updateProfile({ name, avatar }) {
    await delay(150);
    const session = read(LS.session, null);
    if (!session) throw new Error("Not signed in.");
    const users = read(LS.users, []);
    const idx = users.findIndex((u) => u.id === session.userId);
    if (idx === -1) throw new Error("Account not found.");
    if (name !== undefined) users[idx].name = name.trim() || users[idx].name;
    if (avatar !== undefined) users[idx].avatar = avatar; // data-URL string, or null to remove
    write(LS.users, users);
    return this._publicUser(users[idx]);
  },

  _startSession(user) {
    write(LS.session, { userId: user.id, ts: Date.now() });
    return this._publicUser(user);
  },
  _publicUser(u) {
    const { password, ...rest } = u;
    return rest;
  },

  /* --- projects --- */
  async listProjects(userId) {
    await delay(150);
    return read(LS.projects, [])
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },

  async getProject(id) {
    await delay(120);
    return read(LS.projects, []).find((p) => p.id === id) || null;
  },

  async createProject(userId, data) {
    await delay(150);
    const projects = read(LS.projects, []);
    const now = Date.now();
    const project = {
      id: uid(),
      userId,
      name: data.name || "Untitled project",
      createdAt: now,
      updatedAt: now,
      ...data,
    };
    projects.push(project);
    write(LS.projects, projects);
    return project;
  },

  async updateProject(id, patch) {
    await delay(120);
    const projects = read(LS.projects, []);
    const idx = projects.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error("Project not found.");
    projects[idx] = { ...projects[idx], ...patch, updatedAt: Date.now() };
    write(LS.projects, projects);
    return projects[idx];
  },

  async deleteAccount() {
    for (const key of Object.values(LS)) localStorage.removeItem(key);
    return { ok: true };
  },

  async deleteProject(id) {
    await delay(120);
    write(
      LS.projects,
      read(LS.projects, []).filter((p) => p.id !== id)
    );
    return true;
  },

  /* --- team --- */
  async uploadImage(dataUrl) {
    return dataUrl || null; // offline demo keeps the data-URL as-is
  },
  // The offline demo has no workspace. These answer empty instead of throwing so
  // a Team-aware screen degrades to "no team" rather than to an error boundary.
  async listTeamProjects() {
    return [];
  },
  async setProjectTeam(id) {
    return read(LS.projects, []).find((p) => p.id === id) || null;
  },
  async listTeamTemplates() {
    return [];
  },
  async saveTeamTemplate() {
    throw new Error("Shared templates need the Firebase backend.");
  },
  async deleteTeamTemplate() {
    return true;
  },
};

/* ------------------------------- Supabase backend ------------------------------- *
 * Real backend (auth + projects) backed by the self-hosted Supabase on Coolify.
 * Enabled automatically when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are set.
 * The `projects` table + RLS schema lives in supabase/schema.sql. `name` and
 * `plan` are stored in the auth user's metadata (no separate profiles table).
 */
import { createClient } from "@supabase/supabase-js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  sendPasswordResetEmail,
  sendEmailVerification as fbSendEmailVerification,
  verifyPasswordResetCode,
  confirmPasswordReset,
  applyActionCode as fbApplyActionCode,
  onAuthStateChanged,
  updateProfile as fbUpdateProfile,
  deleteUser,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  EmailAuthProvider,
  GoogleAuthProvider,
} from "firebase/auth";
import { getFirebase, hasFirebase, firebaseConfig } from "./firebase";
import { formatStorage } from "./apiClient";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const hasSupabase = !!SUPABASE_URL && !!SUPABASE_ANON_KEY;

/** Map a Supabase auth user → the app's user shape. (pure, exported for tests) */
export function userFromAuthUser(u) {
  if (!u) return null;
  const meta = u.user_metadata || {};
  return {
    id: u.id,
    email: u.email,
    name: meta.name || (u.email ? u.email.split("@")[0] : "User"),
    plan: meta.plan || "free",
    avatar: meta.avatar || null,
  };
}

/** Map a `projects` row (snake_case, ISO dates) → the app's project shape. */
export function rowToProject(r) {
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    state: r.state,
    createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
    updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : Date.now(),
  };
}

function makeSupabaseBackend() {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  return {
    async signUp({ name, email, password }) {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { name: name || email.split("@")[0], plan: "free" } },
      });
      if (error) throw new Error(error.message);
      // With email confirmation off, a session is returned. If it's on, try to
      // sign in immediately so the user lands in the app.
      if (!data.session) {
        const si = await supabase.auth.signInWithPassword({ email, password });
        if (si.error) throw new Error("Account created — confirm your email, then sign in.");
        return userFromAuthUser(si.data.user);
      }
      return userFromAuthUser(data.user);
    },

    async signIn({ email, password }) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw new Error("Invalid email or password.");
      return userFromAuthUser(data.user);
    },

    async requestPasswordReset({ email }) {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/login`,
      });
      if (error) throw new Error(error.message);
    },

    async signOut() {
      await supabase.auth.signOut();
    },

    async getCurrentUser() {
      const { data } = await supabase.auth.getUser();
      return userFromAuthUser(data?.user || null);
    },

    onAuthChange(cb) {
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        cb(userFromAuthUser(session?.user || null));
      });
      return () => data.subscription.unsubscribe();
    },

    async upgradePlan(plan) {
      const { data, error } = await supabase.auth.updateUser({ data: { plan } });
      if (error) throw new Error(error.message);
      return userFromAuthUser(data.user);
    },

    // Billing parity for the Supabase fallback (no Stripe proxy wired here).
    async startCheckout({ plan }) {
      await this.upgradePlan(plan);
      return null;
    },
    async openBillingPortal() {
      return null;
    },
    async getEntitlement() {
      const u = await this.getCurrentUser();
      const plan = u?.plan || "free";
      return { plan, status: plan !== "free" ? "active" : "none" };
    },

    async updateProfile({ name, avatar }) {
      const patch = {};
      if (name !== undefined) patch.name = name;
      if (avatar !== undefined) patch.avatar = avatar; // data-URL string, or null to remove
      const { data, error } = await supabase.auth.updateUser({ data: patch });
      if (error) throw new Error(error.message);
      return userFromAuthUser(data.user);
    },

    async listProjects() {
      // RLS scopes rows to the signed-in user, so no explicit user filter needed.
      const { data, error } = await supabase
        .from("projects")
        .select("*")
        .order("updated_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []).map(rowToProject);
    },

    async getProject(id) {
      const { data, error } = await supabase
        .from("projects")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return rowToProject(data);
    },

    async createProject(userId, payload) {
      const { data, error } = await supabase
        .from("projects")
        .insert({
          user_id: userId,
          name: payload.name || "Untitled project",
          state: payload.state || {},
        })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return rowToProject(data);
    },

    async updateProject(id, patch) {
      const upd = { updated_at: new Date().toISOString() };
      if (patch.name !== undefined) upd.name = patch.name;
      if (patch.state !== undefined) upd.state = patch.state;
      const { data, error } = await supabase
        .from("projects")
        .update(upd)
        .eq("id", id)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return rowToProject(data);
    },

    async deleteAccount() {
      // Supabase can only delete an auth user through the admin API, which must
      // never ship to a browser. Saying so beats deleting the data and leaving
      // the login working.
      throw new Error("Account deletion isn't available on this backend — please contact support.");
    },

    async deleteProject(id) {
      const { error } = await supabase.from("projects").delete().eq("id", id);
      if (error) throw new Error(error.message);
      return true;
    },
  };
}

/* ------------------------------- Firebase backend ------------------------------- *
 * Real backend on Firebase project `appshots-76a56`. Auth uses the Firebase SDK
 * (email/password). Firestore is accessed over its REST API (/v1) with the
 * signed-in user's ID token — NOT the streaming Web SDK, whose long-lived "Listen
 * channel" is 503'd/blocked behind some networks (antivirus SSL scanning, VPNs,
 * proxies) and makes every read/write hang ~30s before failing. REST is plain
 * request/response, so it stays fast and resilient. Owner-only access is still
 * enforced by `firestore.rules`. Display name + plan + logo live in `users/{uid}`,
 * projects in the top-level `projects` collection.
 */

const FS_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`;

/** Map a Firebase Auth user (+ optional Firestore profile) → the app user shape. */
export function userFromFirebaseUser(u, profile) {
  if (!u) return null;
  const p = profile || {};
  return {
    id: u.uid,
    email: u.email,
    name: p.name || u.displayName || (u.email ? u.email.split("@")[0] : "User"),
    plan: p.plan || "free",
    avatar: p.avatar || u.photoURL || null,
    emailVerified: !!u.emailVerified,
  };
}

/* -- Firestore REST value codec: plain JS <-> Firestore typed `Value`s -- */
export function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  const t = typeof v;
  if (t === "string") return { stringValue: v };
  if (t === "boolean") return { booleanValue: v };
  if (t === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (t === "object") return { mapValue: { fields: toFirestoreFields(v) } };
  return { nullValue: null };
}
export function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, val] of Object.entries(obj)) {
    if (val === undefined) continue; // Firestore can't store undefined
    fields[k] = toFirestoreValue(val);
  }
  return fields;
}
export function fromFirestoreValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromFirestoreValue);
  if ("mapValue" in v) return fromFirestoreFields(v.mapValue.fields || {});
  return null;
}
export function fromFirestoreFields(fields) {
  const obj = {};
  for (const [k, val] of Object.entries(fields || {})) obj[k] = fromFirestoreValue(val);
  return obj;
}

/** Map a Firestore REST document ({ name, fields }) → the app project shape.
 *  `state` is inline for small projects; large ones carry a `stateBlob` URL that
 *  the backend hydrates from the same-origin blob store on load. */
export function restDocToProject(docPath, fields) {
  const r = fromFirestoreFields(fields);
  return {
    id: (docPath || "").split("/").pop(),
    userId: r.userId,
    teamId: r.teamId || null,
    name: r.name,
    state: r.state,
    stateBlob: r.stateBlob || null,
    createdAt: r.createdAt || Date.now(),
    updatedAt: r.updatedAt || r.createdAt || Date.now(),
  };
}

// Above this serialized size, a project's state is stored in the same-origin
// blob store instead of inline in Firestore (whose doc limit is 1 MB).
const STATE_INLINE_MAX = 700 * 1024;

// Firestore auto-indexes every field and REJECTS any write whose indexed value
// exceeds 1500 bytes. A screenshot/logo data-URL blows past that, so state that
// contains such a value must be offloaded to the blob store, not stored inline.
const FIRESTORE_INDEXED_MAX = 1400;
/**
 * Turn a blob-store refusal into something actionable. "Couldn't save the
 * project" is the worst possible message for a storage-quota block: the user
 * can fix that one, but only if we tell them what it is. `code` and `plan` ride
 * along so a page can offer the upgrade instead of just printing the text.
 */
export function blobErrorFromBody(j, fallback) {
  const tagged = (message) => Object.assign(new Error(message), { code: j?.error, plan: j?.plan });
  if (j?.error === "storage-quota-exceeded") {
    return tagged(
      `You've used all ${formatStorage(j.limit)} of storage on the ${j.plan} plan. ` +
        (j.plan === "free"
          ? "Delete a project you no longer need, or upgrade to Pro for far more room."
          : "Delete a project you no longer need to free up space."),
    );
  }
  if (j?.error === "payload-too-large") return tagged("That file is too large — 25 MB is the limit.");
  if (j?.error === "unauthorized") return tagged("Please sign in again — your session expired.");
  return new Error(fallback);
}

export function containsLargeString(v) {
  if (typeof v === "string") return v.length > FIRESTORE_INDEXED_MAX;
  if (Array.isArray(v)) return v.some(containsLargeString);
  if (v && typeof v === "object") return Object.values(v).some(containsLargeString);
  return false;
}

/** Friendly copy for the Firebase auth error codes users can actually hit. */
function fbAuthError(e, fallback) {
  const code = e?.code || "";
  if (code === "auth/email-already-in-use") return "An account with this email already exists.";
  if (code === "auth/invalid-email") return "Enter a valid email address.";
  if (code === "auth/weak-password") return "Password should be at least 6 characters.";
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(code))
    return "Invalid email or password.";
  if (code === "auth/operation-not-allowed")
    return "Email/password sign-in isn't enabled for this Firebase project yet.";
  if (code === "auth/too-many-requests") return "Too many attempts. Please wait a few minutes and try again.";
  if (code === "auth/expired-action-code") return "This link has expired. Request a new one and try again.";
  if (code === "auth/invalid-action-code") return "This link is invalid or has already been used. Request a new one.";
  if (code === "auth/user-disabled") return "This account has been disabled.";
  if (code === "auth/requires-recent-login")
    return "For your security, please sign out and back in, then try again.";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request")
    return "Confirmation was cancelled — nothing was deleted.";
  if (code === "auth/network-request-failed") return "Network error. Check your connection and try again.";
  return fallback || e?.message || "Something went wrong.";
}

/** Exported for tests — the app uses the `backend` singleton chosen below. */
export function makeFirebaseBackend() {
  // Firebase restores a persisted session asynchronously — currentUser is null
  // until the first auth-state emission, so resolve on that for getCurrentUser.
  function authReady(auth) {
    return new Promise((resolve) => {
      const unsub = onAuthStateChanged(auth, (u) => {
        unsub();
        resolve(u);
      });
    });
  }

  // The signed-in user's Firebase ID token (auto-refreshed) for REST auth.
  async function token() {
    const { auth } = getFirebase();
    const u = auth.currentUser;
    if (!u) throw new Error("Not signed in.");
    return u.getIdToken();
  }

  // One authenticated Firestore REST call. Returns parsed JSON, null on 404,
  // throws on other errors. `path` is relative to the documents root.
  async function fs(path, { method = "GET", body, query = "" } = {}) {
    const t = await token();
    const res = await fetch(FS_BASE + path + query, {
      method,
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `Firestore request failed (${res.status}).`);
    return json;
  }

  // PATCH a doc writing ONLY the given fields (setDoc-merge semantics). Returns
  // the full updated document ({ name, fields }).
  //
  // A masked PATCH updates fields of an EXISTING doc — but Firestore returns 404
  // if the doc doesn't exist yet (updateMask can't create one). So on 404 we fall
  // back to a maskless PATCH, which upserts (creates it). The mask is built from
  // the ENCODED fields so an undefined value can never mask-delete a field.
  async function patchDoc(docPath, data) {
    const fields = toFirestoreFields(data);
    const mask = Object.keys(fields)
      .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
      .join("&");
    const res = await fs(docPath, { method: "PATCH", query: "?" + mask, body: { fields } });
    if (res !== null) return res;
    return fs(docPath, { method: "PATCH", body: { fields } }); // create (upsert)
  }

  async function loadProfile(uid) {
    try {
      const d = await fs(`/users/${uid}`);
      return d ? fromFirestoreFields(d.fields) : null;
    } catch {
      return null;
    }
  }

  // --- same-origin blob store (for project state too big for a Firestore doc) ---
  async function blobError(res, fallback) {
    return blobErrorFromBody(await res.json().catch(() => ({})), fallback);
  }

  async function putStateBlob(state) {
    const t = await token();
    const res = await fetch("/api/blob", {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify(state),
    });
    if (!res.ok) throw await blobError(res, "Couldn't save the project (blob store).");
    return (await res.json()).url; // "/api/blob/{id}"
  }
  async function getStateBlob(url) {
    const res = await fetch(url); // same-origin GET, unguessable id
    if (!res.ok) throw new Error("Couldn't load the project (blob store).");
    return res.json();
  }
  // Upload an image data-URL as raw bytes → a same-origin "/api/blob/{id}" URL
  // usable directly in an <img src>. (The data-URL itself can't be stored inline
  // in Firestore — it exceeds the 1500-byte indexed-field limit.)
  async function putImageBlob(dataUrl) {
    const t = await token();
    const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
    const mime = m ? m[1] : "image/png";
    const bytes = Uint8Array.from(atob(m ? m[2] : ""), (c) => c.charCodeAt(0));
    const res = await fetch("/api/blob", {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "Content-Type": mime },
      body: bytes,
    });
    if (!res.ok) throw await blobError(res, "Couldn't upload the logo.");
    return (await res.json()).url;
  }
  async function deleteStateBlob(url) {
    try {
      const t = await token();
      await fetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${t}` } });
    } catch { /* best-effort cleanup */ }
  }
  // Turn { state, stateBlob } → the app project shape with `state` fully resolved.
  async function hydrate(project) {
    if (project.stateBlob && project.state == null) {
      try { project.state = await getStateBlob(project.stateBlob); } catch { project.state = {}; }
    }
    delete project.stateBlob;
    return project;
  }
  // Choose inline vs blob storage for a state object; returns Firestore fields.
  async function stateFields(state) {
    const json = JSON.stringify(state ?? {});
    // Offload when too big for the doc OR when any inline value would exceed the
    // 1500-byte indexed-field limit (e.g. a screenshot data-URL).
    if (json.length > STATE_INLINE_MAX || containsLargeString(state)) {
      return { stateBlob: await putStateBlob(state), state: null };
    }
    return { state: state ?? {}, stateBlob: null };
  }

  // --- Stripe subscription billing (server-owned entitlement) ---------------
  // Plan/entitlement is authoritative on the SERVER (derived from Stripe), NOT the
  // Firestore `plan` field (which the client could self-write). We read it from the
  // authenticated /api/stripe/subscription endpoint. `query` selects a live sync
  // (?sync=1 or ?session_id=...) vs the fast cached read.
  async function fetchEntitlement(query = "") {
    try {
      const t = await token();
      const res = await fetch("/api/stripe/subscription" + query, {
        headers: { Authorization: `Bearer ${t}` },
      });
      if (!res.ok) return null; // 503 in dev without Stripe keys, etc. — fall back
      return await res.json(); // { plan, status, currentPeriodEnd, cancelAtPeriodEnd }
    } catch {
      return null;
    }
  }

  // Build the app user, overriding `plan` with the server entitlement when available.
  async function buildUser(u, profile) {
    const base = userFromFirebaseUser(u, profile);
    if (!base) return null;
    const ent = await fetchEntitlement();
    if (ent && ent.plan) {
      base.plan = ent.plan;
      base.subscription = {
        status: ent.status,
        interval: ent.interval || null,
        currentPeriodEnd: ent.currentPeriodEnd,
        cancelAtPeriodEnd: ent.cancelAtPeriodEnd,
      };
      // How they got the plan, not just which one. A seat holder must not be
      // shown a renewal date or a cancel button for a card that isn't theirs.
      base.planVia = ent.via || (ent.plan === "free" ? "none" : "billing");
      base.teamId = ent.teamId || null;
      base.teamRole = ent.teamRole || null;
    }
    return base;
  }

  return {
    async signUp({ name, email, password }) {
      const { auth } = getFirebase();
      let cred;
      try {
        cred = await createUserWithEmailAndPassword(auth, email, password);
      } catch (e) {
        throw new Error(fbAuthError(e));
      }
      const displayName = name || email.split("@")[0];
      try { await fbUpdateProfile(cred.user, { displayName }); } catch { /* non-fatal */ }
      const profile = { name: displayName, email: cred.user.email, plan: "free", createdAt: Date.now() };
      try { await patchDoc(`/users/${cred.user.uid}`, profile); } catch { /* rules may block; UX still works */ }
      return userFromFirebaseUser(cred.user, profile);
    },

    async signIn({ email, password }) {
      const { auth } = getFirebase();
      let cred;
      try {
        cred = await signInWithEmailAndPassword(auth, email, password);
      } catch (e) {
        throw new Error(fbAuthError(e, "Invalid email or password."));
      }
      const profile = await loadProfile(cred.user.uid);
      return buildUser(cred.user, profile);
    },

    // Firebase emails a reset link; its hosted action page collects the new
    // password, then continues to our /login. Unknown addresses resolve silently
    // so the form can't be used to enumerate accounts.
    async requestPasswordReset({ email }) {
      // Preferred: our server sends a branded email (see server/authEmail.js).
      // It answers 501 when not configured, and we also fall back on network
      // errors, so a user always gets *some* reset email.
      try {
        const r = await fetch("/api/auth/password-reset", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email }),
        });
        if (r.ok) return;
        if (r.status === 400) throw new Error("Enter a valid email address.");
        if (r.status === 429) throw new Error("Too many attempts. Please wait a few minutes and try again.");
        // 501 (not configured) or 5xx upstream trouble → Firebase's own email below.
      } catch (e) {
        if (e instanceof Error && !/^(TypeError|AbortError)/.test(e.name) && !/fetch/i.test(e.message)) throw e;
      }

      const { auth } = getFirebase();
      const settings = { url: `${window.location.origin}/login` };
      try {
        await sendPasswordResetEmail(auth, email, settings);
      } catch (e) {
        if (e?.code === "auth/user-not-found") return;
        // Continue-URL not whitelisted in Firebase → still send, just without it.
        if (e?.code === "auth/unauthorized-continue-uri") {
          try {
            await sendPasswordResetEmail(auth, email);
            return;
          } catch (e2) {
            if (e2?.code === "auth/user-not-found") return;
            throw new Error(fbAuthError(e2));
          }
        }
        throw new Error(fbAuthError(e));
      }
    },

    // --- email action links (our /auth/action page is the template's Action URL) ---
    /** Validate a reset code from the email link; resolves the account's email. */
    async checkPasswordResetCode({ code }) {
      const { auth } = getFirebase();
      try {
        return await verifyPasswordResetCode(auth, code);
      } catch (e) {
        throw new Error(fbAuthError(e));
      }
    },
    async completePasswordReset({ code, password }) {
      const { auth } = getFirebase();
      try {
        await confirmPasswordReset(auth, code, password);
      } catch (e) {
        throw new Error(fbAuthError(e));
      }
    },
    /** Apply a verify-email / recover-email code from the link. */
    async applyActionCode({ code }) {
      const { auth } = getFirebase();
      try {
        await fbApplyActionCode(auth, code);
      } catch (e) {
        throw new Error(fbAuthError(e));
      }
    },

    async signOut() {
      const { auth } = getFirebase();
      await fbSignOut(auth);
    },

    async getCurrentUser({ reload = false } = {}) {
      const { auth } = getFirebase();
      const u = auth.currentUser || (await authReady(auth));
      if (!u) return null;
      // reload() refreshes emailVerified after the user clicks a verify link.
      if (reload) await u.reload().catch(() => {});
      const profile = await loadProfile(u.uid);
      return buildUser(auth.currentUser || u, profile);
    },

    /**
     * Email a verify-your-address link to the signed-in user. Prefers our
     * branded server email (/api/auth/send-verification); falls back to
     * Firebase's own when the server isn't configured or unreachable.
     * Resolves { alreadyVerified } so callers can skip the nudge.
     */
    async sendEmailVerification() {
      const { auth } = getFirebase();
      const u = auth.currentUser;
      if (!u) throw new Error("Not signed in.");
      if (u.emailVerified) return { alreadyVerified: true };
      try {
        const r = await fetch("/api/auth/send-verification", {
          method: "POST",
          headers: { authorization: `Bearer ${await u.getIdToken()}` },
        });
        if (r.ok) return await r.json();
        if (r.status === 429) throw new Error("Too many attempts. Please wait a few minutes and try again.");
      } catch (e) {
        if (e instanceof Error && !/^(TypeError|AbortError)/.test(e.name) && !/fetch/i.test(e.message)) throw e;
      }
      try {
        await fbSendEmailVerification(u, { url: `${window.location.origin}/dashboard` });
      } catch (e) {
        if (e?.code === "auth/unauthorized-continue-uri") await fbSendEmailVerification(u);
        else throw new Error(fbAuthError(e));
      }
      return { alreadyVerified: false };
    },

    onAuthChange(cb) {
      const { auth } = getFirebase();
      return onAuthStateChanged(auth, async (u) => {
        if (!u) return cb(null);
        const profile = await loadProfile(u.uid);
        cb(await buildUser(u, profile));
      });
    },

    async upgradePlan(plan) {
      // Legacy demo path — real plan changes go through Stripe Checkout / the
      // billing portal and are applied server-side. Kept for API parity; the
      // server entitlement (buildUser) is authoritative, so this can't grant access.
      const { auth } = getFirebase();
      const u = auth.currentUser;
      if (!u) throw new Error("Not signed in.");
      const d = await patchDoc(`/users/${u.uid}`, { plan });
      return userFromFirebaseUser(u, d ? fromFirestoreFields(d.fields) : { plan });
    },

    /** Create a Stripe Checkout session and return its hosted URL to redirect to. */
    async startCheckout({ plan, interval }) {
      const t = await token();
      const res = await fetch("/api/stripe/create-checkout-session", {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
        body: JSON.stringify({ plan, interval }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) throw new Error(json.detail || json.error || "Couldn't start checkout.");
      return json.url;
    },

    /** Create a Stripe billing-portal session and return its hosted URL. */
    async openBillingPortal() {
      const t = await token();
      const res = await fetch("/api/stripe/create-portal-session", {
        method: "POST",
        headers: { Authorization: `Bearer ${t}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) throw new Error(json.detail || json.error || "Couldn't open the billing portal.");
      return json.url;
    },

    /** Read the server entitlement. Pass { sessionId } or { sync:true } to reconcile live. */
    async getEntitlement({ sessionId, sync } = {}) {
      const q = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : sync ? "?sync=1" : "";
      return (await fetchEntitlement(q)) || { plan: "free", status: "none" };
    },

    async updateProfile({ name, avatar }) {
      const { auth } = getFirebase();
      const u = auth.currentUser;
      if (!u) throw new Error("Not signed in.");
      const patch = {};
      if (name !== undefined) {
        const displayName = (name || "").trim() || u.displayName || (u.email ? u.email.split("@")[0] : "User");
        patch.name = displayName;
        try { await fbUpdateProfile(u, { displayName }); } catch { /* non-fatal */ }
      }
      // A freshly uploaded logo is a data-URL — too big for an indexed Firestore
      // field, so store it in the blob store and keep only the short URL. null
      // removes it; an existing "/api/blob/..." URL passes through untouched.
      if (avatar !== undefined) {
        patch.avatar =
          typeof avatar === "string" && avatar.startsWith("data:")
            ? await putImageBlob(avatar)
            : avatar;
      }
      let profile = null;
      if (Object.keys(patch).length) {
        const d = await patchDoc(`/users/${u.uid}`, patch);
        profile = d ? fromFirestoreFields(d.fields) : null;
      }
      return userFromFirebaseUser(u, profile || (await loadProfile(u.uid)));
    },

    /* --- projects --- */
    async listProjects(userId) {
      // runQuery filters by owner; sort client-side (no composite index needed).
      const rows = await fs(":runQuery", {
        method: "POST",
        body: {
          structuredQuery: {
            from: [{ collectionId: "projects" }],
            where: {
              fieldFilter: {
                field: { fieldPath: "userId" },
                op: "EQUAL",
                value: { stringValue: userId },
              },
            },
          },
        },
      });
      const projects = (rows || [])
        .filter((row) => row.document)
        .map((row) => restDocToProject(row.document.name, row.document.fields));
      const hydrated = await Promise.all(projects.map(hydrate));
      return hydrated.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async getProject(id) {
      const d = await fs(`/projects/${id}`);
      return d ? hydrate(restDocToProject(d.name, d.fields)) : null;
    },

    async createProject(userId, data) {
      const now = Date.now();
      const state = data.state || {};
      const fields = {
        userId,
        name: data.name || "Untitled project",
        // Absent on personal projects. The rules read it to decide whether the
        // rest of a workspace may open this document, so it is only ever set to
        // a team the caller is actually in — they cannot write it otherwise.
        teamId: data.teamId || null,
        createdAt: now,
        updatedAt: now,
        ...(await stateFields(state)),
      };
      const created = await fs(`/projects`, { method: "POST", body: { fields: toFirestoreFields(fields) } });
      return {
        id: created.name.split("/").pop(),
        userId,
        teamId: fields.teamId,
        name: fields.name,
        state,
        createdAt: now,
        updatedAt: now,
      };
    },

    async updateProject(id, patch) {
      const upd = { updatedAt: Date.now() };
      if (patch.name !== undefined) upd.name = patch.name;
      if (patch.teamId !== undefined) upd.teamId = patch.teamId || null;

      // A blob-backed state gets a NEW blob on every save (uploads are content-
      // addressed by a random id, not by their content). Without this, autosaving
      // one large project all afternoon fills the account's storage quota with
      // superseded copies of itself.
      let previousBlob = null;
      if (patch.state !== undefined) {
        try {
          const before = await fs(`/projects/${id}`);
          previousBlob = before?.fields?.stateBlob?.stringValue || null;
        } catch {
          /* couldn't read it — skip the cleanup, never the save */
        }
        Object.assign(upd, await stateFields(patch.state));
      }

      const d = await patchDoc(`/projects/${id}`, upd);

      // Only after the new state is safely written, and only if it really did
      // replace the old blob. Best-effort: a teammate editing a SHARED project
      // uploads under their own credentials and cannot delete the author's blob,
      // which the store refuses — the save still stands.
      if (previousBlob && upd.stateBlob !== previousBlob) await deleteStateBlob(previousBlob);

      return d ? hydrate(restDocToProject(d.name, d.fields)) : null;
    },

    /**
     * Upload an image and get back a short same-origin URL.
     *
     * Exposed because the team brand kit needs the blob store WITHOUT touching
     * the caller's own profile logo — a shared logo and a personal one are
     * different things that happen to be stored the same way.
     */
    async uploadImage(dataUrl) {
      if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) return dataUrl || null;
      return putImageBlob(dataUrl);
    },

    /* --- team library --- */

    /** Every project shared with a workspace, newest first. */
    async listTeamProjects(teamId) {
      if (!teamId) return [];
      const rows = await fs(":runQuery", {
        method: "POST",
        body: {
          structuredQuery: {
            from: [{ collectionId: "projects" }],
            where: {
              fieldFilter: { field: { fieldPath: "teamId" }, op: "EQUAL", value: { stringValue: teamId } },
            },
          },
        },
      });
      const projects = (rows || [])
        .filter((row) => row.document)
        .map((row) => restDocToProject(row.document.name, row.document.fields));
      const hydrated = await Promise.all(projects.map(hydrate));
      return hydrated.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    /** Share a project with the workspace, or pass null to make it private again. */
    async setProjectTeam(id, teamId) {
      const d = await patchDoc(`/projects/${id}`, { teamId: teamId || null, updatedAt: Date.now() });
      return d ? restDocToProject(d.name, d.fields) : null;
    },

    /* --- shared templates ---
     * Style only: background, type, layout, device. No screenshots, so every
     * value stays under Firestore's 1500-byte indexed-field limit and a template
     * can never leak an unreleased app design to the rest of the workspace. */
    async listTeamTemplates(teamId) {
      if (!teamId) return [];
      const res = await fs(`/teams/${teamId}/templates`, { query: "?pageSize=100" });
      return (res?.documents || [])
        .map((d) => ({ id: d.name.split("/").pop(), ...fromFirestoreFields(d.fields) }))
        .sort((a, b) => (b.at || 0) - (a.at || 0));
    },

    async saveTeamTemplate(teamId, { name, style, createdBy, createdByName }) {
      const now = Date.now();
      const fields = {
        name: String(name || "Untitled template").slice(0, 60),
        style: style || {},
        createdBy,
        createdByName: createdByName || null,
        at: now,
      };
      const created = await fs(`/teams/${teamId}/templates`, {
        method: "POST",
        body: { fields: toFirestoreFields(fields) },
      });
      return { id: created.name.split("/").pop(), ...fields };
    },

    async deleteTeamTemplate(teamId, id) {
      await fs(`/teams/${teamId}/templates/${id}`, { method: "DELETE" });
      return true;
    },

    /**
     * Delete the account for real, in the order that fails safely.
     *
     * Identity is re-verified FIRST: Firebase refuses to delete a user whose
     * login is not recent, and discovering that after the data is gone would
     * leave a working sign-in for an empty account. Then the server clears what
     * only it can reach (Stripe, blobs, entitlement, usage), then this user's
     * own documents, then the auth record last — it is what signs these calls.
     *
     * @param {{password?: string}} confirm password for password accounts
     */
    async deleteAccount({ password } = {}) {
      const { auth } = getFirebase();
      const u = auth.currentUser;
      if (!u) throw new Error("Not signed in.");
      const uid = u.uid;
      const providers = (u.providerData || []).map((p) => p.providerId);

      try {
        if (providers.includes("password")) {
          if (!password) {
            const e = new Error("Enter your password to confirm.");
            e.code = "password-required";
            throw e;
          }
          await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password));
        } else if (providers.includes("google.com")) {
          await reauthenticateWithPopup(u, new GoogleAuthProvider());
        }
      } catch (e) {
        if (e.code === "password-required") throw e;
        throw new Error(fbAuthError(e));
      }

      // 1. Server-owned. Billing stops here; if this fails nothing is deleted.
      const res = await fetch("/api/account", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${await token()}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.error === "billing-cleanup-failed"
            ? "Couldn't cancel your subscription, so nothing was deleted. Please try again."
            : "Couldn't delete your account. Please try again.",
        );
      }

      // 2. This user's own documents, with this user's own credentials.
      const rows = await fs(":runQuery", {
        method: "POST",
        body: {
          structuredQuery: {
            from: [{ collectionId: "projects" }],
            where: {
              fieldFilter: { field: { fieldPath: "userId" }, op: "EQUAL", value: { stringValue: uid } },
            },
          },
        },
      });
      for (const row of rows || []) {
        const name = row.document?.name;
        if (name) await fs(`/projects/${name.split("/").pop()}`, { method: "DELETE" }).catch(() => {});
      }
      await fs(`/users/${uid}`, { method: "DELETE" }).catch(() => {});

      // 3. The auth record last — after this the ID token above is worthless.
      try {
        await deleteUser(u);
      } catch (e) {
        throw new Error(fbAuthError(e));
      }
      return { ok: true, ...json };
    },

    async deleteProject(id) {
      // Best-effort: remove the state blob too, if any, before deleting the doc.
      try {
        const d = await fs(`/projects/${id}`);
        const blobUrl = d?.fields?.stateBlob?.stringValue;
        if (blobUrl) await deleteStateBlob(blobUrl);
      } catch { /* ignore */ }
      await fs(`/projects/${id}`, { method: "DELETE" });
      return true;
    },
  };
}

// Precedence: Firebase (default) → Supabase (if configured) → localStorage.
export const BACKEND_MODE = hasFirebase ? "firebase" : hasSupabase ? "supabase" : "local";

export const backend = hasFirebase
  ? makeFirebaseBackend()
  : hasSupabase
    ? makeSupabaseBackend()
    : localBackend;
