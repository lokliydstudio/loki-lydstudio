const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

process.env.CRM_AUTH_SECRET = "test-only-secret-that-is-longer-than-thirty-two-characters";
process.env.MAIL_ADDRESS = "post@lokilyd.no";
process.env.MAIL_USERNAME = "lokilyd1";
process.env.MAIL_PASSWORD = "test-only-password";

const auth = require("../lib/crm-auth");
const { ROLE_DEFINITIONS, normalizeEmail: normalizeAccessEmail, ownerFor: accessOwnerFor, publicAccess, validRole } = require("../lib/crm-access");
const { bridgeAuthorized, fileBridgeAuthorized } = require("../lib/crm-bridge");
const { audioPathname, sanitizeTrack } = require("../lib/crm-audio");
const { cleanTimestamp, commentsForTrack, sanitizeAudioComment } = require("../lib/crm-audio-comments");
const { cleanTrackIds, playlistTracks, publicAudioPlaylist, sanitizeAudioPlaylist } = require("../lib/crm-audio-playlists");
const { addAudioShareLink, projectSlug, resolveAudioShareLink, sanitizeAudioShareLink } = require("../lib/crm-audio-share-links");
const { DELIVERY_STATUSES, decideAudioReview, normalizeDeliveryStatus, publicAudioReview, reviewStateForTrack, sanitizeAudioReview } = require("../lib/crm-audio-reviews");
const { calendarFeedUrl, parseIcsCalendar, parseIcsDate } = require("../lib/crm-calendar");
const { documentPathname, jottacloudDocumentUrl, mergeDocumentIndex, publicDocument, publicDocumentsWithOpens, recordDocumentOpen, safeRelativePath, sanitizeIndexedDocument, sanitizeUploadedDocument, uploadArchivePath } = require("../lib/crm-documents");
const { mergeScan, publicReceipt, receiptContentType, receiptPathname, sanitizeReceipt, sanitizeReceiptUpload } = require("../lib/crm-receipts");
const { checkedJob, safeDestination, safeExistingFile } = require("../bridge/jottacloud-file-sync");
const { inferLeadDetails, normalizePhone } = require("../lib/crm-lead-enrichment");
const { classifyEnvelope } = require("../lib/crm-mail-sort");
const { isOpenLead, leadPriority, mailPreferenceForLead, sortLeads, suppressedByMailPreference } = require("../lib/crm-leads");
const { mailConfig, sendMail, sendOwnerLoginMail } = require("../lib/crm-mail");
const { openGrant, sealGrant, summarizeFiken } = require("../lib/crm-fiken");
const { bookingConflict, sanitizeActivity, sanitizeBooking, sanitizeQuote } = require("../lib/crm-operations");
const { ONLINE_WINDOW_MS, presenceCollection, presenceHeartbeat, presenceLogin, presenceOffline, presenceOwners, presenceStatus } = require("../lib/crm-presence");
const { actorName, notificationPayload, publicKey: pushPublicKey, publicSubscriptionStatus, sanitizeSubscription, taskNotification } = require("../lib/crm-push");
const { isMissingBlobError } = require("../lib/crm-store");
const { apnsBearerToken, sanitizeNativeDevice } = require("../lib/crm-native-push");
const { createProjectExport, planProjectDeletion } = require("../lib/crm-project-export");
const { projectImagePathname, publicProjectImage, sanitizeProjectImage } = require("../lib/crm-project-images");
const { parseSpotifyUrl, projectHourBudget, sanitizePatch, sanitizeProject, sanitizeSpotifyReferences, sanitizeTimeEntries, totalProjectHours } = require("../lib/crm-projects");
const { cleanContractPath, cleanJottacloudUrl, paymentId, sanitizePayment, sanitizeRoomKeys, sanitizeTenant, seedRentalItems, splitRentalItems, unlinkDuplicateTenantIds } = require("../lib/crm-rentals");
const { cleanUrl, discoveryModel, mergeProspects, prospectKey, prospectScore, sanitizeProspect } = require("../lib/crm-prospects");
const { decodeXlsxBase64, fikenContactsFromRows } = require("../lib/fiken-contact-import");
const { publicSummary } = require("../lib/crm-prospect-handler");
const { removeCompletedTasks, sanitizeGoal, sanitizeNote, sanitizeNoteAttachments, sanitizeTask } = require("../lib/crm-workspace");
const {
  bookingConflict: tenantBookingConflict,
  bookingNotificationRecipients,
  bookingDeletableByAccount,
  canSwitchStudios,
  bookingOwnedByAccount: tenantBookingOwnedByAccount,
  deleteBooking: deleteTenantBooking,
  editBooking: editTenantBooking,
  isStaffBooking,
  SESSION_MAX_AGE_SECONDS,
  createLoginChallenge: createTenantLoginChallenge,
  createSessionToken: createTenantSessionToken,
  publicAccount: publicTenantAccount,
  publicBooking: publicTenantBooking,
  sanitizeAccount: sanitizeTenantAccount,
  sanitizeBooking: sanitizeTenantBooking,
  sessionCookie: tenantSessionCookie,
  sessionFromRequest: tenantSessionFromRequest,
  studioForAccount,
  verifyLoginCode: verifyTenantLoginCode,
} = require("../lib/tenant-booking");
const { sanitizeLead, splitLeadViews } = require("../api/crm/leads")._test;
const { defaultAnnualWheel, sanitizeAnnualWheel } = require("../lib/crm-annual-wheel");
const {
  MAX_PROFILE_AVATAR_SIZE,
  profileAvatarPathname,
  publicUserProfiles,
  sanitizeUserProfile,
} = require("../lib/crm-user-profiles");

test("only active owners can receive CRM tokens", () => {
  const token = auth.createToken("leon@lokilyd.no", "login", 60);
  assert.equal(auth.verifyToken(token, "login").email, "leon@lokilyd.no");
  assert.equal(auth.createToken("charles@lokilyd.no", "login", 60) !== null, true);
  assert.equal(auth.createToken("daniel@lokilyd.no", "login", 60), null);
});

test("CRM team roles separate ownership, administration, editing and read-only access", () => {
  assert.deepEqual(ROLE_DEFINITIONS.owner.permissions, ["read", "write", "delete", "export", "manageUsers", "manageIntegrations"]);
  assert.deepEqual(ROLE_DEFINITIONS.admin.permissions, ["read", "write", "delete", "export"]);
  assert.deepEqual(ROLE_DEFINITIONS.member.permissions, ["read", "write"]);
  assert.deepEqual(ROLE_DEFINITIONS.viewer.permissions, ["read"]);
  assert.equal(accessOwnerFor("leon@lokilyd.no").name, "Leon Frick");
  assert.equal(accessOwnerFor("charles@lokilyd.no").name, "Charles Wise");
  assert.equal(accessOwnerFor("daniel@lokilyd.no"), null);
  assert.equal(validRole("owner"), "");
  assert.equal(validRole("member"), "member");
  assert.equal(normalizeAccessEmail(" USER@Example.com "), "user@example.com");
  assert.deepEqual(publicAccess({ email: "user@example.com", name: "Test User", role: "viewer", status: "active" }).permissions, ["read"]);
});

test("an authorized invited email can receive a signed session after access is checked", () => {
  const token = auth.createAuthorizedToken("musiker@example.com", "session", 60);
  assert.equal(auth.verifyAuthorizedToken(token, "session").email, "musiker@example.com");
  assert.equal(auth.verifyToken(token, "session"), null);
});

test("the Jottacloud document bridge uses a separate scoped credential", () => {
  const previous = process.env.JOTTA_FILE_BRIDGE_SECRET;
  process.env.JOTTA_FILE_BRIDGE_SECRET = "file-bridge-test-secret-over-thirty-two-characters";
  try {
    const request = { headers: { authorization: `Bearer ${process.env.JOTTA_FILE_BRIDGE_SECRET}` } };
    assert.equal(fileBridgeAuthorized(request), true);
    assert.equal(bridgeAuthorized(request), false);
    assert.equal(fileBridgeAuthorized({ headers: { authorization: "Bearer wrong" } }), false);
  } finally {
    if (previous === undefined) delete process.env.JOTTA_FILE_BRIDGE_SECRET;
    else process.env.JOTTA_FILE_BRIDGE_SECRET = previous;
  }
});

test("CRM shell includes an accessible persistent theme switcher", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const script = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "theme.js"), "utf8");
  assert.match(html, /id="theme-toggle"/);
  assert.match(html, /aria-label="Bytt til dark mode"/);
  assert.match(html, /crmplatform\/theme\.css/);
  assert.match(html, /crmplatform\/theme\.js/);
  assert.match(script, /loki-crm-theme/);
  assert.match(script, /aria-pressed/);
  assert.equal(html.indexOf('class="workspace-grid"') < html.indexOf('class="panel rental-workbook"'), true);
  assert.equal(html.indexOf('class="panel rental-workbook"') < html.indexOf('class="panel goals-panel"'), true);
});

test("CRM uses the Loki Studio Console design system across desktop, mobile and login", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const login = fs.readFileSync(path.join(__dirname, "..", "crm-login.html"), "utf8");
  const tasks = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "tasks.html"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio-console.css"), "utf8");
  assert.match(html, /studio-console\.css/);
  assert.ok(html.indexOf("mobile-dashboard.css") < html.indexOf("studio-console.css"));
  assert.match(login, /login-console\.css/);
  assert.match(login, /\/crm-login-console\.css/);
  assert.ok(fs.existsSync(path.join(__dirname, "..", "crm-login-console.css")));
  assert.match(tasks, /tasks-console\.css/);
  assert.match(styles, /--accent:\s*#365f55/);
  assert.match(styles, /--radius:\s*6px/);
  assert.match(styles, /html\[data-theme="dark"\]/);
  assert.match(styles, /\.nav \.count\s*\{[^}]*background:\s*transparent/s);
  assert.match(styles, /\.overview-welcome\s*\{[^}]*background:\s*transparent/s);
  assert.match(styles, /\.pipeline \.pipeline-tab\.active\s*\{[^}]*box-shadow:\s*inset 0 -3px var\(--accent\)/s);
  assert.match(styles, /@media screen and \(max-width: 767px\)/);
  assert.match(styles, /\.mobile-primary-nav button\.active\s*\{[^}]*border-top-color:\s*var\(--accent\)/s);
});

test("CRM core workspaces use task-shaped layouts without changing their workflows", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "ux-layout.css"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.js"), "utf8");
  assert.match(html, /ux-layout\.css/);
  assert.ok(html.indexOf("studio-console.css") < html.indexOf("ux-layout.css"));
  assert.match(html, /id="customer-stage-filter"/);
  assert.match(html, /id="customer-sort"/);
  assert.match(html, /class="customer-directory-columns"/);
  assert.match(html, /class="lead-profile-workspace"/);
  assert.match(html, /profile-section-contact/);
  assert.match(html, /profile-section-relationship/);
  assert.match(html, /profile-section-notes/);
  assert.match(styles, /#overview\.active\s*\{\s*display:\s*grid/s);
  assert.match(styles, /\.customer-directory-grid\s*\{[^}]*display:\s*block/s);
  assert.match(styles, /\.pipeline\s*\{[^}]*grid-template-columns:\s*repeat\(6/s);
  assert.match(styles, /\.lead-profile-workspace\s*\{[^}]*grid-template-columns/s);
  assert.match(styles, /#workspace-tools \.task-row\.overdue/);
  assert.match(styles, /#workspace-tools \.note-card\s*\{[^}]*padding:\s*16px 18px/s);
  assert.match(styles, /@media screen and \(max-width: 767px\)[\s\S]*?#workspace-tools \.note-card\s*\{[^}]*padding:\s*18px 16px/s);
  assert.match(workspace, /priorityRank/);
  assert.match(workspace, /due-today/);
});

test("CRM launch polish standardizes controls, feedback states and iconography", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "launch-polish.css"), "utf8");
  const receipts = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "receipts.js"), "utf8");
  assert.match(html, /launch-polish\.css/);
  assert.ok(html.indexOf("ux-layout.css") < html.indexOf("launch-polish.css"));
  assert.match(html, /class="nav-icon"[^>]*>[\s\S]*?<svg/);
  assert.match(html, /data-mobile-more="contacts"[\s\S]*?<svg/);
  assert.doesNotMatch(html, /📷|⚙|◐|▧|▱|◇|◎|◷/);
  assert.match(styles, /--control-height:\s*38px/);
  assert.match(styles, /\.draft-head \.state\s*\{[^}]*flex:\s*0 0 auto/s);
  assert.match(styles, /\.loading-message::before\s*\{/);
  assert.match(styles, /\.receipt-capture\s*\{[^}]*background:\s*var\(--panel\)/s);
  assert.match(styles, /\.time-metric\.total::before\s*\{[^}]*background:\s*var\(--accent\)/s);
  assert.doesNotMatch(receipts, /▧/);
});

test("independent design audit removes duplicated hierarchy and scales dense collections", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "launch-polish.css"), "utf8");
  const documents = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "documents.js"), "utf8");
  const operations = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "operations.js"), "utf8");
  assert.match(html, /const titles=\{overview:"Oversikt"/);
  assert.doesNotMatch(html, /page-title"\)\.textContent=`Hei,/);
  assert.match(html, /scrollTo\(\{top:0,left:0,behavior:"auto"\}\)/);
  assert.match(styles, /#overview \.overview-panel\s*\{[^}]*min-height:\s*0/s);
  assert.match(styles, /\.nav #booking-count\s*\{[^}]*display:\s*none/s);
  assert.match(styles, /\.crm-row\.priority-lead[\s\S]*?background:\s*transparent\s*!important/);
  assert.match(documents, /const pageSize = 100/);
  assert.match(documents, /id="document-load-more"/);
  assert.match(documents, /matches\.slice\(0, renderLimit\)/);
  assert.match(operations, /Extended_Pictographic/);
});

test("CRM sidebar is compact, task grouped and keeps system details in settings", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "sidebar-redesign.css"), "utf8");
  const sidebar = html.match(/<aside class="sidebar">([\s\S]*?)<\/aside>/)?.[1] || "";

  assert.match(html, /sidebar-redesign\.css/);
  assert.ok(html.indexOf("launch-polish.css") < html.indexOf("sidebar-redesign.css"));
  assert.match(sidebar, />Oversikt<\/span>/);
  assert.match(sidebar, />Arbeidsflate<\/span>/);
  assert.match(sidebar, />Kunder og prosjekter<\/span>/);
  assert.match(sidebar, />Administrasjon<\/span>/);
  assert.match(sidebar, /id="profile-menu-trigger"/);
  assert.match(sidebar, /id="sidebar-integration-alert"[^>]*hidden/);
  assert.doesNotMatch(sidebar, /class="connection"/);
  assert.doesNotMatch(sidebar, /class="presence-card/);
  assert.doesNotMatch(sidebar, /id="profile-email"/);
  assert.match(html, /data-settings-panel="integrations"/);
  assert.match(html, /data-settings-panel="activity"/);
  assert.match(html, /id="connection-title"/);
  assert.match(html, /id="jotta-status"/);
  assert.match(html, /id="presence-list"/);
  assert.match(html, /Promise\.allSettled\(moduleJobs\)/);
  assert.match(html, /Promise\.allSettled\(\[window\.LokiDocuments\.init\(\),loadMailbox\(\)\]\)/);
  assert.match(styles, /--sidebar-width:\s*260px/);
  assert.match(styles, /\.nav-section button\s*\{[^}]*min-height:\s*42px/s);
  assert.match(styles, /@media screen and \(max-width: 767px\)/);
  assert.match(styles, /\.topbar \.push-toggle\s*\{[^}]*width:\s*42px/s);
  assert.match(styles, /\.topbar \.mobile-bell-icon svg\s*\{[^}]*stroke:\s*currentColor/s);
  assert.doesNotMatch(html, /class="primary overview-cta"/);
});

test("CRM owners can invite team members with server-enforced roles", () => {
  const root = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "crmplatform", "index.html"), "utf8");
  const login = fs.readFileSync(path.join(root, "crm-login.html"), "utf8");
  const invite = fs.readFileSync(path.join(root, "crm-invite", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(root, "crmplatform", "access-control.js"), "utf8");
  const endpoint = fs.readFileSync(path.join(root, "lib", "crm-access-handler.js"), "utf8");
  const studio = fs.readFileSync(path.join(root, "api", "studio.js"), "utf8");
  assert.match(html, /data-settings-panel="access"/);
  assert.match(html, /Administrator/);
  assert.match(html, /Medarbeider/);
  assert.match(html, /Lesetilgang/);
  assert.match(html, /data-owner-only/);
  assert.match(login, /id="email"[^>]+type="email"/);
  assert.match(invite, /Godta invitasjonen/);
  assert.match(invite, /accessAction=accept/);
  assert.match(client, /LokiCRMAccess/);
  assert.match(client, /crm-read-only/);
  assert.match(endpoint, /requireCrmAccess\(req, res, "manageUsers"\)/);
  assert.match(endpoint, /createScopedToken\(invite\.id, "crm-invite"/);
  assert.match(studio, /action === "access"/);
});

test("external booking portal shares the restrained Loki product identity", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "booking", "index.html"), "utf8");
  const script = fs.readFileSync(path.join(__dirname, "..", "booking", "booking.js"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "booking", "booking-polish.css"), "utf8");
  assert.match(html, /booking-polish\.css/);
  assert.match(html, /data-theme-icon[^>]*>[\s\S]*?<svg/);
  assert.doesNotMatch(html, />☾</);
  assert.match(script, /data-theme-icon.*innerHTML/s);
  assert.match(styles, /--accent:\s*#365f55/);
  assert.match(styles, /\.auth-card\s*\{[^}]*border-radius:\s*6px[^}]*box-shadow:\s*none/s);
  assert.match(styles, /\.calendar-card,[\s\S]*?border-radius:\s*6px/);
  assert.match(styles, /\.day-booking\.staff/);
  assert.match(styles, /env\(safe-area-inset-bottom\)/);
});

test("CRM overview is personalized and prioritizes user tasks and stale Formspree enquiries", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.js"), "utf8");
  assert.match(html, /id="overview-greeting"/);
  assert.match(html, /id="overview-tasks"/);
  assert.match(html, /id="overview-formspree"/);
  assert.match(html, /const ownerName=.*authenticatedUser\?\.name/);
  assert.match(html, /const isStaleFormspree=.*formspree.*lead\.stage==="Nytt lead"/);
  assert.match(html, /const isOverdueLead=.*followUpDate.*today/);
  assert.match(html, /24\*60\*60\*1000/);
  assert.match(workspace, /loki-workspace-updated/);
  assert.match(workspace, /getTasks:/);
  assert.match(workspace, /setTaskCompleted:/);
});

test("tokens cannot be reused for another purpose", () => {
  const token = auth.createToken("leon@lokilyd.no", "login", 60);
  assert.equal(auth.verifyToken(token, "session"), null);
});

test("customer audio shares use readable, expiring and unguessable short links", () => {
  const now = Date.parse("2026-11-17T12:00:00.000Z");
  const expiresAt = new Date(now + 14 * 86400000).toISOString();
  assert.equal(projectSlug("Léon Frick – EP 2027"), "leon-frick-ep-2027");
  const created = addAudioShareLink([], {
    kind: "playlist",
    subjectId: "playlist-123",
    projectName: "Léon Frick – EP 2027",
    expiresAt,
    createdBy: "leon@lokilyd.no",
  }, { now, suffix: "Ab3dE6gH9jK2" });
  assert.equal(created.record.slug, "leon-frick-ep-2027-Ab3dE6gH9jK2");
  assert.equal(resolveAudioShareLink(created.items, created.record.slug, now + 1000)?.subjectId, "playlist-123");
  assert.equal(resolveAudioShareLink(created.items, created.record.slug, Date.parse(expiresAt)), null);
  assert.equal(sanitizeAudioShareLink({ ...created.record, expiresAt: "not-a-date" }), null);
});

test("listening page resolves short project URLs while preserving legacy token links", () => {
  const root = path.join(__dirname, "..");
  const config = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  const listening = fs.readFileSync(path.join(root, "lytt", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(root, "api", "studio.js"), "utf8");
  assert.deepEqual(config.rewrites, [{ source: "/lytt/:slug([A-Za-z0-9_-]+)", destination: "/lytt/index.html" }]);
  assert.match(listening, /action=public-link&slug=/);
  assert.match(listening, /params\.get\("token"\)/);
  assert.match(listening, /params\.get\("playlist"\)/);
  assert.match(studio, /createShortAudioShare/);
  assert.match(studio, /"public-link"/);
  assert.doesNotMatch(studio, /\/lytt\/\?token=/);
  assert.doesNotMatch(studio, /\/lytt\/\?playlist=/);
});

test("email login challenges issue a six-digit code bound to email and browser", () => {
  const challenge = auth.createLoginChallenge("leon@lokilyd.no", 60);
  assert.match(challenge.code, /^\d{6}$/);
  assert.equal(auth.verifyToken(challenge.token, "login-code").email, "leon@lokilyd.no");

  const req = { headers: { cookie: `loki_crm_login_challenge=${encodeURIComponent(challenge.token)}` } };
  assert.equal(auth.verifyLoginCode(req, "leon@lokilyd.no", challenge.code).email, "leon@lokilyd.no");
  assert.equal(auth.verifyLoginCode(req, "charles@lokilyd.no", challenge.code), null);
  assert.equal(auth.verifyLoginCode(req, "leon@lokilyd.no", "000000"), null);
  assert.match(auth.loginChallengeCookie(challenge.token), /HttpOnly; Secure; SameSite=Strict; Max-Age=900/);
});

test("a valid emailed code creates an owner session and consumes the browser challenge", async () => {
  const handler = require("../api/crm/auth-request");
  const challenge = auth.createLoginChallenge("charles@lokilyd.no", 60);
  const result = { headers: {} };
  const req = {
    method: "POST",
    body: { email: "charles@lokilyd.no", code: challenge.code },
    headers: {
      cookie: `loki_crm_login_challenge=${encodeURIComponent(challenge.token)}`,
      "x-forwarded-for": "192.0.2.44",
    },
  };
  const res = {
    setHeader(name, value) { result.headers[name] = value; return this; },
    status(value) { result.status = value; return this; },
    json(value) { result.body = value; return value; },
  };
  await handler(req, res);
  assert.equal(result.status, 200);
  assert.equal(result.body.user.email, "charles@lokilyd.no");
  assert.equal(Array.isArray(result.headers["Set-Cookie"]), true);
  assert.match(result.headers["Set-Cookie"][0], /^loki_crm_session=/);
  assert.match(result.headers["Set-Cookie"][1], /^loki_crm_login_challenge=;/);
});

test("CRM owner sessions persist on a device and renew on a valid status check", async () => {
  assert.equal(auth.SESSION_MAX_AGE_SECONDS, 60 * 60 * 24 * 400);
  const cookie = auth.sessionCookie("leon@lokilyd.no");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict; Max-Age=34560000/);
  const token = decodeURIComponent(cookie.split(";")[0].split("=")[1]);
  assert.equal(auth.verifyToken(token, "session").email, "leon@lokilyd.no");
  const handler = require("../api/crm/auth-status");
  const result = { headers: {} };
  await handler({ method: "GET", headers: { cookie: cookie.split(";")[0] } }, {
    setHeader(name, value) { result.headers[name] = value; return this; },
    status(value) { result.status = value; return this; },
    json(value) { result.body = value; return value; },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.user.email, "leon@lokilyd.no");
  assert.match(result.headers["Set-Cookie"], /^loki_crm_session=/);
});

test("mobile tasks shortcut uses the private CRM workspace and its own start URL", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "tasks.html"), "utf8");
  const script = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "tasks.js"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "crm-tasks.webmanifest"), "utf8"));
  assert.equal(manifest.start_url, "/crmplatform/tasks.html");
  assert.match(html, /rel="manifest" href="\/crm-tasks\.webmanifest"/);
  assert.match(html, /apple-mobile-web-app-title/);
  assert.match(script, /\/api\/crm\/auth-status/);
  assert.match(script, /\/api\/studio\?action=workspace/);
  assert.match(script, /method: "PATCH"/);
  assert.match(script, /method: "POST"/);
});

test("CRM login offers both an emailed one-time code and a secure link", () => {
  const login = fs.readFileSync(path.join(__dirname, "..", "crm-login.html"), "utf8");
  const request = fs.readFileSync(path.join(__dirname, "..", "api", "crm", "auth-request.js"), "utf8");
  assert.match(login, /data-owner-email="leon@lokilyd\.no"/);
  assert.match(login, /data-owner-email="charles@lokilyd\.no"/);
  assert.match(login, /opptil 400 dager/);
  assert.match(login, /id="code-form"/);
  assert.match(login, /autocomplete="one-time-code"/);
  assert.match(login, /\/api\/crm\/auth-request/);
  assert.match(login, /Du kan også trykke på innloggingslenken/);
  assert.match(request, /Din engangskode til Loki Studio/);
  assert.match(request, /Logg inn med lenke/);
  assert.match(request, /verifyLoginCode/);
  assert.match(request, /clearLoginChallengeCookie/);
  assert.match(request, /presenceLogin/);
  assert.match(request, /sendOwnerLoginMail/);
  assert.doesNotMatch(request, /const \{ sendMail \}/);
});

test("CRM has a dedicated touch-safe mobile layout", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const mobile = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "mobile.css"), "utf8");
  assert.match(html, /crmplatform\/mobile\.css/);
  assert.match(mobile, /@media screen and \(max-width: 760px\)/);
  assert.match(mobile, /position: fixed !important/);
  assert.match(mobile, /safe-area-inset-bottom/);
  assert.match(mobile, /\.inbox-list-panel \{ max-height: 58dvh/);
  assert.match(mobile, /\.crm-category-switch[\s\S]*overflow-x: auto/);
  assert.match(mobile, /\.google-calendar-grid \{ min-width: 650px/);
  assert.match(mobile, /font-size: 16px !important/);
});

test("CRM mobile dashboard uses live state, one five-item navigation and real actions", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "mobile-dashboard.css"), "utf8");
  assert.match(html, /mobile-dashboard\.css/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /id="mobile-overdue-count"/);
  assert.match(html, /id="mobile-forms-count"/);
  assert.match(html, /id="mobile-tasks-count"/);
  assert.equal((html.match(/<button[^>]+data-mobile-nav=/g) || []).length, 5);
  for (const label of ["Oversikt", "Innboks", "Leads", "Oppgaver", "Mer"]) {
    assert.match(html, new RegExp(`<span>${label}<\\/span>`));
  }
  assert.match(html, /openOverdueFollowups/);
  assert.match(html, /openStaleForms/);
  assert.match(html, /openMyTasks/);
  assert.match(html, /openCustomerSearch\(true\)/);
  assert.match(html, /leadAttentionFilter==="overdue"/);
  assert.match(html, /String\(left\.followUpDate\)\.localeCompare/);
  assert.match(html, /mobileInboxCount\.hidden=unreadCount===0/);
  assert.match(styles, /@media screen and \(max-width: 767px\)/);
  assert.match(styles, /\.sidebar\s*\{\s*display: none !important/s);
  assert.match(styles, /\.mobile-primary-nav\s*\{[^}]*position: fixed/s);
  assert.match(styles, /grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(styles, /safe-area-inset-bottom/);
  assert.match(styles, /overflow-x: clip/);
  assert.match(styles, /min-height: 44px/);
});

test("customer listening tokens are scoped and expire independently of owner access", () => {
  const token = auth.createScopedToken("track-123", "audio-share", 60);
  assert.equal(auth.verifyScopedToken(token, "audio-share").subject, "track-123");
  assert.equal(auth.verifyScopedToken(token, "session"), null);
  assert.equal(auth.verifyToken(token, "audio-share"), null);
  const playlistToken = auth.createScopedToken("playlist-123", "audio-playlist-share", 60);
  assert.equal(auth.verifyScopedToken(playlistToken, "audio-playlist-share").subject, "playlist-123");
  assert.equal(auth.verifyScopedToken(playlistToken, "audio-share"), null);
  const realNow = Date.now;
  let now = realNow();
  try {
    Date.now = () => now;
    const shortLived = auth.createScopedToken("track-expiring", "audio-share", 60);
    now += 61_000;
    assert.equal(auth.verifyScopedToken(shortLived, "audio-share"), null);
  } finally {
    Date.now = realNow;
  }
});

test("project patches preserve chosen channels and enforce the 32-channel interface limit", () => {
  const patch = sanitizePatch([
    { channel: 1, source: "Vokal", microphone: "U87", phantom: true },
    { channel: 32, source: "Talkback", destination: "ADAT 32" },
    { channel: 33, source: "Skal avvises" },
  ]);
  assert.equal(patch.length, 2);
  assert.deepEqual(patch.map((row) => row.channel), [1, 32]);
  assert.equal(patch[0].source, "Vokal");
  assert.equal(patch[0].phantom, true);
  assert.equal(patch[1].destination, "ADAT 32");
  assert.deepEqual(sanitizePatch([]), []);
  assert.equal(sanitizePatch().length, 32);
});

test("projects sanitize status, email and patch data", () => {
  const project = sanitizeProject({
    name: "  Ny   singel  ",
    clientEmail: "ARTIST@EXAMPLE.COM",
    status: "Ikke gyldig",
    budgetHours: 80.25,
    patch: [{ channel: 2, source: "Kick in" }],
  });
  assert.equal(project.name, "Ny singel");
  assert.equal(project.clientEmail, "artist@example.com");
  assert.equal(project.status, "Planlegges");
  assert.equal(project.budgetHours, 80.25);
  assert.equal(project.patch.length, 1);
  assert.equal(project.patch[0].channel, 2);
  assert.equal(project.patch[0].source, "Kick in");
  assert.deepEqual(sanitizeProject({ patch: [] }, project).patch, []);
  assert.equal(sanitizeProject({ notes: "Oppdatert" }, project).budgetHours, 80.25);
  assert.equal(sanitizeProject({ budgetHours: "" }, project).budgetHours, 0);
});

test("projects can be archived and restored without losing their studio data", () => {
  const original = sanitizeProject({
    name: "Ferdig singel",
    notes: "Behold miksnotater",
    patch: [{ channel: 1, source: "Vokal" }],
    timeEntries: [{ id: "time-one", date: "2026-11-15", category: "Miks", hours: 2, worker: "Leon" }],
  });
  const archived = sanitizeProject({ archivedAt: "2026-11-15T14:00:00.000Z" }, original);
  assert.equal(archived.archivedAt, "2026-11-15T14:00:00.000Z");
  assert.equal(archived.notes, "Behold miksnotater");
  assert.equal(archived.patch[0].source, "Vokal");
  assert.equal(archived.timeEntries[0].hours, 2);
  assert.equal(sanitizeProject({ notes: "Oppdatert" }, archived).archivedAt, archived.archivedAt);
  assert.equal(sanitizeProject({ archivedAt: "" }, archived).archivedAt, "");
  assert.equal(sanitizeProject({ archivedAt: "ugyldig" }, original).archivedAt, "");
});

test("project workspace separates ongoing and finished projects", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio-console.css"), "utf8");
  assert.match(html, /data-project-view="active"[^>]*>Pågående/);
  assert.match(html, /data-project-view="archived"[^>]*>Ferdige/);
  assert.match(studio, /const projectArchived = \(project\) => Boolean\(project\?\.archivedAt\)/);
  assert.match(studio, /id="archive-project"/);
  assert.match(studio, /async function toggleProjectArchive/);
  assert.match(studio, /changes: \{ archivedAt: archiving \? new Date\(\)\.toISOString\(\) : "" \}/);
  assert.match(styles, /\.project-view-tabs\s*\{[^}]*grid-template-columns:\s*repeat\(2/s);
});

test("project workspace can add and remove patch channels up to 32", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  assert.match(html, /patch-dynamic\.css/);
  assert.match(studio, /id="add-patch-channel"/);
  assert.match(studio, /data-remove-channel/);
  assert.match(studio, /rows\.length >= 32/);
  assert.match(studio, /Array\.from\(\{ length: 32 \}/);
  assert.match(studio, /removeEmptyPatchChannels/);
});

test("project time entries keep billable studio categories and valid hours", () => {
  const entries = sanitizeTimeEntries([
    { id: "one", date: "2026-09-15", category: "Innspilling", hours: 2.5, worker: "Leon", notes: "Vokal" },
    { id: "two", date: "2026-09-16", category: "Editering", hours: 1.25, worker: "Charles" },
    { id: "three", date: "2026-09-17", category: "Miks", hours: 3, worker: "Leon" },
    { id: "invalid-category", category: "Mastering", hours: 4 },
    { id: "invalid-hours", category: "Miks", hours: 25 },
  ]);
  assert.deepEqual(entries.map((entry) => entry.category), ["Innspilling", "Editering", "Miks"]);
  assert.deepEqual(entries.map((entry) => entry.hours), [2.5, 1.25, 3]);
  assert.equal(entries[0].notes, "Vokal");
  assert.equal(totalProjectHours({ timeEntries: entries }), 6.75);
  assert.equal(totalProjectHours({ timeEntries: [{ hours: 2 }, { hours: 1.5 }, { hours: -1 }, { hours: "ugyldig" }] }), 3.5);
  assert.equal(totalProjectHours(), 0);
  assert.equal(projectHourBudget({ budgetHours: "80.126" }), 80.13);
  assert.equal(projectHourBudget({ budgetHours: -4 }), 0);
});

test("project workspace exposes per-project time logging and backup", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  const customerPlayer = fs.readFileSync(path.join(__dirname, "..", "lytt", "index.html"), "utf8");
  assert.match(html, /project-time\.css/);
  assert.match(studio, /Timer på prosjektet/);
  assert.match(studio, /Innspilling/);
  assert.match(studio, /Editering/);
  assert.match(studio, /data-delete-time/);
  assert.match(studio, /data-project-disclosure="time"/);
  assert.match(studio, /Registrer timer og vis timelogg/);
  assert.match(studio, /timelogg\.csv/);
  assert.match(studio, /timeTotals\(project\)\.total/);
  assert.match(studio, /function projectHoursLabel\(project\)/);
  assert.match(studio, /Ingen timer registrert/);
  assert.match(studio, /project-hours-used/);
  assert.match(studio, /projectButtonHours\.textContent = projectHoursLabel\(project\)/);
  assert.match(studio, /id="project-hour-budget"/);
  assert.match(studio, /budgetHours: document\.getElementById\("project-hour-budget"\)\.value/);
  assert.doesNotMatch(customerPlayer, /timeEntries|Utført av|Innspilling|Editering/);
});

test("project workspace stores private outboard photos with mobile camera capture", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "project-images.css"), "utf8");
  assert.match(html, /project-images\.css/);
  assert.match(studio, /Outboard og chain-bilder/);
  assert.match(studio, /id="project-image-camera"[^>]*accept="image\/\*"[^>]*capture="environment"/);
  assert.match(studio, /action=project-image-upload/);
  assert.match(studio, /action=project-image-stream/);
  assert.match(studio, /data-save-project-image/);
  assert.match(studio, /data-delete-project-image/);
  assert.match(studio, /data-project-disclosure="outboard"/);
  assert.match(studio, /data-project-image-disclosure/);
  assert.match(css, /@media\(max-width:620px\)/);
});

test("projects keep only canonical Spotify reference tracks and playlists", () => {
  const references = sanitizeSpotifyReferences([
    { url: "https://open.spotify.com/playlist/37i9dQZF1DX4JAvHpjipBk?si=secret", title: "Miksepalett", note: "Rom og trommer" },
    { url: "spotify:track:4uLU6hMCjMI75M1A2tKUQC", title: "Vokalreferanse" },
    { url: "https://open.spotify.com/playlist/37i9dQZF1DX4JAvHpjipBk", title: "Duplikat" },
    { url: "https://evil.example/playlist/37i9dQZF1DX4JAvHpjipBk", title: "Avvises" },
  ]);
  assert.equal(references.length, 2);
  assert.equal(references[0].url, "https://open.spotify.com/playlist/37i9dQZF1DX4JAvHpjipBk");
  assert.equal(references[0].embedUrl, "https://open.spotify.com/embed/playlist/37i9dQZF1DX4JAvHpjipBk");
  assert.equal(references[0].note, "Rom og trommer");
  assert.equal(references[1].type, "track");
  assert.equal(parseSpotifyUrl("https://open.spotify.com/intl-no/album/4aawyAB9vmqN3uQ7FjRGTy").type, "album");
  assert.equal(parseSpotifyUrl("https://open.spotify.com.evil.example/track/4uLU6hMCjMI75M1A2tKUQC"), null);

  const project = sanitizeProject({ spotifyReferences: references });
  assert.equal(project.spotifyReferences.length, 2);
});

test("project workspace embeds Spotify references behind the CRM CSP", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  const vercel = fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8");
  assert.match(html, /spotify-references\.css/);
  assert.match(studio, /Referanselåter/);
  assert.match(studio, /spotify-reference-form/);
  assert.match(studio, /open\.spotify\.com\/embed/);
  assert.match(vercel, /frame-src https:\/\/open\.spotify\.com/);
});

test("Fiken customer exports become complete archived contact profiles", () => {
  const contacts = fikenContactsFromRows([
    {
      Navn: "VANARY AS",
      Kundenr: "10022",
      Orgnr: "930674958",
      "E-post": "POST@VANARY.NO",
      Telefon: "55555555",
      Adresse: "Testveien 1",
      Postnr: "5003",
      Poststed: "Bergen",
      Land: "Norge",
      Kontaktperson: "Kari Test",
    },
    { Navn: "VANARY RECORDS AS", Kundenr: "10023", Orgnr: "922182973", "E-post": "post@vanary.no" },
    { Navn: "Kunde uten kontaktkanal", Kundenr: "10024" },
  ]);
  assert.equal(contacts.length, 3);
  assert.deepEqual(contacts.map((contact) => contact.id), ["fiken-customer-10022", "fiken-customer-10023", "fiken-customer-10024"]);
  assert.equal(contacts[0].email, "POST@VANARY.NO");
  assert.equal(contacts[0].stage, "Ferdig");
  assert.equal(contacts[0].profileCompleted, true);
  assert.match(contacts[0].notes, /Organisasjonsnummer: 930674958/);
  assert.match(contacts[0].notes, /Kontaktperson: Kari Test/);
  assert.equal(contacts[2].preferredContact, "Ingen preferanse");
  assert.equal(decodeXlsxBase64(Buffer.from("xlsx").toString("base64")).toString(), "xlsx");
});

test("Fiken contacts keep stable external identifiers and no artificial follow-up", () => {
  const lead = sanitizeLead({
    name: "Fiken-kunde",
    source: "Fiken",
    stage: "Ferdig",
    externalSource: "Fiken",
    externalId: "10024",
    profileCompleted: true,
  });
  assert.equal(lead.externalSource, "Fiken");
  assert.equal(lead.externalId, "10024");
  assert.equal(lead.followUpDate, "");
  assert.equal(splitLeadViews([lead], []).leads.length, 1);
});

test("contact register exposes an authenticated Fiken XLSX importer", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "fiken-import.js"), "utf8");
  const api = fs.readFileSync(path.join(__dirname, "..", "api", "crm", "leads.js"), "utf8");
  assert.match(html, /id="import-fiken-contacts"/);
  assert.match(html, /accept="\.xlsx/);
  assert.match(client, /importFikenXlsx/);
  assert.match(client, /credentials: "same-origin"/);
  assert.match(api, /parseFikenContacts/);
  assert.match(api, /externalSource/);
});

test("Cold Call Pool keeps only safe public contact fields and gates outreach readiness", () => {
  const prospect = sanitizeProspect({
    name: "  Bergensbandet  ",
    artistName: "Bergensbandet",
    location: "Bergen",
    contactName: "Kari Booking",
    contactRole: "Bookingansvarlig",
    publicEmail: "BOOKING@BAND.NO",
    publicPhone: "+47 55 12 34 56",
    contactSourceUrl: "https://band.no/kontakt",
    instagramUrl: "https://instagram.com/bergensbandet",
    facebookUrl: "javascript:alert(1)",
    services: ["Innspilling", "Miks", "Ukjent"],
    status: "Klar for kontakt",
    contactBasis: "Ikke vurdert",
    adultConfirmed: false,
    needEvidence: "Har offentlig annonsert arbeid med en ny EP.",
  }, {}, "leon@lokilyd.no");
  assert.equal(prospect.name, "Bergensbandet");
  assert.equal(prospect.publicEmail, "booking@band.no");
  assert.equal(prospect.publicPhone, "+47 55 12 34 56");
  assert.equal(prospect.contactName, "Kari Booking");
  assert.equal(prospect.contactRole, "Bookingansvarlig");
  assert.equal(prospect.contactSourceUrl, "https://band.no/kontakt");
  assert.equal(prospect.facebookUrl, "");
  assert.deepEqual(prospect.services, ["Innspilling", "Miks"]);
  assert.equal(prospect.status, "Vurderes");
  assert.equal(prospect.score >= 70, true);
  assert.equal(cleanUrl("https://instagram.com/example", ["instagram.com"]).startsWith("https://instagram.com/"), true);
  assert.equal(cleanUrl("https://example.com/not-instagram", ["instagram.com"]), "");
  assert.equal(sanitizeProspect({ name: "Band B", publicPhone: "ring-me<script>" }).publicPhone, "");
});

test("Cold Call Pool deduplicates public identities and preserves suppression", () => {
  const blocked = sanitizeProspect({ name: "Band A", publicEmail: "hei@band.no", status: "Ikke kontakt", contactBasis: "Ikke kontakt" });
  const merged = mergeProspects([blocked], [{ name: "Band A ny", publicEmail: "hei@band.no", location: "Bergen", needEvidence: "Ny singel" }]);
  assert.equal(merged.prospects.length, 1);
  assert.equal(merged.prospects[0].status, "Ikke kontakt");
  assert.equal(merged.added, 0);
  assert.equal(prospectKey(merged.prospects[0]), "email:hei@band.no");
  assert.equal(prospectScore({ location: "Bergen", needEvidence: "Ny musikk", services: ["Miks"] }) > prospectScore({ location: "Oslo", services: [] }), true);
});

test("Cold Call Pool refresh preserves previously documented contact details", () => {
  const existing = sanitizeProspect({
    name: "Bandet",
    artistName: "Bandet",
    location: "Bergen",
    websiteUrl: "https://bandet.no",
    contactName: "Kari Booking",
    contactRole: "Manager",
    publicEmail: "booking@bandet.no",
    publicPhone: "+47 55 12 34 56",
    contactSourceUrl: "https://bandet.no/kontakt",
  });
  const incoming = { name: "Bandet", artistName: "Bandet", location: "Bergen", websiteUrl: "https://bandet.no" };
  const merged = mergeProspects([existing], [incoming], "system");
  assert.equal(merged.prospects.length, 1);
  assert.equal(merged.prospects[0].contactName, "Kari Booking");
  assert.equal(merged.prospects[0].publicEmail, "booking@bandet.no");
  assert.equal(merged.prospects[0].publicPhone, "+47 55 12 34 56");
});

test("Cold Call Pool recognizes Vercel runtime OIDC headers", () => {
  const summary = publicSummary([], [], { headers: { "x-vercel-oidc-token": "short-lived-test-token" } });
  assert.equal(summary.discoveryConfigured, true);
});

test("Cold Call Pool defaults to a Vercel free-tier compatible discovery model", () => {
  const configured = process.env.LEAD_DISCOVERY_MODEL;
  delete process.env.LEAD_DISCOVERY_MODEL;
  try {
    assert.equal(discoveryModel(false), "openai/gpt-5-nano");
    assert.equal(discoveryModel(true), "gpt-5-nano");
    process.env.LEAD_DISCOVERY_MODEL = "openai/custom-model";
    assert.equal(discoveryModel(false), "openai/custom-model");
  } finally {
    if (configured === undefined) delete process.env.LEAD_DISCOVERY_MODEL;
    else process.env.LEAD_DISCOVERY_MODEL = configured;
  }
});

test("document uploads use private safe paths and reject active web content", () => {
  const id = "document-123e4567-e89b-12d3-a456-426614174000";
  assert.equal(documentPathname(id, "Avtale 2026.pdf"), `loki-crm/documents/${id}/Avtale-2026.pdf`);
  assert.equal(documentPathname(id, "nettside.html"), "");
  assert.equal(documentPathname("short", "avtale.pdf"), "");
  assert.equal(sanitizeIndexedDocument({ path: "Passord /hemmelig.pdf" }), null);
  assert.equal(sanitizeIndexedDocument({ path: "Mikser (Cloud)/opptak.pdf" }), null);
  assert.equal(safeRelativePath("AS/../Passord/test.pdf"), "");
  assert.equal(safeRelativePath("/AS/test.pdf"), "");
  assert.equal(safeRelativePath("AS\\test.pdf"), "");
});

test("receipt uploads use private image or PDF paths and hide blob metadata", () => {
  const id = "receipt-123e4567-e89b-12d3-a456-426614174000";
  assert.equal(receiptPathname(id, "Kvittering Bergen.pdf"), `loki-crm/receipts/${id}/Kvittering-Bergen.pdf`);
  assert.equal(receiptContentType("kvittering.jpg"), "image/jpeg");
  assert.equal(receiptPathname(id, "kvittering.svg"), "");
  assert.equal(receiptPathname("receipt-short", "kvittering.pdf"), "");
  const stored = sanitizeReceiptUpload(
    { id, name: "Kvittering Bergen.pdf", size: 2048 },
    { pathname: receiptPathname(id, "Kvittering Bergen.pdf"), size: 2048, contentType: "application/pdf" },
    "leon@lokilyd.no",
  );
  assert.equal(stored.pathname, `loki-crm/receipts/${id}/Kvittering-Bergen.pdf`);
  assert.equal(publicReceipt(stored).pathname, undefined);
  assert.equal(publicReceipt(stored).uploadedBy, undefined);
  assert.equal(publicReceipt(stored).downloadable, true);
});

test("receipt scans preserve manual values and require human approval", () => {
  const id = "receipt-123e4567-e89b-12d3-a456-426614174000";
  const original = sanitizeReceipt({ id, name: "kvittering.jpg", supplier: "Manuelt navn", totalOre: 0 }, { id, name: "kvittering.jpg", pathname: receiptPathname(id, "kvittering.jpg"), uploadedBy: "leon@lokilyd.no" }, "leon@lokilyd.no");
  const scanned = mergeScan(original, {
    supplier: "AI-navn", receiptDate: "2026-10-12", totalOre: 129900, vatOre: 25980,
    currency: "NOK", category: "Utstyr", receiptNumber: "ABC-42", organizationNumber: "999888777",
    paymentMethod: "Kort", confidence: 91, warnings: ["Kontroller MVA"],
  });
  assert.equal(scanned.supplier, "Manuelt navn");
  assert.equal(scanned.totalOre, 129900);
  assert.equal(scanned.receiptDate, "2026-10-12");
  assert.equal(scanned.status, "Til kontroll");
  assert.equal(scanned.scanConfidence, 91);
  assert.deepEqual(scanned.scanWarnings, ["Kontroller MVA"]);
});

test("Bilag replaces the visible Fiken module with an iPhone camera flow", () => {
  const root = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "crmplatform", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(root, "crmplatform", "receipts.js"), "utf8");
  const styles = fs.readFileSync(path.join(root, "crmplatform", "receipts.css"), "utf8");
  const workspace = fs.readFileSync(path.join(root, "crmplatform", "workspace.js"), "utf8");
  const api = fs.readFileSync(path.join(root, "api", "crm", "receipts.js"), "utf8");
  assert.match(html, /data-view-target="economy"><span class="nav-icon"[^>]*><svg[\s\S]*?<\/svg><\/span><span class="nav-text">Bilag<\/span>/);
  assert.match(html, /id="receipt-camera-button"[^>]+for="receipt-camera-input"/);
  assert.match(html, /id="receipt-camera-input"[^>]+accept="image\/\*"[^>]+capture="environment"/);
  assert.match(html, /id="receipt-file-input"[^>]+application\/pdf/);
  assert.match(client, /\/api\/crm\/receipts/);
  assert.match(client, /uploadPresigned/);
  assert.match(client, /operation: "scan"/);
  assert.doesNotMatch(client, /receipt-camera-input"\)\.click\(\)/);
  assert.match(styles, /@media\(max-width:640px\)/);
  assert.match(styles, /min-height:56px/);
  assert.doesNotMatch(workspace, /loadFiken|refresh-fiken/);
  assert.match(api, /requireCrmAccess\(req, res, permission\)/);
  assert.match(api, /access: "private"/);
  assert.match(api, /store:false|scanReceipt/);
});

test("support scheme radar is removed from UI and background jobs", () => {
  const root = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "crmplatform", "index.html"), "utf8");
  const studioApi = fs.readFileSync(path.join(root, "api", "studio.js"), "utf8");
  const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
  assert.doesNotMatch(html, /Støtteordninger|STØTTERADAR|overview-funding|id="funding-grid"|funding\.js/);
  assert.doesNotMatch(studioApi, /funding-monitor|fundingMonitorHandler/);
  assert.doesNotMatch(vercel, /funding-sync/);
  assert.equal(fs.existsSync(path.join(root, "api", "crm", "funding-sync.js")), false);
});

test("CRM uploads queue a collision-safe Jottacloud copy", () => {
  const id = "document-123e4567-e89b-12d3-a456-426614174000";
  const name = "Ny avtale.pdf";
  const path = uploadArchivePath(id, name);
  const uploaded = sanitizeUploadedDocument(
    { id, name, path },
    { pathname: documentPathname(id, name), size: 80, contentType: "application/pdf" },
    "leon@lokilyd.no",
  );
  assert.equal(uploaded.path, path);
  assert.equal(publicDocument(uploaded).syncStatus, "pending");
  assert.equal(publicDocument(uploaded).downloadable, true);
  assert.equal(sanitizeUploadedDocument({ id, name, path: "AS/annet.pdf" }, { pathname: documentPathname(id, name), size: 80 }, "leon@lokilyd.no"), null);
  assert.equal(checkedJob({ id, name, path, version: uploaded.uploadedAt }, "upload").path, path);
  assert.throws(() => checkedJob({ id, name, path: "AS/annet.pdf", version: uploaded.uploadedAt }, "upload"));
});

test("Jottacloud bridge refuses symlinks that escape the synced root", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loki-jotta-test-"));
  try {
    const outside = os.tmpdir();
    fs.symlinkSync(outside, path.join(root, "link"));
    await assert.rejects(() => safeDestination(root, "link/avtale.pdf"));
    await assert.rejects(() => safeExistingFile(root, "link/not-a-file.pdf"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Jottacloud reindex preserves an uploaded row and its sync state", () => {
  const id = "document-123e4567-e89b-12d3-a456-426614174000";
  const name = "Avtale.pdf";
  const path = uploadArchivePath(id, name);
  const uploaded = sanitizeUploadedDocument({ id, name, path }, { pathname: documentPathname(id, name), size: 90 }, "charles@lokilyd.no");
  uploaded.jottaState = "synced";
  const refreshed = mergeDocumentIndex([{ path, name, size: 90, modifiedAt: "2026-09-28" }], [uploaded]);
  assert.equal(refreshed.length, 1);
  assert.equal(refreshed[0].id, id);
  assert.equal(refreshed[0].jottaState, "synced");
  assert.equal(publicDocument(refreshed[0]).jottacloudUrl.includes("CRM%20opplastinger"), true);
});

test("indexed documents get authenticated Jottacloud deep links", () => {
  const indexed = sanitizeIndexedDocument({ path: "Markedsføring/Avtale #1.pdf", size: 100 });
  const visible = publicDocument(indexed);
  assert.equal(visible.available, true);
  assert.equal(visible.downloadable, false);
  assert.equal(visible.status, "Jottacloud");
  assert.equal(
    visible.jottacloudUrl,
    "https://jottacloud.com/web/sync/list/name/Loki%20Lydstudio/Dokumenter%20%28Cloud%29/Markedsf%C3%B8ring/Avtale%20%231.pdf",
  );
  assert.equal(jottacloudDocumentUrl("Passord/hemmelig.pdf"), "");
  const legacyVisible = publicDocument({ ...indexed, source: undefined, note: "Gammel indeksrad" });
  assert.equal(legacyVisible.available, true);
  assert.equal(legacyVisible.jottacloudUrl, visible.jottacloudUrl);
});

test("recent document opens are private, deduplicated and survive index refresh", () => {
  const first = sanitizeIndexedDocument({ path: "Avtaler/Studio.pdf", size: 100, modifiedAt: "2026-09-01" });
  const second = sanitizeIndexedDocument({ path: "Markedsføring/Plan.pdf", size: 200, modifiedAt: "2026-09-02" });
  const firstTime = "2026-09-29T08:00:00.000Z";
  const secondTime = "2026-09-29T09:00:00.000Z";
  let opens = recordDocumentOpen([], first.id, "Leon@lokilyd.no", firstTime);
  opens = recordDocumentOpen(opens, second.id, "charles@lokilyd.no", secondTime);
  opens = recordDocumentOpen(opens, first.id, "leon@lokilyd.no", secondTime);
  assert.equal(opens.length, 2);
  assert.equal(opens[0].openedBy, "leon@lokilyd.no");
  const refreshed = mergeDocumentIndex([
    { path: first.path, size: 100, modifiedAt: "2026-09-03" },
    { path: second.path, size: 200, modifiedAt: "2026-09-03" },
  ], [first, second]);
  const visible = publicDocumentsWithOpens(refreshed, opens);
  assert.equal(visible[0].lastOpenedAt, secondTime);
  assert.equal(visible[1].lastOpenedAt, secondTime);
  assert.equal("openedBy" in visible[0], false);
  assert.equal(recordDocumentOpen(opens, "not-valid", "leon@lokilyd.no").length, 2);
});

test("document list sorts opened files first and tracks both CRM and Jottacloud links", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "documents.js"), "utf8");
  assert.match(script, /dateValue\(right\.lastOpenedAt\) - dateValue\(left\.lastOpenedAt\)/);
  assert.match(script, /data-track-document=/);
  assert.match(script, /action=opened/);
  assert.match(script, /Sist åpnet/);
});

test("new recent-open collections treat missing Blob metadata as an empty collection", () => {
  assert.equal(isMissingBlobError(new Error("Vercel Blob: The requested blob does not exist")), true);
  assert.equal(isMissingBlobError(new Error("Vercel Blob: Permission denied")), false);
});

test("document reindexing preserves private uploads without exposing storage metadata", () => {
  const path = "Avtaler/Studioavtale.pdf";
  const indexed = mergeDocumentIndex([{ path, name: "Studioavtale.pdf", type: "PDF", size: 100, modifiedAt: "2026-09-01" }], []);
  const pathname = documentPathname(indexed[0].id, indexed[0].name);
  const uploaded = sanitizeUploadedDocument(
    { id: indexed[0].id, name: indexed[0].name, path },
    { pathname, size: 100, contentType: "application/pdf" },
    "leon@lokilyd.no",
    indexed[0],
  );
  const refreshed = mergeDocumentIndex([{ path, name: "Studioavtale.pdf", type: "PDF", size: 100, modifiedAt: "2026-09-02" }], [uploaded]);
  assert.equal(refreshed[0].pathname, pathname);
  assert.equal(refreshed[0].status, "Tilgjengelig");
  const visible = publicDocument(refreshed[0]);
  assert.equal(visible.available, true);
  assert.equal("pathname" in visible, false);
  assert.equal("uploadedBy" in visible, false);
});

test("a changed Jottacloud document queues refresh while its old CRM copy stays readable", () => {
  const [indexed] = mergeDocumentIndex([{ path: "AS/Avtale.pdf", name: "Avtale.pdf", size: 100, modifiedAt: "2026-09-01" }], []);
  const linked = sanitizeUploadedDocument(
    { id: indexed.id, name: indexed.name, path: indexed.path },
    { pathname: documentPathname(indexed.id, indexed.name), size: 100 },
    "leon@lokilyd.no", indexed,
  );
  const [changed] = mergeDocumentIndex([{ path: indexed.path, name: indexed.name, size: 120, modifiedAt: "2026-09-28" }], [linked]);
  assert.equal(changed.pathname, linked.pathname);
  assert.ok(changed.jottaImportRequestedAt);
  assert.equal(publicDocument(changed).importPending, true);
  assert.equal(publicDocument(changed).downloadable, true);
});

test("project exports include only selected project files and no private blob details", () => {
  const projects = [
    { id: "project-1", name: "Første", patch: [], spotifyReferences: [{ id: "spotify-1", title: "Miksereferanser", type: "playlist", spotifyId: "37i9dQZF1DX4JAvHpjipBk", url: "https://open.spotify.com/playlist/37i9dQZF1DX4JAvHpjipBk", embedUrl: "https://open.spotify.com/embed/playlist/37i9dQZF1DX4JAvHpjipBk" }] },
    { id: "project-2", name: "Andre", patch: [] },
  ];
  const tracks = [
    { id: "track-1", projectId: "project-1", filename: "miks.wav", title: "Miks", version: "V1", size: 120, contentType: "audio/wav", pathname: "loki-crm/private/track-1", uploadedBy: "leon@lokilyd.no" },
    { id: "track-2", projectId: "project-2", filename: "demo.mp3", title: "Demo", version: "V2", size: 80, contentType: "audio/mpeg", pathname: "loki-crm/private/track-2", uploadedBy: "charles@lokilyd.no" },
  ];
  const comments = [{
    id: "comment-1",
    trackId: "track-1",
    timestampSeconds: 34,
    body: "Basstrommen er litt høy her.",
    authorName: "Kari",
    authorType: "customer",
    createdAt: "2026-09-14T07:00:00.000Z",
  }];
  const projectImages = [
    { id: "project-image-123e4567-e89b-12d3-a456-426614174000", projectId: "project-1", filename: "ssl-bus.jpg", gear: "SSL Bus Compressor", chainPosition: "Mixbus", settings: "Ratio 4:1", notes: "V1", size: 1200, contentType: "image/jpeg", pathname: "loki-crm/project-images/private.jpg", uploadedBy: "leon@lokilyd.no" },
    { id: "project-image-223e4567-e89b-12d3-a456-426614174000", projectId: "project-2", filename: "1176.jpg", gear: "1176", size: 900, contentType: "image/jpeg", pathname: "loki-crm/project-images/other.jpg", uploadedBy: "charles@lokilyd.no" },
  ];
  const audioPlaylists = [{ id: "playlist-123e4567-e89b-12d3-a456-426614174000", projectId: "project-1", title: "Album V3", trackIds: ["track-1"], createdAt: "2026-10-13T10:00:00.000Z", updatedAt: "2026-10-13T10:00:00.000Z", createdBy: "leon@lokilyd.no" }];
  const manifest = createProjectExport(projects, tracks, "project-1", comments, projectImages, audioPlaylists);
  assert.equal(manifest.scope, "project");
  assert.deepEqual(manifest.projects.map((project) => project.id), ["project-1"]);
  assert.deepEqual(manifest.files.map((file) => file.trackId), ["track-1"]);
  assert.equal(manifest.files[0].downloadUrl, "/api/studio?action=internal-stream&id=track-1");
  assert.equal("pathname" in manifest.projects[0].tracks[0], false);
  assert.equal("uploadedBy" in manifest.projects[0].tracks[0], false);
  assert.equal(JSON.stringify(manifest).includes("loki-crm/private"), false);
  assert.equal(manifest.projects[0].tracks[0].comments[0].timestampSeconds, 34);
  assert.equal(manifest.projects[0].spotifyReferences[0].title, "Miksereferanser");
  assert.deepEqual(manifest.imageFiles.map((file) => file.id), ["project-image-123e4567-e89b-12d3-a456-426614174000"]);
  assert.equal(manifest.projects[0].technicalImages[0].gear, "SSL Bus Compressor");
  assert.equal(manifest.imageFiles[0].downloadUrl.includes("project-image-stream"), true);
  assert.equal("pathname" in manifest.imageFiles[0], false);
  assert.equal("uploadedBy" in manifest.imageFiles[0], false);
  assert.equal(manifest.projects[0].deliveryPlaylists[0].title, "Album V3");
  assert.deepEqual(manifest.projects[0].deliveryPlaylists[0].trackIds, ["track-1"]);
  assert.equal("createdBy" in manifest.projects[0].deliveryPlaylists[0], false);
});

test("project deletion cascades to its audio and technical image metadata only", () => {
  const projects = [{ id: "project-1" }, { id: "project-2" }];
  const tracks = [
    { id: "track-1", projectId: "project-1" },
    { id: "track-2", projectId: "project-1" },
    { id: "track-3", projectId: "project-2" },
  ];
  const images = [{ id: "image-1", projectId: "project-1" }, { id: "image-2", projectId: "project-2" }];
  const deletion = planProjectDeletion(projects, tracks, "project-1", images);
  assert.deepEqual(deletion.attachedTracks.map((track) => track.id), ["track-1", "track-2"]);
  assert.deepEqual(deletion.remainingProjects.map((project) => project.id), ["project-2"]);
  assert.deepEqual(deletion.remainingTracks.map((track) => track.id), ["track-3"]);
  assert.deepEqual(deletion.attachedImages.map((image) => image.id), ["image-1"]);
  assert.deepEqual(deletion.remainingImages.map((image) => image.id), ["image-2"]);
  assert.equal(planProjectDeletion(projects, tracks, "missing"), null);
});

test("project technical images are private, typed and sanitized", () => {
  const id = "project-image-123e4567-e89b-12d3-a456-426614174000";
  const pathname = projectImagePathname(id, "SSL bus front.jpg");
  assert.equal(pathname, `loki-crm/project-images/${id}/SSL-bus-front.jpg`);
  const image = sanitizeProjectImage(
    { id, projectId: "project-1", filename: "SSL bus front.jpg", gear: "SSL\u0000 G-Bus", chainPosition: "Mixbus", settings: "Ratio 4:1", notes: "Miks V2" },
    { pathname, size: 2_500_000, contentType: "image/jpeg" },
    "leon@lokilyd.no",
  );
  assert.equal(image.gear, "SSL G-Bus");
  assert.equal(image.pathname, pathname);
  assert.equal(image.uploadedBy, "leon@lokilyd.no");
  assert.equal("pathname" in publicProjectImage(image), false);
  assert.equal("uploadedBy" in publicProjectImage(image), false);
  assert.equal(sanitizeProjectImage(
    { id, projectId: "project-1", filename: "unsafe.svg" },
    { pathname: `loki-crm/project-images/${id}/unsafe.svg`, size: 100, contentType: "image/svg+xml" },
    "leon@lokilyd.no",
  ), null);
});

test("client ZIP creates a valid archive response", async () => {
  const { downloadZip } = await import("client-zip");
  const archive = new Uint8Array(await downloadZip([{ name: "README.txt", input: "Hei", size: 4 }]).arrayBuffer());
  assert.deepEqual([...archive.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  assert.equal(new TextDecoder().decode(archive).includes("README.txt"), true);
});

test("audio metadata must match a private CRM pathname and supported audio type", () => {
  const id = "track-123e4567-e89b-12d3-a456-426614174000";
  assert.equal(audioPathname(id, "FØLA-NÅGE_DEMO.mp3"), `loki-crm/audio/${id}/FOLA-NAGE_DEMO.mp3`);
  const pathname = audioPathname(id, "Min miks.wav");
  assert.equal(pathname, `loki-crm/audio/${id}/Min-miks.wav`);
  const track = sanitizeTrack(
    { id, projectId: "project-1", filename: "Min miks.wav", pathname, title: "Min miks" },
    { pathname, size: 12_000_000, contentType: "audio/wav" },
    "leon@lokilyd.no",
  );
  assert.equal(track.filename, "Min-miks.wav");
  assert.equal(track.jottaSyncedAt, null);
  assert.equal(sanitizeTrack(
    { id, projectId: "project-1", filename: "Min miks.wav", pathname: "public/min-miks.wav" },
    { pathname: "public/min-miks.wav", size: 100, contentType: "audio/wav" },
    "leon@lokilyd.no",
  ), null);
});

test("audio feedback is timestamped, sanitized and scoped to one track", () => {
  const trackId = "track-123e4567-e89b-12d3-a456-426614174000";
  const customer = sanitizeAudioComment({
    trackId,
    timestampSeconds: 34.26,
    authorName: "  Kari  ",
    body: "  Basstrommen er litt høy her.  ",
  }, { type: "customer" });
  const studio = sanitizeAudioComment({
    trackId,
    timestampSeconds: -4,
    body: "Vi senker den 1 dB.",
  }, { type: "studio", email: "leon@lokilyd.no" });
  assert.equal(customer.timestampSeconds, 34.3);
  assert.equal(customer.authorName, "Kari");
  assert.equal(customer.body, "Basstrommen er litt høy her.");
  assert.equal(studio.authorName, "Leon");
  assert.equal(studio.timestampSeconds, 0);
  assert.equal(cleanTimestamp(100_000), 43_200);
  assert.deepEqual(commentsForTrack([customer, studio, { ...customer, trackId: "track-other" }], trackId).map((comment) => comment.id), [studio.id, customer.id]);
  assert.equal(sanitizeAudioComment({ trackId, authorName: "Kari", body: "" }, { type: "customer" }), null);
});

test("mix review decisions are version-scoped and preserve timestamped feedback snapshots", () => {
  const track = {
    id: "track-123e4567-e89b-12d3-a456-426614174000",
    projectId: "project-1",
    mixGroupId: "mix-123e4567-e89b-12d3-a456-426614174000",
    title: "Nordlys",
    filename: "Nordlys-V2.wav",
    version: "V2",
    uploadedAt: "2026-11-17T10:00:00.000Z",
    deliveryStatus: "awaiting_feedback",
  };
  const comment = sanitizeAudioComment({
    trackId: track.id,
    authorName: "Kari",
    body: "Vokalen må litt frem.",
    timestampSeconds: 34,
  }, { type: "customer" });
  const review = sanitizeAudioReview({
    action: "request_changes",
    customerName: "Kari",
    message: "Litt mer vokal i andre refreng.",
    clientRequestId: "request-12345678",
  }, { track, comments: [comment] });
  assert.equal(review.trackId, track.id);
  assert.equal(review.projectId, track.projectId);
  assert.equal(review.version, "V2");
  assert.equal(review.status, "changes_requested");
  assert.equal(review.comments[0].timestampSeconds, 34);
  assert.equal(publicAudioReview(review).comments[0].body, "Vokalen må litt frem.");
  assert.equal(sanitizeAudioReview({ action: "request_changes", customerName: "Kari", message: "", clientRequestId: "request-12345678" }, { track }), null);
  assert.equal(sanitizeAudioReview({ action: "approve", customerName: "", clientRequestId: "request-12345678" }, { track }), null);
  const state = reviewStateForTrack(track, [review]);
  assert.equal(state.status, "changes_requested");
  assert.equal(state.history.length, 1);
  const firstDecision = decideAudioReview([], review);
  assert.equal(firstDecision.result.created, true);
  assert.equal(decideAudioReview(firstDecision.items, review).result.created, false);
  const approval = sanitizeAudioReview({
    action: "approve",
    customerName: "Kari",
    clientRequestId: "approval-12345678",
  }, { track, comments: [comment] });
  const approvalDecision = decideAudioReview(firstDecision.items, approval);
  assert.equal(approvalDecision.result.created, true);
  assert.equal(reviewStateForTrack(track, approvalDecision.items).status, "approved");
  assert.equal(decideAudioReview(approvalDecision.items, { ...approval, clientRequestId: "approval-87654321" }).result.created, false);
  const afterApproval = decideAudioReview(approvalDecision.items, { ...review, clientRequestId: "changes-87654321" });
  assert.equal(afterApproval.error.status, 409);
  assert.equal(DELIVERY_STATUSES.approved, "Godkjent");
  assert.equal(normalizeDeliveryStatus("unsafe"), "awaiting_feedback");
});

test("each uploaded mix version starts a new approval cycle", () => {
  const id = "track-323e4567-e89b-12d3-a456-426614174000";
  const pathname = audioPathname(id, "Nordlys-V3.wav");
  const track = sanitizeTrack({
    id,
    projectId: "project-1",
    filename: "Nordlys-V3.wav",
    pathname,
    title: "Nordlys",
    version: "V3",
    mixGroupId: "mix-123e4567-e89b-12d3-a456-426614174000",
    previousVersionId: "track-223e4567-e89b-12d3-a456-426614174000",
  }, { pathname, size: 10_000, contentType: "audio/wav" }, "leon@lokilyd.no");
  assert.equal(track.deliveryStatus, "awaiting_feedback");
  assert.equal(track.mixGroupId, "mix-123e4567-e89b-12d3-a456-426614174000");
  assert.equal(track.previousVersionId, "track-223e4567-e89b-12d3-a456-426614174000");
  assert.equal(reviewStateForTrack(track, []).status, "awaiting_feedback");
});

test("audio delivery playlists preserve order and expose no owner metadata", () => {
  const first = "track-123e4567-e89b-12d3-a456-426614174000";
  const second = "track-223e4567-e89b-12d3-a456-426614174000";
  const playlist = sanitizeAudioPlaylist({
    id: "playlist-123e4567-e89b-12d3-a456-426614174000",
    projectId: "project-1",
    title: "  Album   V3  ",
    trackIds: [second, first, second, "unsafe"],
  }, {}, "leon@lokilyd.no");
  assert.equal(playlist.title, "Album V3");
  assert.deepEqual(playlist.trackIds, [second, first]);
  assert.deepEqual(cleanTrackIds([second, second, first]), [second, first]);
  assert.deepEqual(playlistTracks(playlist, [{ id: first }, { id: second }]).map((track) => track.id), [second, first]);
  assert.equal("createdBy" in publicAudioPlaylist(playlist), false);
  assert.equal(sanitizeAudioPlaylist({ projectId: "project-1", trackIds: [] }), null);
  const updated = sanitizeAudioPlaylist({ title: "Album V4", trackIds: [first] }, playlist, "charles@lokilyd.no");
  assert.equal(updated.id, playlist.id);
  assert.equal(updated.projectId, playlist.projectId);
  assert.equal(updated.createdAt, playlist.createdAt);
  assert.equal(updated.createdBy, "leon@lokilyd.no");
  assert.equal(updated.title, "Album V4");
  assert.deepEqual(updated.trackIds, [first]);
});

test("mix feedback is available in both internal and customer players", () => {
  const studioApi = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  const reviewModel = fs.readFileSync(path.join(__dirname, "..", "lib", "crm-audio-reviews.js"), "utf8");
  const internalScript = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  const customerPlayer = fs.readFileSync(path.join(__dirname, "..", "lytt", "index.html"), "utf8");
  assert.match(studioApi, /action === "audio-comments"/);
  assert.match(studioApi, /action === "public-comments"/);
  assert.match(studioApi, /audioComments: audioComments\.map/);
  assert.match(internalScript, /action=audio-comments/);
  assert.match(internalScript, /data-comment-capture/);
  assert.match(customerPlayer, /action=public-comments/);
  assert.match(customerPlayer, /TIDSSTEMPLET FEEDBACK/);
  assert.match(studioApi, /action === "audio-playlists"/);
  assert.match(studioApi, /action === "public-playlist-comments"/);
  assert.match(internalScript, /Lag én lenke med flere låter/);
  assert.match(internalScript, /data-project-disclosure="audio-playlists"/);
  assert.match(internalScript, /data-project-disclosure="audio-tracks"/);
  assert.match(internalScript, /data-delete-track/);
  assert.match(internalScript, /Slett lydfil/);
  assert.match(internalScript, /Opprett og kopier lenke/);
  assert.match(internalScript, /operation: "update"/);
  assert.match(internalScript, /Den eksisterende kundelenken viser nå de nye låtene/);
  assert.match(customerPlayer, /action=public-playlist-stream/);
  assert.match(customerPlayer, /selectPlaylistTrack/);
  assert.match(studioApi, /action === "public-review"/);
  assert.match(reviewModel, /clientRequestId/);
  assert.match(reviewModel, /Denne versjonen er allerede godkjent/);
  assert.match(internalScript, /Leveransehistorikk/);
  assert.match(internalScript, /data-track-status/);
  assert.match(internalScript, /audio-revision-of/);
  assert.match(customerPlayer, />Godkjenn miks</);
  assert.match(customerPlayer, />Be om endringer</);
  assert.match(customerPlayer, /Hva ønsker du endret\?/);
  assert.match(customerPlayer, /Miksen er godkjent\. Takk for tilbakemeldingen!/);
  assert.match(customerPlayer, /Tilbakemeldingen er sendt\. Vi tar en gjennomgang av ønskene dine\./);
  assert.match(studioApi, /projectHoursTotal: totalProjectHours\(project\)/);
  assert.match(studioApi, /projectHoursTotal: totalProjectHours\(context\.project\)/);
  assert.match(studioApi, /projectHoursBudget: projectHourBudget\(project\)/);
  assert.match(studioApi, /projectHoursBudget: projectHourBudget\(context\.project\)/);
  assert.match(customerPlayer, /TIMEFØRT PÅ PROSJEKTET/);
  assert.match(customerPlayer, /Ingen timer registrert/);
  assert.match(customerPlayer, /customer-hours-remaining/);
  assert.match(customerPlayer, /timer"} igjen/);
  assert.match(customerPlayer, /renderProjectHours\(data\.track\.projectHoursTotal,data\.track\.projectHoursBudget\)/);
  assert.match(customerPlayer, /renderProjectHours\(data\.playlist\.projectHoursTotal,data\.playlist\.projectHoursBudget\)/);
});

test("revision guidance is shared by the customer player and CRM settings", () => {
  const customerPlayer = fs.readFileSync(path.join(__dirname, "..", "lytt", "index.html"), "utf8");
  const crm = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const guideScript = fs.readFileSync(path.join(__dirname, "..", "assets", "js", "revision-guide.js"), "utf8");
  const guideStyles = fs.readFileSync(path.join(__dirname, "..", "assets", "css", "revision-guide.css"), "utf8");

  assert.match(guideScript, /Veiledning for revisjoner/);
  assert.match(guideScript, /En revisjon er én samlet runde med justeringer/);
  assert.match(guideScript, /Hva inngår normalt ikke i en revisjon\?/);
  assert.match(guideScript, /Du trenger ikke å bruke tekniske uttrykk/);
  assert.match(guideScript, /i henhold til avtalen/);
  assert.doesNotMatch(guideScript, /ubegrenset|gratis revisjon/i);
  assert.equal((customerPlayer.match(/data-revision-guide-open/g) || []).length, 2);
  assert.match(customerPlayer, /Hva innebærer en revisjon\?/);
  assert.match(customerPlayer, /Usikker på hva som inngår i en revisjon\?/);
  assert.match(customerPlayer, /data-revision-guide-dialog/);
  assert.match(customerPlayer, /assets\/js\/revision-guide\.js/);
  assert.match(crm, /data-settings-tab="deliveries"/);
  assert.match(crm, /data-settings-panel="deliveries"/);
  assert.match(crm, /data-revision-guide-content/);
  assert.match(crm, /endrer ikke antall revisjoner eller vilkårene/);
  assert.match(guideScript, /returnTarget\.focus\(\)/);
  assert.match(guideStyles, /@media \(max-width: 600px\)/);
  assert.match(guideStyles, /env\(safe-area-inset-bottom\)/);
});

test("project audio supports controlled multi-selection deletion", () => {
  const studioApi = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  const internalScript = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  const disclosureStyles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "disclosures.css"), "utf8");
  assert.match(internalScript, /data-select-track/);
  assert.match(internalScript, /data-select-all-tracks/);
  assert.match(internalScript, /data-delete-selected-tracks/);
  assert.match(internalScript, /JSON\.stringify\(\{ ids \}\)/);
  assert.match(internalScript, /removeDeletedTracksFromState/);
  assert.match(studioApi, /Array\.isArray\(req\.body\?\.ids\)/);
  assert.match(studioApi, /maksimalt 100 lydfiler/);
  assert.match(studioApi, /deletedIds: ids/);
  assert.match(disclosureStyles, /\.track-selection-toolbar/);
  assert.match(disclosureStyles, /\.track-card\.selected/);
});

test("mail defaults use TLS-compatible Domeneshop ports", () => {
  const config = mailConfig();
  assert.equal(config.imapHost, "imap.domeneshop.no");
  assert.equal(config.imapPort, 993);
  assert.equal(config.smtpHost, "smtp.domeneshop.no");
  assert.equal(config.smtpPort, 587);
});

test("transactional email uses Resend when its secret is configured", async () => {
  const originalFetch = global.fetch;
  process.env.RESEND_API_KEY = "test-resend-key";
  let request;
  global.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ id: "email_123" }) };
  };

  try {
    const result = await sendMail({
      from: "Loki Studio <post@lokilyd.no>",
      to: "leon@lokilyd.no",
      subject: "Test",
      text: "Hei",
      replyTo: "post@lokilyd.no",
    });
    assert.equal(result.provider, "resend");
    assert.equal(request.url, "https://api.resend.com/emails");
    assert.equal(request.options.headers.authorization, "Bearer test-resend-key");
    const body = JSON.parse(request.options.body);
    assert.deepEqual(body.to, ["leon@lokilyd.no"]);
    assert.equal(body.reply_to, "post@lokilyd.no");
  } finally {
    global.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
  }
});

test("CRM owner login clears a Resend suppression before sending and checks delivery", async () => {
  const originalFetch = global.fetch;
  process.env.RESEND_API_KEY = "test-resend-key";
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET" });
    if (url.includes("/suppressions/") && options.method === "DELETE") {
      return { ok: true, status: 200, json: async () => ({ object: "suppression" }) };
    }
    if (url.includes("/suppressions/")) {
      return { ok: true, status: 200, json: async () => ({ origin: "bounce" }) };
    }
    if (url === "https://api.resend.com/emails" && options.method === "POST") {
      return { ok: true, status: 200, json: async () => ({ id: "email_login_123" }) };
    }
    if (url === "https://api.resend.com/emails/email_login_123") {
      return { ok: true, status: 200, json: async () => ({ last_event: "delivered" }) };
    }
    throw new Error(`Unexpected fetch: ${options.method || "GET"} ${url}`);
  };

  try {
    const result = await sendOwnerLoginMail({
      from: "Loki Studio <post@lokilyd.no>",
      to: "leon@lokilyd.no",
      subject: "Kode",
      text: "123 456",
    }, "leon@lokilyd.no");
    assert.equal(result.provider, "resend");
    assert.equal(result.suppression.removed, true);
    assert.equal(result.suppression.origin, "bounce");
    assert.equal(result.deliveryEvent, "delivered");
    assert.deepEqual(calls.map(({ method, url }) => `${method} ${url}`), [
      "GET https://api.resend.com/suppressions/leon%40lokilyd.no",
      "DELETE https://api.resend.com/suppressions/leon%40lokilyd.no",
      "POST https://api.resend.com/emails",
      "GET https://api.resend.com/emails/email_login_123",
    ]);
  } finally {
    global.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
  }
});

test("Formspree submissions are prioritized and use the customer's reply-to address", () => {
  const message = classifyEnvelope({
    uid: 42,
    envelope: {
      from: [{ name: "Formspree", address: "noreply@formspree.io" }],
      replyTo: [{ name: "Ny Artist", address: "artist@example.com" }],
      subject: "New submission from Loki Lydstudio",
      messageId: "<form-42@example.com>",
      date: new Date("2026-09-12T08:00:00Z"),
    },
  });
  assert.equal(message.category, "formspree");
  assert.equal(message.email, "artist@example.com");
  assert.equal(message.isLead, true);
  assert.equal(message.priority, 100);
});

test("mail unread state follows the IMAP Seen flag", () => {
  const envelope = { from: [{ name: "Artist", address: "artist@example.com" }], subject: "Ny låt" };
  assert.equal(classifyEnvelope({ uid: 1, envelope, flags: new Set() }).unread, true);
  assert.equal(classifyEnvelope({ uid: 2, envelope, flags: new Set(["\\Seen"]) }).unread, false);
});

test("Formspree body fields enrich the editable lead profile", () => {
  const enrichment = inferLeadDetails({
    subject: "Ny melding fra kontaktskjema",
    body: "Hey there. name: Cesilie Helen email: Cesilie_Helen@Hotmail.com phone: +47 912 34 567 message: Jeg synger og vil spille inn vokal og få ferdig en låt. Submitted 08:31 AM - 07 September 2026 You are receiving this because you confirmed this email address on Formspree.",
  });
  assert.equal(enrichment.name, "Cesilie Helen");
  assert.equal(enrichment.email, "cesilie_helen@hotmail.com");
  assert.equal(enrichment.phone, "+4791234567");
  assert.equal(enrichment.role, "Artist");
  assert.equal(enrichment.project, "Jeg synger og vil spille inn vokal og få ferdig en låt.");
});

test("Jottacloud and DNB notifications are filtered unless restored manually", () => {
  const raw = {
    uid: 7,
    envelope: {
      from: [{ name: "Jottacloud", address: "notifications@jottacloud.com" }],
      subject: "Storage notification",
      messageId: "<jotta-7@example.com>",
    },
  };
  assert.equal(classifyEnvelope(raw).category, "irrelevant");
  assert.equal(classifyEnvelope(raw).isLead, false);
  assert.equal(classifyEnvelope(raw, "inbox").category, "customer");
});

test("generic suppliers, administrative subjects and mailing lists are filtered", () => {
  const supplier = classifyEnvelope({
    uid: 8,
    envelope: { from: [{ name: "Tripletex", address: "varsling@tripletex.no" }], subject: "Månedsrapport" },
  });
  const invoice = classifyEnvelope({
    uid: 9,
    envelope: { from: [{ name: "Leverandør", address: "billing@unknown-service.example" }], subject: "Ny faktura" },
  });
  const newsletter = classifyEnvelope({
    uid: 10,
    envelope: { from: [{ name: "Bransjenytt", address: "hei@bransjenytt.example" }], subject: "Denne ukens nyheter" },
    headers: Buffer.from("List-Unsubscribe: <https://bransjenytt.example/unsubscribe>\r\n"),
  });
  assert.equal(supplier.category, "irrelevant");
  assert.equal(invoice.category, "irrelevant");
  assert.equal(newsletter.category, "irrelevant");
  assert.match(newsletter.filterReason, /Nyhetsbrev/);
});

test("human studio enquiries remain in the customer pipeline", () => {
  const message = classifyEnvelope({
    uid: 11,
    envelope: {
      from: [{ name: "Mina Artist", address: "mina@example.com" }],
      subject: "Booking av innspilling og miks",
    },
  });
  assert.equal(message.category, "customer");
  assert.equal(message.isLead, true);
});

test("lead details are inferred conservatively from an email", () => {
  const inferred = inferLeadDetails({
    subject: "Forespørsel om produksjon",
    body: "Artistnavn: Neon Fjord Telefon: +47 412 34 567 Rolle: artist og produsent Nettside: https://neonfjord.no Instagram: https://instagram.com/neonfjord Sted: Bergen",
  });
  assert.equal(inferred.phone, "+4741234567");
  assert.equal(inferred.role, "Artist og produsent");
  assert.equal(inferred.artistName, "Neon Fjord");
  assert.equal(inferred.location, "Bergen");
  assert.equal(inferred.website, "https://neonfjord.no");
  assert.equal(inferred.social, "https://instagram.com/neonfjord");
  assert.equal(normalizePhone("ordre 123"), "");
});

test("lead pipeline follows inbox priority and keeps finished work below open leads", () => {
  const sorted = sortLeads([
    { id: "manual", source: "Manuelt", stage: "Nytt lead", receivedAt: "2026-09-12T12:00:00Z" },
    { id: "email", source: "E-post", stage: "Kontaktet", receivedAt: "2026-09-12T11:00:00Z" },
    { id: "older-email", source: "E-post", stage: "Nytt lead", receivedAt: "2026-09-12T09:00:00Z" },
    { id: "finished-form", source: "Formspree", category: "formspree", stage: "Ferdig", receivedAt: "2026-09-12T13:00:00Z" },
    { id: "booked", source: "E-post", stage: "Booket", receivedAt: "2026-09-12T08:00:00Z" },
    { id: "form", source: "Formspree", category: "formspree", stage: "Nytt lead", receivedAt: "2026-09-12T10:00:00Z" },
  ]);
  assert.deepEqual(sorted.map((lead) => lead.id), ["form", "email", "older-email", "booked", "manual", "finished-form"]);
  assert.equal(leadPriority(sorted[0]), 100);
  assert.equal(leadPriority(sorted[1]), 50);
  assert.equal(isOpenLead({ stage: "Booket" }), true);
  assert.equal(isOpenLead({ stage: "Ferdig" }), false);
});

test("mailbox preferences also suppress matching CRM leads", () => {
  const preferences = [
    { key: "abc123", category: "irrelevant", sender: "" },
    { key: "sender-rule", category: "irrelevant", sender: "varsling@example.com" },
    { key: "restored", category: "inbox", sender: "artist@example.com" },
  ];
  assert.equal(suppressedByMailPreference({ messageKey: "abc123", email: "artist@example.com" }, preferences), true);
  assert.equal(suppressedByMailPreference({ messageKey: "other", email: "VARSLING@example.com" }, preferences), true);
  assert.equal(suppressedByMailPreference({ messageKey: "restored", email: "artist@example.com" }, preferences), false);
  assert.equal(mailPreferenceForLead({ messageKey: "restored", email: "artist@example.com" }, preferences), "inbox");
});

test("manual customers persist in the customer register without an email address", () => {
  const customer = sanitizeLead({
    name: "  Ny studiokunde  ",
    phone: "+47 900 00 000",
    project: "Innspilling av demo",
    source: "Manuelt",
  });
  assert.equal(customer.name, "Ny studiokunde");
  assert.equal(customer.email, "");
  assert.equal(customer.phone, "+47 900 00 000");
  const views = splitLeadViews([customer], []);
  assert.deepEqual(views.leads.map((lead) => lead.id), [customer.id]);
  assert.equal(views.irrelevantLeads.length, 0);
});

test("lead enquiry type distinguishes studio jobs from rental enquiries without changing source priority", () => {
  const rental = sanitizeLead({
    name: "Rominteressert",
    email: "rom@example.no",
    project: "Ønsker å leie et rom",
    source: "Formspree",
    category: "formspree",
    enquiryType: "Utleie",
  });
  assert.equal(rental.enquiryType, "Utleie");
  assert.equal(rental.category, "formspree");
  assert.equal(rental.priority, 100);

  const updated = sanitizeLead({ project: "Studio D" }, rental);
  assert.equal(updated.enquiryType, "Utleie");
  assert.equal(updated.category, "formspree");

  const job = sanitizeLead({ name: "Artist", enquiryType: "Oppdrag" });
  assert.equal(job.enquiryType, "Oppdrag");
  assert.equal(sanitizeLead({ name: "Ugyldig", enquiryType: "Annet" }).enquiryType, "");
});

test("lead pipeline exposes enquiry classification in its filter and editable profile", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const profile = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "lead-profile.js"), "utf8");
  const api = fs.readFileSync(path.join(__dirname, "..", "api", "crm", "leads.js"), "utf8");
  assert.match(html, /id="lead-enquiry-filter"/);
  assert.match(html, /name="enquiryType"/);
  assert.match(html, /option value="Oppdrag"/);
  assert.match(html, /option value="Utleie"/);
  assert.match(html, /matchesEnquiryType/);
  assert.match(profile, /enquiryType: values\.enquiryType/);
  assert.match(api, /ENQUIRY_TYPES/);
});

test("shared tasks and meeting notes are normalized", () => {
  const task = sanitizeTask({ title: "  Følg opp artist  ", assignee: "Leon", priority: "Høy", dueDate: "2026-09-20" }, {}, "leon@lokilyd.no");
  assert.equal(task.title, "Følg opp artist");
  assert.equal(task.assignee, "Leon");
  assert.equal(task.priority, "Høy");
  const note = sanitizeNote({ type: "møte", title: "Ukemøte", content: "Neste steg", attendees: "Leon, Charles" }, {}, "charles@lokilyd.no");
  assert.equal(note.type, "møte");
  assert.equal(note.attendees, "Leon, Charles");
  const attachments = sanitizeNoteAttachments([
    { id: "document-12345678", name: " Referat.pdf ", type: "PDF", size: 2048 },
    { id: "document-12345678", name: "Duplikat.pdf", size: 42 },
    { id: "../unsafe", name: "Ugyldig.pdf", size: 42 },
  ]);
  assert.deepEqual(attachments, [{ id: "document-12345678", name: "Referat.pdf", type: "PDF", size: 2048 }]);
  const attachmentOnly = sanitizeNote({
    type: "møte",
    title: "Opplastet referat",
    content: "",
    attachments,
  }, {}, "leon@lokilyd.no");
  assert.equal(attachmentOnly.content, "");
  assert.equal(attachmentOnly.attachments.length, 1);
});

test("shared task list can filter by exact assignee", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.js"), "utf8");
  assert.match(html, /id="task-assignee-filter"/);
  assert.match(html, /Filtrer gjøremålslisten etter ansvarlig/);
  assert.match(workspace, /\["Alle", "Leon", "Charles", "Begge"\]/);
  assert.match(workspace, /task\.assignee === taskAssigneeFilter/);
  assert.match(workspace, /data-task-filter/);
});

test("completed tasks stay behind a dedicated task tab", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.js"), "utf8");
  const mobileHtml = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "tasks.html"), "utf8");
  const mobileClient = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "tasks.js"), "utf8");
  assert.match(html, /id="task-status-filter"/);
  assert.match(html, /Vis åpne eller fullførte oppgaver/);
  assert.match(html, /data-task-status="open"[^>]*aria-selected="true"/);
  assert.match(html, /data-task-status="completed"[^>]*aria-selected="false"/);
  assert.match(workspace, /let taskStatusFilter = "open"/);
  assert.match(workspace, /taskStatusFilter === "completed" \? task\.completed : !task\.completed/);
  assert.match(workspace, /data-task-status/);
  assert.match(mobileHtml, /data-filter="completed"[^>]*>Fullført/);
  assert.match(mobileClient, /filter === "completed" && task\.completed/);
  assert.doesNotMatch(mobileHtml, /data-filter="all"/);
});

test("clearing completed tasks cannot delete open tasks, notes or goals", () => {
  const items = [
    { id: "task-open", kind: "task", completed: false },
    { id: "task-done-1", kind: "task", completed: true },
    { id: "task-done-2", kind: "task", completed: true },
    { id: "note-keep", kind: "note", completed: true },
    { id: "goal-keep", kind: "goal", completed: true },
  ];
  const result = removeCompletedTasks(items);
  assert.equal(result.deletedCount, 2);
  assert.deepEqual(result.deletedIds, ["task-done-1", "task-done-2"]);
  assert.deepEqual(result.remaining.map((item) => item.id), ["task-open", "note-keep", "goal-keep"]);
});

test("workspace exposes bulk task cleanup and collapsed notes", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.js"), "utf8");
  const endpoint = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  assert.match(html, /id="task-clear-completed"[^>]*>Tøm fullførte/);
  assert.match(workspace, /operation: "delete-completed-tasks"/);
  assert.match(endpoint, /removeCompletedTasks\(items\)/);
  assert.match(workspace, /const expandedNotes = new Set\(\)/);
  assert.match(workspace, /data-note-toggle/);
  assert.match(workspace, /aria-expanded=/);
  assert.match(workspace, /note-detail[^>]+hidden/);
  assert.match(html, /id="note-create-disclosure"/);
  assert.match(html, /id="note-list-toggle"/);
  assert.match(workspace, /ordered\.slice\(0, 6\)/);
});

test("workspace notes accept private document attachments", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.js"), "utf8");
  const documents = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "documents.js"), "utf8");
  assert.match(html, /id="note-attachments"[^>]*type="file"[^>]*multiple/);
  assert.match(html, /valgfritt når et dokument er vedlagt/);
  assert.match(workspace, /LokiDocuments\.uploadFiles/);
  assert.match(workspace, /data-note-attachment-remove/);
  assert.match(workspace, /\/api\/crm\/documents\?action=download/);
  assert.match(documents, /window\.LokiDocuments = \{ init, uploadFiles \}/);
});

test("workspace tasks stay compact until their details are opened", () => {
  const workspace = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.js"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "workspace.css"), "utf8");
  assert.match(workspace, /const expandedTasks = new Set\(\)/);
  assert.match(workspace, /data-task-expand/);
  assert.match(workspace, /aria-controls="task-details-/);
  assert.match(workspace, /task-details[^>]+hidden/);
  assert.match(styles, /\.task-row\{align-items:center;padding:9px 11px\}/);
});

test("CRM push subscriptions are private, user-scoped and safely normalized", () => {
  const subscription = sanitizeSubscription({
    endpoint: "https://push.example.test/send/device-1",
    keys: { p256dh: "A_secure-public-key_123", auth: "auth_secret_123" },
    device: "  iPhone  ",
  }, "leon@lokilyd.no");
  assert.equal(subscription.userEmail, "leon@lokilyd.no");
  assert.equal(subscription.device, "iPhone");
  assert.equal(subscription.id.length, 32);
  assert.match(pushPublicKey(), /^[A-Za-z0-9_-]{80,100}$/);
  assert.equal(sanitizeSubscription({ endpoint: "http://push.example.test", keys: subscription.keys }, "leon@lokilyd.no"), null);
  assert.equal(sanitizeSubscription({ endpoint: subscription.endpoint, keys: subscription.keys }, "not-an-email"), null);
  assert.equal(sanitizeSubscription({ endpoint: subscription.endpoint, keys: subscription.keys }, "musiker@example.com").userEmail, "musiker@example.com");
  assert.deepEqual(publicSubscriptionStatus([subscription], "leon@lokilyd.no"), {
    subscribed: true,
    deviceCount: 1,
    devices: [{ id: subscription.id, device: "iPhone", updatedAt: subscription.updatedAt }],
  });
});

test("task push messages identify who created or completed the task", () => {
  const task = { id: "task-1", title: "Ring artisten", assignee: "Charles", completed: false };
  const created = taskNotification(null, task, "leon@lokilyd.no");
  assert.equal(actorName("leon@lokilyd.no"), "Leon");
  assert.match(created.body, /Leon la til/);
  assert.match(created.body, /Ansvarlig: Charles/);
  const completed = taskNotification(task, { ...task, completed: true }, "charles@lokilyd.no");
  assert.match(completed.title, /fullført/i);
  assert.match(completed.body, /Charles fullførte/);
  assert.equal(taskNotification(task, { ...task, priority: "Høy" }, "leon@lokilyd.no"), null);
  assert.equal(notificationPayload({ url: "https://evil.example/" }).url, "/crmplatform/");
});

test("native iPhone push devices require an authenticated CRM email and a valid APNs token", () => {
  const input = { token: "a".repeat(64), environment: "sandbox", device: "Leon iPhone" };
  const device = sanitizeNativeDevice(input, "leon@lokilyd.no");
  assert.equal(device.userEmail, "leon@lokilyd.no");
  assert.equal(device.environment, "sandbox");
  assert.ok(sanitizeNativeDevice({ ...input, token: "b".repeat(80) }, "leon@lokilyd.no"));
  assert.equal(sanitizeNativeDevice(input, "not-an-email"), null);
  assert.equal(sanitizeNativeDevice(input, "musiker@example.com").userEmail, "musiker@example.com");
  assert.equal(sanitizeNativeDevice({ ...input, token: "short" }, "leon@lokilyd.no"), null);
  assert.equal(sanitizeNativeDevice({ ...input, environment: "other" }, "leon@lokilyd.no"), null);
});

test("APNs bearer tokens use an ES256 signature", () => {
  const crypto = require("node:crypto");
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  process.env.APNS_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  process.env.APNS_KEY_ID = "TESTKEY123";
  process.env.APNS_TEAM_ID = "TESTTEAM12";
  const [header, claims, signature] = apnsBearerToken().split(".");
  assert.equal(JSON.parse(Buffer.from(header, "base64url")).alg, "ES256");
  assert.equal(JSON.parse(Buffer.from(claims, "base64url")).iss, "TESTTEAM12");
  assert.equal(crypto.verify("sha256", Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
  delete process.env.APNS_PRIVATE_KEY;
  delete process.env.APNS_KEY_ID;
  delete process.env.APNS_TEAM_ID;
});

test("CRM is installable and exposes user-activated iPhone and Android push", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "push.js"), "utf8");
  const worker = fs.readFileSync(path.join(__dirname, "..", "crm-sw.js"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "crm-manifest.webmanifest"), "utf8"));
  const studio = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  assert.match(html, /id="push-toggle"/);
  assert.match(html, /crm-manifest\.webmanifest/);
  assert.match(client, /Notification\.requestPermission/);
  assert.match(client, /registration\.pushManager\.subscribe/);
  assert.match(client, /Legg til på Hjem-skjermen/);
  assert.match(client, /aria-label", active \? "Pushvarsler er aktivert" : "Aktiver pushvarsler"/);
  assert.match(worker, /showNotification/);
  assert.match(worker, /notificationclick/);
  assert.match(studio, /action === "push"/);
  assert.match(studio, /taskNotification/);
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.scope, "/crmplatform/");
});

test("native CRM shells defer to the single web navigation on phones", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const iosApp = fs.readFileSync(path.join(__dirname, "..", "ios", "LokiCRM", "App", "LokiCRMApp.swift"), "utf8");
  const iosModel = fs.readFileSync(path.join(__dirname, "..", "ios", "LokiCRM", "App", "AppModel.swift"), "utf8");
  const android = fs.readFileSync(path.join(__dirname, "..", "android", "LokiCRM", "app", "src", "main", "java", "no", "lokilyd", "crm", "MainActivity.java"), "utf8");
  const androidManifest = fs.readFileSync(path.join(__dirname, "..", "android", "LokiCRM", "app", "src", "main", "AndroidManifest.xml"), "utf8");
  assert.match(html, /data-native-destination="tasks"/);
  assert.match(html, /data-native-destination="settings"/);
  assert.match(html, /const nativeCRM=/);
  assert.match(iosApp, /\.toolbar\(UIDevice\.current\.userInterfaceIdiom == \.phone \? \.hidden : \.visible, for: \.tabBar\)/);
  assert.match(iosModel, /applicationNameForUserAgent = "LokiCRMNative\/iOS"/);
  assert.match(iosModel, /url\.scheme == "lokicrm"/);
  assert.match(android, /LokiCRMNative\/Android/);
  assert.match(android, /"lokicrm"\.equals\(uri\.getScheme\(\)\)/);
  assert.match(android, /masthead\.setVisibility\(webNavigationVisible \? View\.VISIBLE : View\.GONE\)/);
  assert.match(android, /nav\.setVisibility\(webNavigationVisible \? View\.VISIBLE : View\.GONE\)/);
  assert.match(android, /MediaStore\.ACTION_IMAGE_CAPTURE/);
  assert.match(android, /CookieManager\.getInstance\(\)\.flush\(\)/);
  assert.match(androidManifest, /androidx\.core\.content\.FileProvider/);
  assert.match(androidManifest, /android:exported="false" \/>/);
});

test("internal savings goals calculate bounded progress", () => {
  const goal = sanitizeGoal({
    title: "  Tur til Dublin  ",
    type: "Sparemål",
    currentAmount: "7500",
    targetAmount: "25000",
    targetDate: "2027-04-01",
  }, {}, "leon@lokilyd.no");
  assert.equal(goal.title, "Tur til Dublin");
  assert.equal(goal.progress, 30);
  assert.equal(goal.completed, false);
  const completed = sanitizeGoal({ currentAmount: 30000 }, goal, "charles@lokilyd.no");
  assert.equal(completed.progress, 100);
  assert.equal(completed.completed, true);
  assert.equal(sanitizeGoal({ title: "" }), null);
});

test("rental register seeds separate Oskar and Oliver agreements and exact room totals", () => {
  const seeded = seedRentalItems("leon@lokilyd.no");
  const data = splitRentalItems(seeded);
  assert.equal(data.tenants.length, 12);
  assert.equal(data.rooms.length, 3);
  assert.equal(data.payments.length, 0);
  assert.equal(data.tenants.filter((tenant) => tenant.active).reduce((sum, tenant) => sum + tenant.monthlyRent, 0), 31_967);
  assert.equal(data.tenants.filter((tenant) => tenant.room === "Studio B").reduce((sum, tenant) => sum + tenant.monthlyRent, 0), 6_000);
  assert.equal(data.tenants.filter((tenant) => tenant.room === "Studio C").reduce((sum, tenant) => sum + tenant.monthlyRent, 0), 14_000);
  assert.equal(data.tenants.filter((tenant) => tenant.room === "Studio D").reduce((sum, tenant) => sum + tenant.monthlyRent, 0), 11_967);
  assert.equal(data.tenants.filter((tenant) => tenant.name === "Oskar").length, 1);
  assert.equal(data.tenants.filter((tenant) => tenant.name === "Oliver").length, 1);
  assert.notEqual(data.tenants.find((tenant) => tenant.name === "Oskar").id, data.tenants.find((tenant) => tenant.name === "Oliver").id);
  assert.equal(data.rooms.every((room) => room.issuedKeys === 0), true);
  assert.equal(JSON.stringify(seeded).includes("Daniel"), false);
  assert.equal(JSON.stringify(seeded).includes("Frydenbølien 19"), false);
});

test("duplicate rental tenant IDs are unlinked without losing payment history", () => {
  const sharedId = "tenant-oskar-oliver";
  const paid = sanitizePayment({ tenantId: sharedId, year: 2026, month: 11, paid: true, paidAt: "2026-11-03" }, {}, "leon@lokilyd.no");
  const items = [
    { ...sanitizeTenant({ id: sharedId, name: "Oskar", room: "Studio C", monthlyRent: 3500 }, {}, "leon@lokilyd.no"), kind: "tenant" },
    { ...sanitizeTenant({ id: sharedId, name: "Oliver", room: "Studio C", monthlyRent: 3500 }, {}, "leon@lokilyd.no"), kind: "tenant" },
    { ...paid, kind: "payment" },
  ];
  const repair = unlinkDuplicateTenantIds(items, "leon@lokilyd.no");
  const data = splitRentalItems(repair.items);
  const oskar = data.tenants.find((tenant) => tenant.name === "Oskar");
  const oliver = data.tenants.find((tenant) => tenant.name === "Oliver");
  assert.equal(repair.changed, true);
  assert.notEqual(oskar.id, oliver.id);
  assert.equal(data.payments.filter((payment) => payment.year === 2026 && payment.month === 11).length, 2);
  assert.equal(data.payments.find((payment) => payment.tenantId === oskar.id).paid, true);
  assert.equal(data.payments.find((payment) => payment.tenantId === oliver.id).paid, true);
  assert.equal(unlinkDuplicateTenantIds(repair.items, "leon@lokilyd.no").changed, false);
});

test("rental contacts, contracts, payments and room keys are sanitized", () => {
  const tenant = sanitizeTenant({
    name: "  Ny leietaker  ",
    room: "Studio C",
    monthlyRent: "4200",
    email: "KONTAKT@example.com",
    phone: "+47 900 00 000",
    contractPath: "AS/Kontrakter/Utleie/Studio C/Navn/signert.pdf",
  }, {}, "charles@lokilyd.no");
  assert.equal(tenant.name, "Ny leietaker");
  assert.equal(tenant.email, "kontakt@example.com");
  assert.equal(tenant.monthlyRent, 4200);
  assert.equal(tenant.contractStatus, "Kontrakt funnet");
  assert.equal(splitRentalItems([{ ...tenant, kind: "tenant" }]).tenants[0].contractUrl.includes("jottacloud.com/web/sync/list/name/"), true);
  assert.equal(cleanContractPath("AS/Kontrakter/Utleie/Arkiv_utflyttet/gammel.pdf"), "");
  assert.equal(cleanContractPath("../AS/Kontrakter/Utleie/avtale.pdf"), "");
  assert.equal(cleanJottacloudUrl("https://evil.example/contract.pdf"), "");

  const payment = sanitizePayment({ tenantId: tenant.id, year: 2026, month: 9, paid: true, paidAt: "2026-09-12" }, {}, "leon@lokilyd.no");
  assert.equal(payment.id, paymentId(tenant.id, 2026, 9));
  assert.equal(payment.paidAt, "2026-09-12");
  assert.equal(sanitizePayment({ tenantId: tenant.id, year: 2019, month: 13 }), null);

  const keys = sanitizeRoomKeys({ room: "Studio D", issuedKeys: 150 }, {}, "leon@lokilyd.no");
  assert.equal(keys.issuedKeys, 100);
  assert.equal(sanitizeRoomKeys({ room: "Studio X", issuedKeys: 1 }), null);
});

test("studio bookings validate times and reject overlaps", () => {
  const first = sanitizeBooking({
    title: "Artist – innspilling",
    date: "2026-09-20",
    startTime: "10:00",
    endTime: "14:00",
    service: "Innspilling",
    assignee: "Leon",
  }, {}, "leon@lokilyd.no");
  const overlap = sanitizeBooking({ title: "Ny økt", date: "2026-09-20", startTime: "13:30", endTime: "16:00" });
  const after = sanitizeBooking({ title: "Sen økt", date: "2026-09-20", startTime: "14:00", endTime: "16:00" });
  assert.equal(first.service, "Innspilling");
  assert.equal(first.assignee, "Leon");
  assert.equal(bookingConflict([first], overlap).id, first.id);
  assert.equal(bookingConflict([first], after), null);
  assert.equal(sanitizeBooking({ title: "Ugyldig", date: "2026-09-20", startTime: "15:00", endTime: "12:00" }), null);
});

test("quote totals are recalculated on the server", () => {
  const quote = sanitizeQuote({
    customerName: "Ny Artist",
    customerEmail: "ARTIST@example.com",
    projectName: "Singel",
    items: [
      { description: "Innspilling", quantity: 4, unit: "time", unitPrice: 550, lineTotal: 1 },
      { description: "Mastering", quantity: 1, unit: "låt", unitPrice: 750, lineTotal: 1 },
    ],
  }, {}, "charles@lokilyd.no");
  assert.equal(quote.customerEmail, "artist@example.com");
  assert.equal(quote.items[0].lineTotal, 2200);
  assert.equal(quote.total, 2950);
  assert.match(quote.number, /^L-\d{8}-[A-F0-9]{4}$/);
});

test("customer activities require a lead and details", () => {
  const activity = sanitizeActivity({ leadId: "lead-1", type: "Telefon", details: "Avtalte ny samtale fredag." }, {}, "leon@lokilyd.no");
  assert.equal(activity.type, "Telefon");
  assert.equal(activity.createdBy, "leon@lokilyd.no");
  assert.equal(sanitizeActivity({ leadId: "lead-1", details: "" }), null);
  assert.equal(sanitizeActivity({ details: "Mangler kunde" }), null);
});

test("Fiken summary remains read-only and totals unpaid invoices in øre", () => {
  const summary = summarizeFiken(
    { name: "Loki Lydstudio", slug: "loki", organizationNumber: "123456789" },
    [
      { invoiceId: 1, invoiceNumber: 1001, customer: { name: "Artist" }, gross: 125000, dueDate: "2020-01-01", settled: false },
      { invoiceId: 2, invoiceNumber: 1002, customer: { name: "Band" }, gross: 50000, dueDate: "2020-01-02", settled: true },
    ],
    [{ contactId: 1 }],
  );
  assert.equal(summary.readOnly, true);
  assert.equal(summary.metrics.unpaidCount, 1);
  assert.equal(summary.metrics.overdueCount, 1);
  assert.equal(summary.metrics.outstandingOre, 125000);
  assert.equal(summary.metrics.contactCount, 1);
});

test("Fiken OAuth grants are encrypted before private storage", () => {
  const grant = { access_token: "access-secret", refresh_token: "refresh-secret", expiresAt: Date.now() + 60_000 };
  const sealed = sealGrant(grant);
  assert.equal(sealed.includes("access-secret"), false);
  assert.deepEqual(openGrant(sealed), grant);
});

test("Google Calendar ICS dates preserve Oslo time and all-day dates", () => {
  const timed = parseIcsDate({ params: { TZID: "Europe/Oslo" }, value: "20260920T100000" });
  const allDay = parseIcsDate({ params: { VALUE: "DATE" }, value: "20260921" });
  assert.equal(timed.date.toISOString(), "2026-09-20T08:00:00.000Z");
  assert.equal(timed.localDate, "2026-09-20");
  assert.equal(timed.localTime, "10:00");
  assert.equal(allDay.allDay, true);
  assert.equal(allDay.localDate, "2026-09-21");
});

test("Google Calendar parser expands recurrence, exclusions and moved occurrences", () => {
  const source = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "X-WR-CALNAME:Loki testkalender",
    "BEGIN:VEVENT",
    "UID:single-event",
    "DTSTART;TZID=Europe/Oslo:20260920T100000",
    "DTEND;TZID=Europe/Oslo:20260920T120000",
    "SUMMARY:Studioøkt",
    "DESCRIPTION:Første linje\\nAndre linje",
    "LOCATION:Studio A",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:all-day-event",
    "DTSTART;VALUE=DATE:20260921",
    "DTEND;VALUE=DATE:20260922",
    "SUMMARY:Hele dagen",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:weekly-event",
    "DTSTART;TZID=Europe/Oslo:20260914T090000",
    "DTEND;TZID=Europe/Oslo:20260914T100000",
    "RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=MO",
    "EXDATE;TZID=Europe/Oslo:20260921T090000",
    "SUMMARY:Fast møte",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:weekly-event",
    "RECURRENCE-ID;TZID=Europe/Oslo:20260928T090000",
    "DTSTART;TZID=Europe/Oslo:20260929T130000",
    "DTEND;TZID=Europe/Oslo:20260929T140000",
    "SUMMARY:Flyttet møte",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const parsed = parseIcsCalendar(source, {
    from: "2026-09-01T00:00:00.000Z",
    to: "2026-10-10T00:00:00.000Z",
    now: new Date("2026-09-15T10:00:00.000Z"),
  });
  assert.equal(parsed.calendarName, "Loki testkalender");
  assert.deepEqual(parsed.events.map((event) => event.date), ["2026-09-14", "2026-09-20", "2026-09-21", "2026-09-29", "2026-10-05"]);
  assert.equal(parsed.events.some((event) => event.date === "2026-09-21" && event.title === "Fast møte"), false);
  assert.equal(parsed.events.find((event) => event.title === "Flyttet møte").startTime, "13:00");
  assert.equal(parsed.events.find((event) => event.title === "Hele dagen").allDay, true);
  assert.equal(parsed.events.find((event) => event.title === "Studioøkt").description, "Første linje\nAndre linje");
  assert.equal(parsed.events.every((event) => /^gcal-[a-f0-9]{24}$/.test(event.id)), true);
});

test("Google Calendar feed accepts only private Google ICS URLs", () => {
  const valid = calendarFeedUrl("https://calendar.google.com/calendar/ical/test%40group.calendar.google.com/private-token/basic.ics");
  assert.equal(valid.hostname, "calendar.google.com");
  assert.equal(calendarFeedUrl("http://calendar.google.com/calendar/ical/test/private-token/basic.ics"), null);
  assert.equal(calendarFeedUrl("https://calendar.google.com.evil.example/calendar/ical/test/private-token/basic.ics"), null);
  assert.equal(calendarFeedUrl("https://calendar.google.com/calendar/ical/test/public/basic.ics"), null);
});

test("CRM calendar UI uses an authenticated server feed without exposing its private URL", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const operations = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "operations.js"), "utf8");
  const studioApi = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  assert.match(html, /id="google-calendar-grid"/);
  assert.match(html, /id="calendar-previous"/);
  assert.match(html, /KOMMENDE AVTALER/);
  assert.match(operations, /action=google-calendar/);
  assert.match(operations, /calendarCursor/);
  assert.match(studioApi, /requireUser\(req, res\)/);
  assert.match(studioApi, /loadGoogleCalendar/);
  assert.doesNotMatch(html, /private-[a-z0-9_-]+\/basic\.ics/i);
  assert.doesNotMatch(operations, /private-[a-z0-9_-]+\/basic\.ics/i);
});

test("presence supports active CRM team members and expires quickly", () => {
  const now = new Date("2026-09-15T10:00:00.000Z");
  const leonLogin = presenceLogin("leon@lokilyd.no", {}, new Date("2026-09-15T09:30:00.000Z"));
  const charlesLogin = presenceLogin("charles@lokilyd.no", {}, new Date("2026-09-14T08:15:00.000Z"));
  const owners = presenceOwners();
  assert.deepEqual(owners.map((owner) => owner.name).sort(), ["Charles", "Leon"]);
  assert.equal(presenceCollection("leon@lokilyd.no"), "presence-leon");
  assert.match(presenceCollection("musiker@example.com"), /^presence-user-[a-f0-9]{20}$/);
  assert.equal(presenceHeartbeat("not-an-email", {}, now), null);

  const records = [
    presenceHeartbeat("leon@lokilyd.no", leonLogin, now),
    presenceHeartbeat("charles@lokilyd.no", charlesLogin, new Date(now.getTime() - ONLINE_WINDOW_MS - 1)),
    { email: "outside@example.com", name: "Ukjent", lastSeen: now.toISOString() },
  ];
  const guest = presenceHeartbeat("musiker@example.com", {}, now, "Mia Musiker");
  records.push(guest);
  const visible = presenceStatus(records, "leon@lokilyd.no", now, [...owners, { email: "musiker@example.com", name: "Mia Musiker" }]);
  assert.deepEqual(visible.map((owner) => owner.name), ["Leon", "Charles", "Mia Musiker"]);
  assert.equal(visible[0].online, true);
  assert.equal(visible[0].isCurrent, true);
  assert.equal(visible[0].lastLoginAt, leonLogin.lastLoginAt);
  assert.equal(visible[1].online, false);
  assert.equal(visible[1].lastLoginAt, charlesLogin.lastLoginAt);
  assert.equal(visible[2].online, true);
  const loggedOut = presenceOffline("leon@lokilyd.no", records[0], now);
  assert.equal(loggedOut.online, false);
  assert.equal(loggedOut.lastLoginAt, leonLogin.lastLoginAt);
});

test("CRM settings expose authenticated live presence without cluttering the sidebar", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "presence.js"), "utf8");
  const endpoint = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  const sidebar = html.match(/<aside class="sidebar">([\s\S]*?)<\/aside>/)?.[1] || "";
  assert.match(html, /id="presence-list"/);
  assert.match(html, /data-settings-panel="activity"/);
  assert.doesNotMatch(sidebar, /id="presence-list"/);
  assert.match(client, /\/api\/studio\?action=presence/);
  assert.match(client, /visibilitychange/);
  assert.match(client, /Sist pålogget/);
  assert.match(client, /name: "Leon"/);
  assert.match(client, /name: "Charles"/);
  assert.match(endpoint, /requireUser\(req, res\)/);
  assert.match(endpoint, /presenceStatus/);
  assert.doesNotMatch(client, /charles@lokilyd\.no|leon@lokilyd\.no/);
});

test("successful magic-link login records the actual login time", () => {
  const callback = fs.readFileSync(path.join(__dirname, "..", "api", "crm", "auth-callback.js"), "utf8");
  assert.match(callback, /presenceLogin/);
  assert.match(callback, /writeCollection/);
  assert.match(callback, /Could not record CRM login/);
});

test("tenant booking accounts are limited to Studio C or Studio D", () => {
  const account = sanitizeTenantAccount({ name: "  Ola   Musiker ", email: "OLA@EXAMPLE.COM", studio: "Studio C" });
  assert.equal(account.name, "Ola Musiker");
  assert.equal(account.email, "ola@example.com");
  assert.equal(account.studio, "Studio C");
  assert.equal(account.status, "pending");
  assert.equal(account.emailOnNewBooking, false);
  assert.equal(sanitizeTenantAccount({ name: "Ugyldig", email: "u@example.com", studio: "Studio B" }), null);
  assert.deepEqual(Object.keys(publicTenantAccount(account)).sort(), ["canSwitchStudios", "email", "emailOnNewBooking", "id", "name", "status", "studio"]);
  assert.equal(publicTenantAccount(account).canSwitchStudios, false);
});

test("only approved Loki accounts can switch between Studio C and Studio D", () => {
  const leon = sanitizeTenantAccount({ name: "Leon Frick", email: "leon.frick@live.no", studio: "Studio C", status: "approved" });
  const charles = sanitizeTenantAccount({ name: "Charles Wise", email: "charles@lokilyd.no", studio: "Studio D", status: "approved" });
  const tenant = sanitizeTenantAccount({ name: "Kari", email: "kari@example.com", studio: "Studio C", status: "approved" });
  const imitator = sanitizeTenantAccount({ name: "Leon Frick", email: "other@example.com", studio: "Studio C", status: "approved" });
  assert.equal(canSwitchStudios(leon), true);
  assert.equal(publicTenantAccount(leon).canSwitchStudios, true);
  assert.equal(studioForAccount(leon, "Studio D"), "Studio D");
  assert.equal(studioForAccount(charles, "Studio C"), "Studio C");
  assert.equal(studioForAccount(leon), "Studio C");
  assert.equal(studioForAccount(leon, "Studio B"), "");
  assert.equal(studioForAccount(tenant, "Studio D"), "");
  assert.equal(studioForAccount(tenant, "Studio C"), "Studio C");
  assert.equal(studioForAccount(imitator, "Studio D"), "");
  assert.equal(canSwitchStudios({ ...leon, status: "suspended" }), false);
  const bookingD = sanitizeTenantBooking({ title: "Studio D-økt", date: "2099-10-20", startTime: "10:00", endTime: "12:00" }, { ...leon, studio: studioForAccount(leon, "Studio D") });
  assert.equal(bookingD.studio, "Studio D");
  assert.equal(publicTenantBooking(bookingD, { ...leon, studio: "Studio D" }).deletable, true);
});

test("new booking emails go only to opted-in approved members of that studio", () => {
  const approvedC = sanitizeTenantAccount({ name: "Kari", email: "kari@example.com", studio: "Studio C", status: "approved" });
  const optedC = sanitizeTenantAccount({}, { ...approvedC, emailOnNewBooking: true });
  const notOptedC = sanitizeTenantAccount({ name: "Ola", email: "ola@example.com", studio: "Studio C", status: "approved" });
  const approvedD = sanitizeTenantAccount({ name: "Dina", email: "dina@example.com", studio: "Studio D", status: "approved" });
  const optedD = sanitizeTenantAccount({}, { ...approvedD, emailOnNewBooking: true });
  const pendingC = sanitizeTenantAccount({ name: "Per", email: "per@example.com", studio: "Studio C", status: "pending" });
  const optedPendingC = sanitizeTenantAccount({}, { ...pendingC, emailOnNewBooking: true });
  const staffC = sanitizeTenantAccount({ name: "Leon Frick", email: "leon.frick@live.no", studio: "Studio C", status: "approved" });
  const optedStaffC = sanitizeTenantAccount({}, { ...staffC, emailOnNewBooking: true });
  assert.equal(publicTenantAccount(optedC).emailOnNewBooking, true);
  assert.deepEqual(bookingNotificationRecipients([notOptedC, optedC, optedD, optedPendingC], { studio: "Studio C" }).map((item) => item.email), ["kari@example.com"]);
  assert.deepEqual(bookingNotificationRecipients([notOptedC, optedC, optedD, optedPendingC, optedStaffC], { studio: "Studio D" }).map((item) => item.email), ["dina@example.com", "leon.frick@live.no"]);
});

test("approved tenant accounts use a separate signed login challenge and session cookie", () => {
  const account = sanitizeTenantAccount({ name: "Dina", email: "dina@example.com", studio: "Studio D", status: "approved" });
  const challenge = createTenantLoginChallenge(account, 60);
  assert.match(challenge.code, /^\d{6}$/);
  const request = { headers: { cookie: `loki_booking_challenge=${encodeURIComponent(challenge.token)}` } };
  assert.equal(verifyTenantLoginCode(request, account.email, challenge.code).accountId, account.id);
  assert.equal(verifyTenantLoginCode(request, "annen@example.com", challenge.code), null);
  assert.match(tenantSessionCookie(account), /^loki_booking_session=/);
  assert.match(tenantSessionCookie(account), /HttpOnly; Secure; SameSite=Strict/);
  assert.equal(SESSION_MAX_AGE_SECONDS, 60 * 60 * 24 * 400);
  assert.match(tenantSessionCookie(account), /Max-Age=34560000/);
  assert.equal(createTenantLoginChallenge({ ...account, status: "pending" }), null);
});

test("tenant sessions remain valid on the same device but account changes revoke them", async () => {
  const account = sanitizeTenantAccount({ name: "Kari", email: "kari@example.com", studio: "Studio C", status: "approved" });
  const token = createTenantSessionToken(account);
  const request = { headers: { cookie: `loki_booking_session=${encodeURIComponent(token)}` } };
  assert.equal(tenantSessionFromRequest(request).accountId, account.id);
  const { tenantForRequest } = require("../lib/tenant-booking-handler")._test;
  assert.equal((await tenantForRequest(request, [account])).id, account.id);
  assert.equal(await tenantForRequest(request, [{ ...account, status: "suspended" }]), null);
  assert.equal(await tenantForRequest(request, [{ ...account, sessionVersion: 1 }]), null);
  assert.equal(await tenantForRequest(request, [{ ...account, studio: "Studio D" }]), null);
});

test("tenant bookings collide only inside their own studio", () => {
  const accountC = sanitizeTenantAccount({ name: "C-bruker", email: "c@example.com", studio: "Studio C", status: "approved" });
  const accountD = sanitizeTenantAccount({ name: "D-bruker", email: "d@example.com", studio: "Studio D", status: "approved" });
  const bookingC = sanitizeTenantBooking({ title: "Øving", date: "2026-10-10", startTime: "10:00", endTime: "12:00" }, accountC);
  const overlapC = sanitizeTenantBooking({ title: "Produksjon", date: "2026-10-10", startTime: "11:30", endTime: "13:00" }, accountC);
  const sameTimeD = sanitizeTenantBooking({ title: "Miks", date: "2026-10-10", startTime: "11:30", endTime: "13:00" }, accountD);
  assert.equal(tenantBookingConflict([bookingC], overlapC).id, bookingC.id);
  assert.equal(tenantBookingConflict([bookingC], sameTimeD), null);
  assert.equal(bookingC.studio, "Studio C");
  assert.equal(sanitizeTenantBooking({ title: "Baklengs", date: "2026-10-10", startTime: "14:00", endTime: "13:00" }, accountC), null);
});

test("tenant booking ownership enables edits only for the creator in the same studio", () => {
  const owner = sanitizeTenantAccount({ name: "Kari", email: "kari@example.com", studio: "Studio C", status: "approved" });
  const studioMate = sanitizeTenantAccount({ name: "Ola", email: "ola@example.com", studio: "Studio C", status: "approved" });
  const otherStudio = sanitizeTenantAccount({ name: "Dina", email: "dina@example.com", studio: "Studio D", status: "approved" });
  const original = sanitizeTenantBooking({ title: "Øving", date: "2026-10-20", startTime: "10:00", endTime: "12:00" }, owner);
  const edited = sanitizeTenantBooking({ title: "Øving og opptak", startTime: "11:00", endTime: "13:00" }, owner, original);
  assert.equal(edited.id, original.id);
  assert.equal(edited.createdAt, original.createdAt);
  assert.equal(edited.createdById, owner.id);
  assert.equal(tenantBookingOwnedByAccount(original, owner), true);
  assert.equal(tenantBookingOwnedByAccount(original, studioMate), false);
  assert.equal(tenantBookingOwnedByAccount(original, otherStudio), false);
  assert.equal(publicTenantBooking(original, owner).editable, true);
  assert.equal(publicTenantBooking(original, owner).deletable, true);
  assert.equal(publicTenantBooking(original, studioMate).editable, false);
  assert.equal(publicTenantBooking(original, studioMate).deletable, false);
  assert.equal(Object.hasOwn(publicTenantBooking(original, owner), "createdByEmail"), false);
});

test("Leon and Charles bookings are marked for orange display by verified booking email", () => {
  for (const [name, email, studio] of [
    ["Leon Frick", "leon@lokilyd.no", "Studio D"],
    ["Charles Wise", "charles@lokilyd.no", "Studio C"],
  ]) {
    const account = sanitizeTenantAccount({ name, email, studio, status: "approved" });
    const booking = sanitizeTenantBooking({ title: "Studioøkt", date: "2099-10-20", startTime: "10:00", endTime: "12:00" }, account);
    assert.equal(isStaffBooking(booking), true);
    assert.equal(publicTenantBooking(booking, account).staffBooking, true);
  }
  const impersonator = sanitizeTenantAccount({ name: "Leon Frick", email: "other@example.com", studio: "Studio C", status: "approved" });
  const booking = sanitizeTenantBooking({ title: "Øving", date: "2099-10-20", startTime: "10:00", endTime: "12:00" }, impersonator);
  assert.equal(publicTenantBooking(booking, impersonator).staffBooking, false);
  assert.equal(publicTenantBooking(booking, impersonator).editable, true);
});

test("Leon and Charles can delete any booking in their studio, including past tenant bookings", () => {
  const leon = sanitizeTenantAccount({ name: "Leon Frick", email: "leon@lokilyd.no", studio: "Studio C", status: "approved" });
  const leonBookingAccount = sanitizeTenantAccount({ name: "Leon Frick", email: "leon.frick@live.no", studio: "Studio C", status: "approved" });
  const charles = sanitizeTenantAccount({ name: "Charles Wise", email: "charles@lokilyd.no", studio: "Studio C", status: "approved" });
  const charlesD = sanitizeTenantAccount({ name: "Charles Wise", email: "charles@lokilyd.no", studio: "Studio D", status: "approved" });
  const tenant = sanitizeTenantAccount({ name: "Kari", email: "kari@example.com", studio: "Studio C", status: "approved" });
  const imitator = sanitizeTenantAccount({ name: "Charles Wise", email: "not-charles@example.com", studio: "Studio C", status: "approved" });
  const lokiBooking = sanitizeTenantBooking({ title: "Loki-økt", date: "2099-10-20", startTime: "10:00", endTime: "12:00" }, leon);
  const tenantBooking = sanitizeTenantBooking({ title: "Leietakerøkt", date: "2025-10-21", startTime: "10:00", endTime: "12:00" }, tenant);
  assert.equal(bookingDeletableByAccount(lokiBooking, charles), true);
  assert.equal(publicTenantBooking(lokiBooking, charles).editable, false);
  assert.equal(publicTenantBooking(lokiBooking, charles).deletable, true);
  assert.equal(deleteTenantBooking([lokiBooking], lokiBooking.id, charles).result.id, lokiBooking.id);
  assert.equal(bookingDeletableByAccount(lokiBooking, charlesD), false);
  assert.equal(bookingDeletableByAccount(lokiBooking, imitator), false);
  assert.equal(bookingDeletableByAccount(tenantBooking, charles), true);
  assert.equal(bookingDeletableByAccount(tenantBooking, leonBookingAccount), true);
  assert.equal(publicTenantBooking(tenantBooking, charles).deletable, true);
  assert.equal(publicTenantBooking(tenantBooking, leonBookingAccount).deletable, true);
  assert.equal(deleteTenantBooking([tenantBooking], tenantBooking.id, charles).result.id, tenantBooking.id);
  assert.equal(bookingDeletableByAccount(tenantBooking, charlesD), false);
  assert.equal(bookingDeletableByAccount(tenantBooking, imitator), false);
});

test("tenant booking changes enforce ownership, prevent overlap and preserve the creator for admin edits", () => {
  const owner = sanitizeTenantAccount({ name: "Kari", email: "kari@example.com", studio: "Studio C", status: "approved" });
  const colleague = sanitizeTenantAccount({ name: "Ola", email: "ola@example.com", studio: "Studio C", status: "approved" });
  const otherStudio = sanitizeTenantAccount({ name: "Dina", email: "dina@example.com", studio: "Studio D", status: "approved" });
  const first = sanitizeTenantBooking({ title: "Øving", date: "2099-10-20", startTime: "10:00", endTime: "12:00" }, owner);
  const second = sanitizeTenantBooking({ title: "Opptak", date: "2099-10-20", startTime: "13:00", endTime: "15:00" }, colleague);
  const all = [first, second];
  assert.equal(editTenantBooking(all, first.id, { title: "Overtatt" }, colleague, { today: "2099-01-01" }).error.status, 403);
  assert.equal(editTenantBooking(all, first.id, { title: "Feil studio" }, otherStudio, { today: "2099-01-01" }).error.status, 404);
  assert.equal(editTenantBooking(all, first.id, { startTime: "14:00", endTime: "16:00" }, owner, { today: "2099-01-01" }).error.status, 409);
  const ownEdit = editTenantBooking(all, first.id, { startTime: "11:00", endTime: "12:30" }, owner, { today: "2099-01-01" });
  assert.equal(ownEdit.result.startTime, "11:00");
  assert.equal(ownEdit.result.endTime, "12:30");
  assert.equal(all[0].startTime, "10:00");
  const adminEdit = editTenantBooking(all, first.id, { title: "Flyttet", date: "2099-10-21", studio: "Studio D", createdById: colleague.id }, { email: "leon@lokilyd.no" }, { admin: true, today: "2099-01-01" });
  assert.equal(adminEdit.result.createdById, owner.id);
  assert.equal(adminEdit.result.createdByEmail, owner.email);
  assert.equal(adminEdit.result.studio, "Studio C");
  assert.equal(adminEdit.result.date, "2099-10-21");
});

test("tenant booking deletion removes only the creator's booking in their studio", () => {
  const owner = sanitizeTenantAccount({ name: "Kari", email: "kari@example.com", studio: "Studio C", status: "approved" });
  const colleague = sanitizeTenantAccount({ name: "Ola", email: "ola@example.com", studio: "Studio C", status: "approved" });
  const otherStudio = sanitizeTenantAccount({ name: "Dina", email: "dina@example.com", studio: "Studio D", status: "approved" });
  const booking = sanitizeTenantBooking({ title: "Tidligere øving", date: "2025-10-20", startTime: "10:00", endTime: "12:00" }, owner);
  const items = [booking];
  assert.equal(deleteTenantBooking(items, booking.id, colleague).error.status, 403);
  assert.equal(deleteTenantBooking(items, booking.id, otherStudio).error.status, 404);
  assert.equal(deleteTenantBooking(items, "missing", owner).error.status, 404);
  assert.equal(items.length, 1);
  const deleted = deleteTenantBooking(items, booking.id, owner);
  assert.equal(deleted.result.id, booking.id);
  assert.deepEqual(deleted.items, []);
  assert.equal(items.length, 1);
  assert.deepEqual(deleteTenantBooking(items, booking.id, { email: "leon@lokilyd.no" }, { admin: true }).items, []);
});

test("external booking portal is isolated from CRM and exposes approval administration", () => {
  const portal = fs.readFileSync(path.join(__dirname, "..", "booking", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "..", "booking", "booking.js"), "utf8");
  const api = fs.readFileSync(path.join(__dirname, "..", "lib", "tenant-booking-handler.js"), "utf8");
  const studioApi = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  const crm = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const crmOperations = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "operations.js"), "utf8");
  assert.match(portal, /Søk om tilgang/);
  assert.match(portal, /Studio C/);
  assert.match(portal, /Studio D/);
  assert.match(portal, /Du kan endre dine egne kommende bookinger/);
  assert.match(portal, /id="booking-email-alerts" type="checkbox"/);
  assert.match(portal, /portal-disclosure booking-preferences-disclosure/);
  assert.match(portal, /id="booking-next-summary"/);
  assert.match(client, /Neste:.*startTime.*endTime/);
  assert.doesNotMatch(client, /crm-login|crmplatform/);
  assert.match(client, /tenant-\$\{action\}/);
  assert.match(api, /requireUser\(req, res\)/);
  assert.match(api, /item\.studio === studio/);
  assert.match(api, /studioForAccount\(account, req\.query\?\.studio\)/);
  assert.match(portal, /id="studio-switch"/);
  assert.match(client, /loki_booking_studio/);
  assert.match(api, /req\.method === "PATCH"/);
  assert.match(api, /req\.method === "DELETE"/);
  assert.match(api, /editBooking\(bookings, id/);
  assert.match(client, /data-calendar-booking/);
  assert.match(client, /data-view-booking/);
  assert.match(client, /item\.startTime.*item\.endTime/);
  assert.match(portal, /id="booking-delete"[^>]+hidden/);
  assert.match(client, /booking\?\.deletable/);
  assert.match(client, /method: "DELETE"/);
  assert.match(api, /deleteBooking\(bookings, id, actor\)/);
  assert.match(api, /action === "admin-booking"/);
  assert.match(api, /action === "preferences"/);
  assert.match(api, /sendNewBookingEmails\(booking\)/);
  assert.match(studioApi, /tenantBookingHandler/);
  assert.match(api, /to: address/);
  assert.match(crm, /id="tenant-user-list"/);
  assert.match(crm, /id="tenant-booking-form"/);
  assert.match(crmOperations, /data-tenant-booking-edit/);
  assert.match(crmOperations, /method: "PATCH"/);
  assert.match(crm, /Åpne bookingportalen/);
  assert.match(crm, /class="admin-disclosure"/);
});

test("project customer email fields suggest saved CRM contacts", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  assert.match(html, /name="clientEmail"[^>]+aria-autocomplete="list"/);
  assert.match(html, /id="project-contact-suggestions-new" role="listbox" hidden/);
  assert.match(html, /LokiStudio\.init\(\{user:data\.user,getContacts:\(\)=>leads\}\)/);
  assert.match(studio, /function contactEmailChoices\(query = ""\)/);
  assert.match(studio, /request\("\/api\/crm\/leads"\)/);
  assert.match(studio, /email: "leon@lokilyd\.no"/);
  assert.match(studio, /email: "charles@lokilyd\.no"/);
  assert.match(studio, /key\.startsWith\(needle\)/);
  assert.match(studio, /nameInput\.value = contact\.artistName \|\| contact\.name \|\| contact\.company/);
  assert.match(studio, /data-contact-suggestions="project-contact-suggestions-editor"/);
  assert.match(studio, /data-contact-email=/);
});

test("CRM keeps operational copy concise without instructional tip panels", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const studio = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "studio.js"), "utf8");
  const tasks = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "tasks.html"), "utf8");
  const receipts = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "receipts.js"), "utf8");

  assert.doesNotMatch(html, /Cold storage:/i);
  assert.doesNotMatch(html, /class="backup-note"/);
  assert.doesNotMatch(html, /class="guardrails"/);
  assert.doesNotMatch(html, /class="prospect-guard"/);
  assert.doesNotMatch(studio, /class="storage-note"/);
  assert.doesNotMatch(studio, /class="time-help"/);
  assert.doesNotMatch(studio, /COLD STORAGE-BACKUP/);
  assert.doesNotMatch(tasks, /class="install-note"/);
  assert.doesNotMatch(receipts, /Kontroller alltid originalen/);
});

test("annual wheel starts with a complete editable 2027 operating plan", () => {
  const wheel = defaultAnnualWheel();
  assert.equal(wheel.year, 2027);
  assert.equal(wheel.months.length, 12);
  assert.equal(wheel.months[0].name, "Januar");
  assert.match(wheel.months[2].focus, /Loki Songs/);
  assert.match(wheel.months[2].focus, /4.–6. mars/);
  assert.deepEqual(wheel.rhythms.map((rhythm) => rhythm.id), ["weekly", "monthly", "quarterly"]);
  assert.equal(wheel.goals.length >= 6, true);
});

test("annual wheel sanitization preserves the schema and records the editor", () => {
  const existing = defaultAnnualWheel();
  const wheel = sanitizeAnnualWheel({
    year: 2200,
    title: "  Loki årsplan\u0000  ",
    months: [{ month: 1, focus: "Nytt januar-fokus", items: [" Første oppgave ", "", "Andre oppgave"] }],
    rhythms: [{ id: "weekly", items: ["Ny mandagsrutine"] }],
    goals: ["Nytt mål"],
  }, existing, "LEON@LOKILYD.NO");
  assert.equal(wheel.year, 2027);
  assert.equal(wheel.title, "Loki årsplan");
  assert.equal(wheel.months.length, 12);
  assert.deepEqual(wheel.months[0].items, ["Første oppgave", "Andre oppgave"]);
  assert.equal(wheel.months[1].focus, existing.months[1].focus);
  assert.deepEqual(wheel.rhythms.find((rhythm) => rhythm.id === "weekly").items, ["Ny mandagsrutine"]);
  assert.deepEqual(wheel.goals, ["Nytt mål"]);
  assert.equal(wheel.updatedBy, "leon@lokilyd.no");
  assert.match(wheel.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("CRM exposes the private annual wheel in desktop and mobile administration", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "annual-wheel.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "annual-wheel.css"), "utf8");
  const api = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  assert.match(html, /data-view-target="annual-wheel"/);
  assert.match(html, /id="annual-wheel-svg"/);
  assert.match(html, /id="annual-month-detail"/);
  assert.match(html, /id="annual-rhythm-form" hidden/);
  assert.match(html, /LokiAnnualWheel\.init\(\)/);
  assert.match(client, /\/api\/studio\?action=annual-wheel/);
  assert.match(client, /method: "PUT"/);
  assert.match(client, /role="button" tabindex="0"/);
  assert.match(css, /@media \(max-width: 767px\)/);
  assert.match(api, /requireUser\(req, res\)/);
  assert.match(api, /action === "annual-wheel"/);
  assert.match(api, /readCollection\("annual-wheel"\)/);
});

test("owner profile avatars use private validated paths without exposing blob metadata", () => {
  const avatarId = "avatar-12345678-1234-4abc-8def-123456789abc";
  const pathname = profileAvatarPathname("leon@lokilyd.no", avatarId, "portrait.jpg");
  assert.equal(pathname, `loki-crm/profile-avatars/leon/${avatarId}/portrait.jpg`);
  assert.equal(profileAvatarPathname("daniel@lokilyd.no", avatarId, "portrait.jpg"), "");
  assert.equal(profileAvatarPathname("leon@lokilyd.no", avatarId, "portrait.svg"), "");
  const profile = sanitizeUserProfile({ avatarId, filename: "portrait.jpg" }, {
    pathname,
    contentType: "image/jpeg",
    size: MAX_PROFILE_AVATAR_SIZE,
  }, "leon@lokilyd.no");
  assert.equal(profile.email, "leon@lokilyd.no");
  assert.equal(profile.pathname, pathname);
  assert.equal(sanitizeUserProfile({ avatarId, filename: "portrait.jpg" }, { pathname, contentType: "image/jpeg", size: MAX_PROFILE_AVATAR_SIZE + 1 }, "leon@lokilyd.no"), null);
  const visible = publicUserProfiles([profile], "leon@lokilyd.no");
  assert.equal(visible.length, 2);
  assert.equal(visible[0].isCurrent, true);
  assert.equal(visible[0].hasAvatar, true);
  assert.match(visible[0].avatarUrl, /profile-avatar-stream&owner=leon/);
  assert.equal(Object.hasOwn(visible[0], "pathname"), false);
  assert.equal(Object.hasOwn(visible[0], "email"), false);
});

test("CRM profile settings let Leon and Charles manage their own avatars", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "index.html"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "profile-avatar.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "crmplatform", "profile-avatar.css"), "utf8");
  const api = fs.readFileSync(path.join(__dirname, "..", "api", "studio.js"), "utf8");
  assert.match(html, /id="profile-avatar-input"[^>]+accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(html, /id="profile-avatar-choose"/);
  assert.match(html, /id="profile-avatar-remove"[^>]+hidden/);
  assert.match(html, /data-current-avatar/);
  assert.match(html, /LokiProfileAvatar\.init\(\{user:data\.user\}\)/);
  assert.match(client, /profile-avatar-upload/);
  assert.match(client, /operation: "register-avatar"/);
  assert.match(client, /method: "DELETE"/);
  assert.match(client, /loki-profiles-updated/);
  assert.match(css, /object-fit:\s*cover/);
  assert.match(api, /action === "profile"/);
  assert.match(api, /action === "profile-avatar-stream"/);
  assert.match(api, /requireUser\(req, res\)/);
});
