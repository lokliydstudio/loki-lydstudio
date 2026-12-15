const { del, head, issueSignedToken } = require("@vercel/blob");
const { handleUploadPresigned } = require("@vercel/blob/client");
const { createScopedToken, requireUser, verifyScopedToken } = require("../lib/crm-auth");
const { OWNERS: CRM_OWNERS, readAccessRecords, requireCrmAccess } = require("../lib/crm-access");
const { AUDIO_CONTENT_TYPES, MAX_AUDIO_SIZE, audioPathname, cleanText, sanitizeTrack } = require("../lib/crm-audio");
const { MAX_COMMENTS_PER_TRACK, commentsForTrack, publicAudioComment, sanitizeAudioComment } = require("../lib/crm-audio-comments");
const { playlistTracks, publicAudioPlaylist, sanitizeAudioPlaylist } = require("../lib/crm-audio-playlists");
const {
  COLLECTION: AUDIO_SHARE_LINKS_COLLECTION,
  addAudioShareLink,
  resolveAudioShareLink,
} = require("../lib/crm-audio-share-links");
const {
  decorateTrackWithReviewState,
  decideAudioReview,
  normalizeDeliveryStatus,
  publicAudioReview,
  reviewStateForTrack,
  sanitizeAudioReview,
} = require("../lib/crm-audio-reviews");
const { streamPrivateBlob } = require("../lib/crm-audio-stream");
const { bridgeAuthorized } = require("../lib/crm-bridge");
const { loadGoogleCalendar } = require("../lib/crm-calendar");
const { bookingConflict, sanitizeActivity, sanitizeBooking, sanitizeQuote } = require("../lib/crm-operations");
const { COLLECTION: NATIVE_PUSH_COLLECTION, MAX_DEVICES: MAX_NATIVE_PUSH_DEVICES, deviceId: nativeDeviceId, nativePushConfigured, sanitizeNativeDevice } = require("../lib/crm-native-push");
const { presenceCollection, presenceHeartbeat, presenceOffline, presenceStatus } = require("../lib/crm-presence");
const {
  COLLECTION: PUSH_COLLECTION,
  MAX_SUBSCRIPTIONS,
  actorName,
  publicKey: pushPublicKey,
  publicSubscriptionStatus,
  pushConfigured,
  sanitizeSubscription,
  sendPush,
  subscriptionId,
  taskNotification,
} = require("../lib/crm-push");
const { createProjectExport, planProjectDeletion } = require("../lib/crm-project-export");
const {
  MAX_PROJECT_IMAGE_SIZE,
  PROJECT_IMAGE_CONTENT_TYPES,
  projectImagePathname,
  publicProjectImage,
  sanitizeProjectImage,
} = require("../lib/crm-project-images");
const { projectHourBudget, sanitizeProject, totalProjectHours } = require("../lib/crm-projects");
const { defaultAnnualWheel, sanitizeAnnualWheel } = require("../lib/crm-annual-wheel");
const {
  MAX_PROFILE_AVATAR_SIZE,
  PROFILE_AVATAR_CONTENT_TYPES,
  ownerProfile,
  profileAvatarPathname,
  publicUserProfiles,
  sanitizeUserProfile,
} = require("../lib/crm-user-profiles");
const { prospectSyncHandler, prospectsHandler } = require("../lib/crm-prospect-handler");
const { sanitizePayment, sanitizeRoomKeys, sanitizeTenant, seedRentalItems, splitRentalItems, unlinkDuplicateTenantIds } = require("../lib/crm-rentals");
const { isConfigured, mutateCollection, readCollection, writeCollection } = require("../lib/crm-store");
const tenantBookingHandler = require("../lib/tenant-booking-handler");
const { removeCompletedTasks, sanitizeGoal, sanitizeNote, sanitizeTask } = require("../lib/crm-workspace");
const { noteCollection, notesWithLiveContent } = require("../lib/crm-live-notes");
const noteLiveHandler = require("../lib/crm-note-live-handler");
const accessHandler = require("../lib/crm-access-handler");

function publicBaseUrl(req) {
  const configured = String(process.env.CRM_BASE_URL || "").replace(/\/$/, "");
  if (configured) return configured;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return `${req.headers["x-forwarded-proto"] || "https"}://${host}`;
}

function audioTimestamp(comment) {
  const total = Math.max(0, Math.round(Number(comment?.timestampSeconds) || 0));
  const minutes = Math.floor(total / 60);
  return `${String(minutes).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function createShortAudioShare(req, { kind, subjectId, projectName, days, createdBy }) {
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
  const mutation = await mutateCollection(AUDIO_SHARE_LINKS_COLLECTION, (items) => {
    const next = addAudioShareLink(items, { kind, subjectId, projectName, expiresAt, createdBy });
    return { items: next.items, result: next.record };
  });
  return {
    url: `${publicBaseUrl(req)}/lytt/${mutation.result.slug}`,
    expiresAt,
  };
}

async function projectsHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  if (req.method === "GET") return res.status(200).json({ projects: await readCollection("projects") });

  if (req.method === "POST") {
    const projects = await readCollection("projects");
    const project = sanitizeProject(req.body?.project || req.body || {});
    projects.unshift(project);
    await writeCollection("projects", projects);
    await sendPush(user.email, {
      title: "Nytt prosjekt i Loki CRM",
      body: `${actorName(user.email)} opprettet «${project.name}».`,
      tag: `project-${project.id}`,
      url: "/crmplatform/#projects",
    });
    return res.status(201).json({ project });
  }

  if (req.method === "PATCH") {
    const projects = await readCollection("projects");
    const id = cleanText(req.body?.id, 120);
    const index = projects.findIndex((project) => project.id === id);
    if (index < 0) return res.status(404).json({ error: "Prosjektet ble ikke funnet." });
    projects[index] = sanitizeProject(req.body?.changes || {}, projects[index]);
    await writeCollection("projects", projects);
    return res.status(200).json({ project: projects[index] });
  }

  if (req.method === "DELETE") {
    const id = cleanText(req.query?.id || req.body?.id, 120);
    const [projects, tracks, comments, projectImages, audioPlaylists, audioReviews] = await Promise.all([
      readCollection("projects"),
      readCollection("audio"),
      readCollection("audio-comments"),
      readCollection("project-images"),
      readCollection("audio-playlists"),
      readCollection("audio-reviews"),
    ]);
    const deletion = planProjectDeletion(projects, tracks, id, projectImages);
    if (!deletion) return res.status(404).json({ error: "Prosjektet ble ikke funnet." });

    const pathnames = [...deletion.attachedTracks, ...deletion.attachedImages].map((item) => item.pathname).filter(Boolean);
    const deletedTrackIds = new Set(deletion.attachedTracks.map((track) => track.id));
    if (pathnames.length) await del(pathnames);
    await writeCollection("audio", deletion.remainingTracks);
    await writeCollection("audio-comments", comments.filter((comment) => !deletedTrackIds.has(comment.trackId)));
    await writeCollection("project-images", deletion.remainingImages);
    await writeCollection("audio-playlists", audioPlaylists.filter((playlist) => playlist.projectId !== id));
    await writeCollection("audio-reviews", audioReviews.filter((review) => review.projectId !== id && !deletedTrackIds.has(review.trackId)));
    await writeCollection("projects", deletion.remainingProjects);

    return res.status(200).json({
      ok: true,
      deletedProjectId: id,
      deletedTrackCount: deletion.attachedTracks.length,
      deletedImageCount: deletion.attachedImages.length,
    });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function projectExportHandler(req, res) {
  if (!requireUser(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const [projects, tracks, comments, projectImages, audioPlaylists, audioReviews] = await Promise.all([
    readCollection("projects"),
    readCollection("audio"),
    readCollection("audio-comments"),
    readCollection("project-images"),
    readCollection("audio-playlists"),
    readCollection("audio-reviews"),
  ]);
  const requestedId = cleanText(req.query?.id, 120);
  const manifest = createProjectExport(projects, tracks, requestedId, comments, projectImages, audioPlaylists, audioReviews);
  if (!manifest) return res.status(404).json({ error: "Prosjektet ble ikke funnet." });
  return res.status(200).json(manifest);
}

async function uploadHandler(req, res) {
  if (!requireUser(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const result = await handleUploadPresigned({
      body: req.body,
      request: req,
      getSignedToken: async (pathname, clientPayload) => {
        let payload;
        try { payload = JSON.parse(clientPayload || "{}"); } catch { throw new Error("Ugyldig opplastingsdata."); }
        if (audioPathname(payload.trackId, payload.filename) !== pathname) throw new Error("Ugyldig filsti.");
        const projects = await readCollection("projects");
        if (!projects.some((project) => project.id === payload.projectId)) throw new Error("Prosjektet finnes ikke.");

        const validUntil = Date.now() + 15 * 60 * 1000;
        const token = await issueSignedToken({
          pathname,
          operations: ["put"],
          allowedContentTypes: AUDIO_CONTENT_TYPES,
          maximumSizeInBytes: MAX_AUDIO_SIZE,
          validUntil,
        });
        return {
          token,
          urlOptions: {
            allowedContentTypes: AUDIO_CONTENT_TYPES,
            maximumSizeInBytes: MAX_AUDIO_SIZE,
            validUntil,
            addRandomSuffix: false,
            allowOverwrite: false,
            cacheControlMaxAge: 60,
          },
        };
      },
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error("Audio upload signing failed", error?.message);
    return res.status(400).json({ error: error?.message || "Kunne ikke starte lydopplastingen." });
  }
}

async function projectImageUploadHandler(req, res) {
  if (!requireUser(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const result = await handleUploadPresigned({
      body: req.body,
      request: req,
      getSignedToken: async (pathname, clientPayload) => {
        let payload;
        try { payload = JSON.parse(clientPayload || "{}"); } catch { throw new Error("Ugyldig opplastingsdata."); }
        if (projectImagePathname(payload.imageId, payload.filename) !== pathname) throw new Error("Ugyldig filsti.");
        const projects = await readCollection("projects");
        if (!projects.some((project) => project.id === payload.projectId)) throw new Error("Prosjektet finnes ikke.");

        const validUntil = Date.now() + 15 * 60 * 1000;
        const token = await issueSignedToken({
          pathname,
          operations: ["put"],
          allowedContentTypes: PROJECT_IMAGE_CONTENT_TYPES,
          maximumSizeInBytes: MAX_PROJECT_IMAGE_SIZE,
          validUntil,
        });
        return {
          token,
          urlOptions: {
            allowedContentTypes: PROJECT_IMAGE_CONTENT_TYPES,
            maximumSizeInBytes: MAX_PROJECT_IMAGE_SIZE,
            validUntil,
            addRandomSuffix: false,
            allowOverwrite: false,
            cacheControlMaxAge: 60,
          },
        };
      },
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error("Project image upload signing failed", error?.message);
    return res.status(400).json({ error: error?.message || "Kunne ikke starte bildeopplastingen." });
  }
}

async function profileAvatarUploadHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const result = await handleUploadPresigned({
      body: req.body,
      request: req,
      getSignedToken: async (pathname, clientPayload) => {
        let payload;
        try { payload = JSON.parse(clientPayload || "{}"); } catch { throw new Error("Ugyldig opplastingsdata."); }
        if (profileAvatarPathname(user.email, payload.avatarId, payload.filename) !== pathname) throw new Error("Ugyldig filsti.");
        const validUntil = Date.now() + 15 * 60 * 1000;
        const token = await issueSignedToken({
          pathname,
          operations: ["put"],
          allowedContentTypes: PROFILE_AVATAR_CONTENT_TYPES,
          maximumSizeInBytes: MAX_PROFILE_AVATAR_SIZE,
          validUntil,
        });
        return {
          token,
          urlOptions: {
            allowedContentTypes: PROFILE_AVATAR_CONTENT_TYPES,
            maximumSizeInBytes: MAX_PROFILE_AVATAR_SIZE,
            validUntil,
            addRandomSuffix: false,
            allowOverwrite: false,
            cacheControlMaxAge: 60,
          },
        };
      },
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error("Profile avatar upload signing failed", error?.message);
    return res.status(400).json({ error: error?.message || "Kunne ikke starte bildeopplastingen." });
  }
}

async function userProfileHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const profiles = await readCollection("user-profiles");
  if (req.method === "GET") {
    const visible = publicUserProfiles(profiles, user.email);
    return res.status(200).json({ profile: visible.find((profile) => profile.isCurrent), profiles: visible });
  }

  if (req.method === "POST" && req.body?.operation === "register-avatar") {
    const pathname = cleanText(req.body?.avatar?.pathname, 500);
    let actualBlob;
    try { actualBlob = await head(pathname, { access: "private" }); }
    catch { return res.status(400).json({ error: "Profilbildet ble ikke funnet etter opplastingen." }); }
    const existingIndex = profiles.findIndex((profile) => profile.email === user.email);
    const existing = existingIndex >= 0 ? profiles[existingIndex] : {};
    const profile = sanitizeUserProfile(req.body?.avatar, actualBlob, user.email, {});
    if (!profile) return res.status(400).json({ error: "Bruk JPEG, PNG eller WebP på maksimalt 5 MB." });
    if (existingIndex >= 0) profiles[existingIndex] = profile;
    else profiles.push(profile);
    await writeCollection("user-profiles", profiles);
    if (existing.pathname && existing.pathname !== profile.pathname) {
      try { await del(existing.pathname); } catch (error) { console.error("Old profile avatar cleanup failed", error?.message); }
    }
    const visible = publicUserProfiles(profiles, user.email);
    return res.status(201).json({ profile: visible.find((item) => item.isCurrent), profiles: visible });
  }

  if (req.method === "DELETE") {
    const index = profiles.findIndex((profile) => profile.email === user.email);
    if (index >= 0) {
      const [removed] = profiles.splice(index, 1);
      await writeCollection("user-profiles", profiles);
      try { await del(removed.pathname); } catch (error) { console.error("Profile avatar deletion failed", error?.message); }
    }
    const visible = publicUserProfiles(profiles, user.email);
    return res.status(200).json({ profile: visible.find((profile) => profile.isCurrent), profiles: visible });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function profileAvatarStreamHandler(req, res) {
  if (!requireUser(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const owner = ownerProfile(req.query?.owner);
  if (!owner) return res.status(404).json({ error: "Profilbildet ble ikke funnet." });
  const profiles = await readCollection("user-profiles");
  const profile = profiles.find((item) => item.email === owner.email);
  if (!profile || profileAvatarPathname(owner.email, profile.avatarId, profile.filename) !== profile.pathname) return res.status(404).json({ error: "Profilbildet ble ikke funnet." });
  return streamPrivateBlob(req, res, profile.pathname, profile.filename);
}

async function projectImagesHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const images = await readCollection("project-images");

  if (req.method === "GET") {
    const projectId = cleanText(req.query?.projectId, 120);
    return res.status(200).json({
      images: images.filter((image) => !projectId || image.projectId === projectId).map(publicProjectImage),
    });
  }

  if (req.method === "POST" && req.body?.operation === "register") {
    const projects = await readCollection("projects");
    if (!projects.some((project) => project.id === req.body?.image?.projectId)) return res.status(404).json({ error: "Prosjektet ble ikke funnet." });
    if (images.some((image) => image.id === req.body?.image?.id)) return res.status(409).json({ error: "Bildet er allerede registrert." });
    const pathname = cleanText(req.body?.image?.pathname, 500);
    const actualBlob = await head(pathname, { access: "private" });
    const image = sanitizeProjectImage(req.body?.image, actualBlob, user.email);
    if (!image) return res.status(400).json({ error: "Bildet kunne ikke verifiseres. Bruk JPEG, PNG, WebP eller HEIC på maks 20 MB." });
    images.unshift(image);
    await writeCollection("project-images", images);
    return res.status(201).json({ image: publicProjectImage(image) });
  }

  if (req.method === "PATCH") {
    const id = cleanText(req.body?.id, 90);
    const index = images.findIndex((image) => image.id === id);
    if (index < 0) return res.status(404).json({ error: "Bildet ble ikke funnet." });
    const updated = sanitizeProjectImage(req.body?.changes || {}, null, user.email, images[index]);
    if (!updated) return res.status(400).json({ error: "Bildedataene kunne ikke lagres." });
    images[index] = updated;
    await writeCollection("project-images", images);
    return res.status(200).json({ image: publicProjectImage(updated) });
  }

  if (req.method === "DELETE") {
    const id = cleanText(req.query?.id || req.body?.id, 90);
    const index = images.findIndex((image) => image.id === id);
    if (index < 0) return res.status(404).json({ error: "Bildet ble ikke funnet." });
    const [image] = images.splice(index, 1);
    await del(image.pathname);
    await writeCollection("project-images", images);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function projectImageStreamHandler(req, res) {
  if (!requireUser(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const images = await readCollection("project-images");
  const image = images.find((item) => item.id === cleanText(req.query?.id, 90));
  if (!image) return res.status(404).json({ error: "Bildet ble ikke funnet." });
  return streamPrivateBlob(req, res, image.pathname, image.filename, { download: String(req.query?.download || "") === "1" });
}

async function audioHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const tracks = await readCollection("audio");

  if (req.method === "GET") {
    const projectId = cleanText(req.query?.projectId, 120);
    const visibleTracks = tracks.filter((track) => !projectId || track.projectId === projectId);
    const visibleTrackIds = new Set(visibleTracks.map((track) => track.id));
    const [comments, reviews] = await Promise.all([
      readCollection("audio-comments"),
      readCollection("audio-reviews"),
    ]);
    return res.status(200).json({
      tracks: visibleTracks.map((track) => decorateTrackWithReviewState(track, reviews)),
      comments: comments.filter((comment) => visibleTrackIds.has(comment.trackId)).map(publicAudioComment),
    });
  }

  if (req.method === "POST" && req.body?.operation === "register") {
    const projects = await readCollection("projects");
    if (!projects.some((project) => project.id === req.body?.track?.projectId)) return res.status(404).json({ error: "Prosjektet ble ikke funnet." });
    if (tracks.some((track) => track.id === req.body?.track?.id)) return res.status(409).json({ error: "Lydfilen er allerede registrert." });
    const pathname = cleanText(req.body?.track?.pathname, 500);
    const actualBlob = await head(pathname, { access: "private" });
    const requestedTrack = req.body?.track || {};
    const requestedPreviousId = cleanText(requestedTrack.previousVersionId, 80);
    const previousTrack = tracks.find((item) => item.id === requestedPreviousId && item.projectId === requestedTrack.projectId)
      || tracks.find((item) => item.projectId === requestedTrack.projectId
        && String(item.title || "").trim().toLowerCase() === String(requestedTrack.title || "").trim().toLowerCase());
    const track = sanitizeTrack({
      ...requestedTrack,
      mixGroupId: previousTrack?.mixGroupId,
      previousVersionId: previousTrack?.id,
    }, actualBlob, user.email);
    if (!track) return res.status(400).json({ error: "Lydfilen kunne ikke verifiseres." });
    tracks.unshift(track);
    await writeCollection("audio", tracks);
    await sendPush(user.email, {
      title: "Ny lydleveranse",
      body: `${actorName(user.email)} lastet opp «${track.title || track.filename}».`,
      tag: `audio-${track.id}`,
      url: "/crmplatform/#projects",
    });
    return res.status(201).json({ track: decorateTrackWithReviewState(track, []) });
  }

  if (req.method === "POST" && req.body?.operation === "share") {
    const track = tracks.find((item) => item.id === cleanText(req.body?.id, 80));
    if (!track) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
    const days = Math.max(1, Math.min(Number(req.body?.days) || 14, 90));
    const projects = await readCollection("projects");
    const project = projects.find((item) => item.id === track.projectId);
    return res.status(200).json(await createShortAudioShare(req, {
      kind: "track",
      subjectId: track.id,
      projectName: project?.name || track.title || "Lydleveranse",
      days,
      createdBy: user.email,
    }));
  }

  if (req.method === "PATCH") {
    const index = tracks.findIndex((item) => item.id === cleanText(req.body?.id, 80));
    if (index < 0) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
    const requestedStatus = cleanText(req.body?.changes?.deliveryStatus, 40);
    const statusChanged = ["awaiting_feedback", "under_revision"].includes(requestedStatus);
    const deliveryStatus = statusChanged
      ? requestedStatus
      : normalizeDeliveryStatus(tracks[index].deliveryStatus);
    tracks[index] = {
      ...tracks[index],
      title: cleanText(req.body?.changes?.title ?? tracks[index].title, 160),
      version: cleanText(req.body?.changes?.version ?? tracks[index].version, 40),
      notes: cleanText(req.body?.changes?.notes ?? tracks[index].notes, 500),
      deliveryStatus,
      reviewUpdatedAt: statusChanged ? new Date().toISOString() : tracks[index].reviewUpdatedAt || null,
    };
    await writeCollection("audio", tracks);
    const reviews = await readCollection("audio-reviews");
    return res.status(200).json({ track: decorateTrackWithReviewState(tracks[index], reviews) });
  }

  if (req.method === "DELETE") {
    const candidates = Array.isArray(req.body?.ids)
      ? req.body.ids
      : [req.query?.id || req.body?.id];
    if (candidates.length > 100) return res.status(400).json({ error: "Du kan slette maksimalt 100 lydfiler om gangen." });
    const ids = [...new Set(candidates.map((id) => cleanText(id, 80)).filter(Boolean))];
    if (!ids.length) return res.status(400).json({ error: "Velg minst én lydfil." });
    const deletedIds = new Set(ids);
    const deletedTracks = tracks.filter((track) => deletedIds.has(track.id));
    if (deletedTracks.length !== deletedIds.size) return res.status(404).json({ error: "En eller flere lydfiler ble ikke funnet. Oppdater siden og prøv igjen." });
    const pathnames = deletedTracks.map((track) => track.pathname).filter(Boolean);
    if (pathnames.length) await del(pathnames);
    await writeCollection("audio", tracks.filter((track) => !deletedIds.has(track.id)));
    const comments = await readCollection("audio-comments");
    await writeCollection("audio-comments", comments.filter((comment) => !deletedIds.has(comment.trackId)));
    const reviews = await readCollection("audio-reviews");
    await writeCollection("audio-reviews", reviews.filter((review) => !deletedIds.has(review.trackId)));
    const playlists = await readCollection("audio-playlists");
    await writeCollection("audio-playlists", playlists
      .map((playlist) => ({ ...playlist, trackIds: (playlist.trackIds || []).filter((trackId) => !deletedIds.has(trackId)) }))
      .filter((playlist) => playlist.trackIds.length));
    return res.status(200).json({ ok: true, deletedIds: ids, deletedCount: ids.length });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function audioPlaylistsHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const playlists = await readCollection("audio-playlists");

  if (req.method === "GET") {
    const projectId = cleanText(req.query?.projectId, 120);
    return res.status(200).json({
      playlists: playlists.filter((playlist) => !projectId || playlist.projectId === projectId).map(publicAudioPlaylist),
    });
  }

  if (req.method === "POST" && req.body?.operation === "create") {
    const projectId = cleanText(req.body?.playlist?.projectId, 120);
    const [projects, tracks] = await Promise.all([readCollection("projects"), readCollection("audio")]);
    if (!projects.some((project) => project.id === projectId)) return res.status(404).json({ error: "Prosjektet ble ikke funnet." });
    const playlist = sanitizeAudioPlaylist(req.body?.playlist, {}, user.email);
    if (!playlist) return res.status(400).json({ error: "Velg minst én lydfil til spillelisten." });
    if (playlist.trackIds.some((id) => !tracks.some((track) => track.id === id && track.projectId === projectId))) {
      return res.status(400).json({ error: "Spillelisten inneholder en lydfil som ikke tilhører prosjektet." });
    }
    if (playlists.filter((item) => item.projectId === projectId).length >= 50) return res.status(409).json({ error: "Prosjektet kan ha maksimalt 50 kundespillelister." });
    playlists.unshift(playlist);
    await writeCollection("audio-playlists", playlists);
    const days = Math.max(1, Math.min(Number(req.body?.days) || 14, 90));
    const share = await createShortAudioShare(req, {
      kind: "playlist",
      subjectId: playlist.id,
      projectName: projects.find((project) => project.id === projectId)?.name || playlist.title || "Lydleveranse",
      days,
      createdBy: user.email,
    });
    return res.status(201).json({
      playlist: publicAudioPlaylist(playlist),
      ...share,
    });
  }

  if (req.method === "POST" && req.body?.operation === "update") {
    const id = cleanText(req.body?.id || req.body?.playlist?.id, 90);
    const index = playlists.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Spillelisten ble ikke funnet." });
    const existing = playlists[index];
    const tracks = await readCollection("audio");
    const playlist = sanitizeAudioPlaylist(req.body?.playlist, existing, user.email);
    if (!playlist) return res.status(400).json({ error: "Spillelisten må inneholde minst én lydfil." });
    if (playlist.trackIds.some((trackId) => !tracks.some((track) => track.id === trackId && track.projectId === existing.projectId))) {
      return res.status(400).json({ error: "Spillelisten inneholder en lydfil som ikke tilhører prosjektet." });
    }
    playlists[index] = playlist;
    await writeCollection("audio-playlists", playlists);
    return res.status(200).json({ playlist: publicAudioPlaylist(playlist) });
  }

  if (req.method === "POST" && req.body?.operation === "share") {
    const playlist = playlists.find((item) => item.id === cleanText(req.body?.id, 90));
    if (!playlist) return res.status(404).json({ error: "Spillelisten ble ikke funnet." });
    const days = Math.max(1, Math.min(Number(req.body?.days) || 14, 90));
    const projects = await readCollection("projects");
    const project = projects.find((item) => item.id === playlist.projectId);
    return res.status(200).json(await createShortAudioShare(req, {
      kind: "playlist",
      subjectId: playlist.id,
      projectName: project?.name || playlist.title || "Lydleveranse",
      days,
      createdBy: user.email,
    }));
  }

  if (req.method === "DELETE") {
    const id = cleanText(req.query?.id || req.body?.id, 90);
    const index = playlists.findIndex((playlist) => playlist.id === id);
    if (index < 0) return res.status(404).json({ error: "Spillelisten ble ikke funnet." });
    playlists.splice(index, 1);
    await writeCollection("audio-playlists", playlists);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function audioCommentsHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const trackId = cleanText(req.query?.trackId || req.body?.trackId, 80);
  const tracks = await readCollection("audio");
  if (!tracks.some((track) => track.id === trackId)) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
  const comments = await readCollection("audio-comments");

  if (req.method === "GET") {
    return res.status(200).json({ comments: commentsForTrack(comments, trackId) });
  }

  if (req.method === "POST") {
    if (comments.filter((comment) => comment.trackId === trackId).length >= MAX_COMMENTS_PER_TRACK) {
      return res.status(409).json({ error: "Denne lydfilen har nådd grensen på 250 kommentarer." });
    }
    const comment = sanitizeAudioComment({ ...req.body, trackId }, { type: "studio", email: user.email });
    if (!comment) return res.status(400).json({ error: "Skriv en kommentar før du lagrer." });
    comments.unshift(comment);
    await writeCollection("audio-comments", comments);
    await sendPush(user.email, {
      title: "Ny tilbakemelding på lyd",
      body: `${actorName(user.email)} kommenterte «${track.title || track.filename}» ved ${audioTimestamp(comment)}.`,
      tag: `audio-comment-${track.id}`,
      url: "/crmplatform/#projects",
    });
    return res.status(201).json({ comment: publicAudioComment(comment) });
  }

  if (req.method === "DELETE") {
    const id = cleanText(req.query?.id || req.body?.id, 80);
    const index = comments.findIndex((comment) => comment.id === id && comment.trackId === trackId);
    if (index < 0) return res.status(404).json({ error: "Kommentaren ble ikke funnet." });
    comments.splice(index, 1);
    await writeCollection("audio-comments", comments);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function internalStreamHandler(req, res) {
  if (!requireUser(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const tracks = await readCollection("audio");
  const track = tracks.find((item) => item.id === cleanText(req.query?.id, 80));
  if (!track) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
  return streamPrivateBlob(req, res, track.pathname, track.filename);
}

async function publicShortLinkHandler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const records = await readCollection(AUDIO_SHARE_LINKS_COLLECTION);
  const link = resolveAudioShareLink(records, req.query?.slug);
  if (!link) return res.status(401).json({ error: "Lenken er ugyldig eller utløpt." });
  const remainingSeconds = Math.max(60, Math.floor((Date.parse(link.expiresAt) - Date.now()) / 1000));
  const purpose = link.kind === "playlist" ? "audio-playlist-share" : "audio-share";
  const token = createScopedToken(link.subjectId, purpose, remainingSeconds);
  return res.status(200).json({ kind: link.kind, token, expiresAt: link.expiresAt });
}

async function publicShareHandler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const grant = verifyScopedToken(req.query?.token, "audio-share");
  if (!grant) return res.status(401).json({ error: "Lenken er ugyldig eller utløpt." });
  const [tracks, projects, reviews] = await Promise.all([
    readCollection("audio"),
    readCollection("projects"),
    readCollection("audio-reviews"),
  ]);
  const track = tracks.find((item) => item.id === grant.subject);
  if (!track) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
  const project = projects.find((item) => item.id === track.projectId);
  return res.status(200).json({
    track: {
      id: track.id,
      title: track.title,
      version: track.version,
      notes: track.notes,
      filename: track.filename,
      size: track.size,
      projectName: project?.name || "Loki Lydstudio",
      projectHoursTotal: totalProjectHours(project),
      projectHoursBudget: projectHourBudget(project),
      reviewState: reviewStateForTrack(track, reviews),
    },
    expiresAt: new Date(grant.expires).toISOString(),
  });
}

async function publicCommentsHandler(req, res) {
  const grant = verifyScopedToken(req.query?.token, "audio-share");
  if (!grant) return res.status(401).json({ error: "Lenken er ugyldig eller utløpt." });
  const tracks = await readCollection("audio");
  const track = tracks.find((item) => item.id === grant.subject);
  if (!track) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
  const comments = await readCollection("audio-comments");

  if (req.method === "GET") {
    return res.status(200).json({ comments: commentsForTrack(comments, track.id) });
  }

  if (req.method === "POST") {
    if (comments.filter((comment) => comment.trackId === track.id).length >= MAX_COMMENTS_PER_TRACK) {
      return res.status(409).json({ error: "Denne lydfilen har nådd grensen på 250 kommentarer." });
    }
    const comment = sanitizeAudioComment({ ...req.body, trackId: track.id }, { type: "customer" });
    if (!comment) return res.status(400).json({ error: "Skriv navn og kommentar før du lagrer." });
    const duplicate = comments.find((item) => item.trackId === track.id
      && item.authorName === comment.authorName
      && item.body === comment.body
      && item.timestampSeconds === comment.timestampSeconds
      && Date.now() - new Date(item.createdAt).getTime() < 30_000);
    if (duplicate) return res.status(200).json({ comment: publicAudioComment(duplicate) });
    comments.unshift(comment);
    await writeCollection("audio-comments", comments);
    await sendPush("", {
      title: "Ny kundetilbakemelding",
      body: `En kunde kommenterte «${track.title || track.filename}» ved ${audioTimestamp(comment)}.`,
      tag: `audio-comment-${track.id}`,
      url: "/crmplatform/#projects",
    }, { includeActor: true });
    return res.status(201).json({ comment: publicAudioComment(comment) });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function publicStreamHandler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const grant = verifyScopedToken(req.query?.token, "audio-share");
  if (!grant) return res.status(401).json({ error: "Lenken er ugyldig eller utløpt." });
  const tracks = await readCollection("audio");
  const track = tracks.find((item) => item.id === grant.subject);
  if (!track) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
  return streamPrivateBlob(req, res, track.pathname, track.filename);
}

async function publicPlaylistContext(token) {
  const grant = verifyScopedToken(token, "audio-playlist-share");
  if (!grant) return null;
  const [playlists, tracks, projects, reviews] = await Promise.all([
    readCollection("audio-playlists"),
    readCollection("audio"),
    readCollection("projects"),
    readCollection("audio-reviews"),
  ]);
  const playlist = playlists.find((item) => item.id === grant.subject);
  if (!playlist) return null;
  const selectedTracks = playlistTracks(playlist, tracks);
  const project = projects.find((item) => item.id === playlist.projectId);
  return { grant, playlist, tracks: selectedTracks, project, reviews };
}

function publicPlaylistTrack(track, reviews = []) {
  return {
    id: track.id,
    title: track.title,
    version: track.version,
    notes: track.notes,
    filename: track.filename,
    size: Number(track.size) || 0,
    reviewState: reviewStateForTrack(track, reviews),
  };
}

async function publicPlaylistHandler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const context = await publicPlaylistContext(req.query?.token);
  if (!context) return res.status(401).json({ error: "Spillelisten er ugyldig, utløpt eller trukket tilbake." });
  if (!context.tracks.length) return res.status(404).json({ error: "Spillelisten inneholder ingen tilgjengelige lydfiler." });
  return res.status(200).json({
    playlist: {
      title: context.playlist.title,
      projectName: context.project?.name || "Loki Lydstudio",
      projectHoursTotal: totalProjectHours(context.project),
      projectHoursBudget: projectHourBudget(context.project),
      tracks: context.tracks.map((track) => publicPlaylistTrack(track, context.reviews)),
    },
    expiresAt: new Date(context.grant.expires).toISOString(),
  });
}

async function publicPlaylistCommentsHandler(req, res) {
  const context = await publicPlaylistContext(req.query?.token);
  if (!context) return res.status(401).json({ error: "Spillelisten er ugyldig, utløpt eller trukket tilbake." });
  const trackId = cleanText(req.query?.trackId || req.body?.trackId, 80);
  const track = context.tracks.find((item) => item.id === trackId);
  if (!track) return res.status(404).json({ error: "Lydfilen finnes ikke i denne spillelisten." });
  const comments = await readCollection("audio-comments");

  if (req.method === "GET") return res.status(200).json({ comments: commentsForTrack(comments, track.id) });

  if (req.method === "POST") {
    if (comments.filter((comment) => comment.trackId === track.id).length >= MAX_COMMENTS_PER_TRACK) {
      return res.status(409).json({ error: "Denne lydfilen har nådd grensen på 250 kommentarer." });
    }
    const comment = sanitizeAudioComment({ ...req.body, trackId: track.id }, { type: "customer" });
    if (!comment) return res.status(400).json({ error: "Skriv navn og kommentar før du lagrer." });
    const duplicate = comments.find((item) => item.trackId === track.id
      && item.authorName === comment.authorName
      && item.body === comment.body
      && item.timestampSeconds === comment.timestampSeconds
      && Date.now() - new Date(item.createdAt).getTime() < 30_000);
    if (duplicate) return res.status(200).json({ comment: publicAudioComment(duplicate) });
    comments.unshift(comment);
    await writeCollection("audio-comments", comments);
    await sendPush("", {
      title: "Ny kundetilbakemelding",
      body: `En kunde kommenterte «${track.title || track.filename}» ved ${audioTimestamp(comment)}.`,
      tag: `audio-comment-${track.id}`,
      url: "/crmplatform/#projects",
    }, { includeActor: true });
    return res.status(201).json({ comment: publicAudioComment(comment) });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function publicReviewContext(req) {
  const playlistToken = String(req.query?.playlist || "");
  if (playlistToken) {
    const context = await publicPlaylistContext(playlistToken);
    if (!context) return null;
    const track = context.tracks.find((item) => item.id === cleanText(req.query?.trackId || req.body?.trackId, 80));
    if (!track) return { error: "Lydfilen finnes ikke i denne leveransen.", status: 404 };
    return { ...context, track, source: "playlist" };
  }
  const grant = verifyScopedToken(req.query?.token, "audio-share");
  if (!grant) return null;
  const [tracks, projects, reviews] = await Promise.all([
    readCollection("audio"),
    readCollection("projects"),
    readCollection("audio-reviews"),
  ]);
  const track = tracks.find((item) => item.id === grant.subject);
  if (!track) return { error: "Lydfilen ble ikke funnet.", status: 404 };
  return {
    grant,
    track,
    project: projects.find((item) => item.id === track.projectId),
    reviews,
    source: "single",
  };
}

async function publicReviewHandler(req, res) {
  const context = await publicReviewContext(req);
  if (!context) return res.status(401).json({ error: "Lyttelenken er ugyldig eller utløpt." });
  if (context.error) return res.status(context.status || 400).json({ error: context.error });
  if (req.method === "GET") {
    return res.status(200).json({ reviewState: reviewStateForTrack(context.track, context.reviews) });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const comments = await readCollection("audio-comments");
  const review = sanitizeAudioReview(req.body, { track: context.track, comments });
  if (!review) {
    return res.status(400).json({
      error: req.body?.action === "request_changes"
        ? "Skriv navn og hva du ønsker endret."
        : "Skriv navnet ditt før du godkjenner miksen.",
    });
  }

  const result = await mutateCollection("audio-reviews", (items) => decideAudioReview(items, review));
  if (result.error) return res.status(result.error.status || 409).json({ error: result.error.message });

  const savedReview = result.result.review;
  await mutateCollection("audio", (items) => {
    const index = items.findIndex((item) => item.id === context.track.id && item.projectId === context.track.projectId);
    if (index < 0) return { error: { status: 404, message: "Lydfilen ble ikke funnet." } };
    const updated = [...items];
    updated[index] = {
      ...updated[index],
      deliveryStatus: normalizeDeliveryStatus(savedReview.status),
      reviewUpdatedAt: savedReview.createdAt,
    };
    return { items: updated, result: updated[index] };
  });

  if (result.result.created) {
    const actionText = savedReview.action === "approve" ? "godkjente" : "ba om endringer på";
    await sendPush("", {
      title: savedReview.action === "approve" ? "Miks godkjent" : "Endringer ønsket",
      body: `${savedReview.customerName} ${actionText} «${savedReview.audioTitle} · ${savedReview.version}».`,
      tag: `audio-review-${savedReview.id}`,
      url: `/crmplatform/#projects`,
    }, { includeActor: true });
  }

  return res.status(result.result.created ? 201 : 200).json({
    review: publicAudioReview(savedReview),
    reviewState: reviewStateForTrack({
      ...context.track,
      deliveryStatus: savedReview.status,
      reviewUpdatedAt: savedReview.createdAt,
    }, [savedReview, ...context.reviews]),
    duplicate: !result.result.created,
  });
}

async function publicPlaylistStreamHandler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const context = await publicPlaylistContext(req.query?.token);
  if (!context) return res.status(401).json({ error: "Spillelisten er ugyldig, utløpt eller trukket tilbake." });
  const track = context.tracks.find((item) => item.id === cleanText(req.query?.trackId, 80));
  if (!track) return res.status(404).json({ error: "Lydfilen finnes ikke i denne spillelisten." });
  return streamPrivateBlob(req, res, track.pathname, track.filename);
}

async function jottaSyncHandler(req, res) {
  if (!bridgeAuthorized(req)) return res.status(401).json({ error: "Ugyldig brotilgang." });
  const tracks = await readCollection("audio");
  if (req.method === "GET") {
    const projects = await readCollection("projects");
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));
    return res.status(200).json({
      tracks: tracks.filter((track) => !track.jottaSyncedAt).map((track) => ({
        id: track.id,
        projectName: projectNames.get(track.projectId) || "Uten prosjekt",
        filename: track.filename,
        size: track.size,
        uploadedAt: track.uploadedAt,
        downloadPath: `/api/studio?action=jotta-download&id=${encodeURIComponent(track.id)}`,
      })),
    });
  }
  if (req.method === "POST") {
    const id = cleanText(req.body?.id, 80);
    const index = tracks.findIndex((track) => track.id === id);
    if (index < 0) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
    tracks[index] = { ...tracks[index], jottaStatus: "Speilet til Jottacloud", jottaSyncedAt: new Date().toISOString() };
    await writeCollection("audio", tracks);
    return res.status(200).json({ ok: true, id });
  }
  return res.status(405).json({ error: "Method not allowed" });
}

async function jottaDownloadHandler(req, res) {
  if (!bridgeAuthorized(req)) return res.status(401).json({ error: "Ugyldig brotilgang." });
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const tracks = await readCollection("audio");
  const track = tracks.find((item) => item.id === cleanText(req.query?.id, 80));
  if (!track) return res.status(404).json({ error: "Lydfilen ble ikke funnet." });
  return streamPrivateBlob(req, res, track.pathname, track.filename);
}

async function workspaceHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const items = await readCollection("workspace");

  if (req.method === "GET") {
    const withLiveContent = await notesWithLiveContent(items, readCollection);
    return res.status(200).json({
      tasks: items.filter((item) => item.kind === "task"),
      notes: withLiveContent.filter((item) => item.kind === "note"),
      goals: items.filter((item) => item.kind === "goal"),
    });
  }

  if (req.method === "POST") {
    const kind = req.body?.kind;
    const sanitized = kind === "task"
      ? sanitizeTask(req.body?.item, {}, user.email)
      : kind === "note"
        ? sanitizeNote(req.body?.item, {}, user.email)
        : kind === "goal" ? sanitizeGoal(req.body?.item, {}, user.email) : null;
    if (!sanitized) return res.status(400).json({ error: "Fyll ut de obligatoriske feltene." });
    const item = { ...sanitized, kind };
    items.unshift(item);
    await writeCollection("workspace", items);
    if (kind === "task") {
      await sendPush(user.email, taskNotification(null, item, user.email));
    } else if (kind === "note") {
      await sendPush(user.email, {
        title: item.type === "møte" ? "Nytt møtereferat" : "Nytt internt notat",
        body: `${actorName(user.email)} la til «${item.title}».`,
        tag: `${kind}-${item.id}`,
        url: "/crmplatform/#workspace-tools",
      });
    } else if (kind === "goal") {
      await sendPush(user.email, {
        title: "Nytt internt mål",
        body: `${actorName(user.email)} la til «${item.title}».`,
        tag: `${kind}-${item.id}`,
        url: "/crmplatform/#workspace-tools",
      });
    }
    return res.status(201).json({ item });
  }

  if (req.method === "PATCH") {
    const id = cleanText(req.body?.id, 120);
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Elementet ble ikke funnet." });
    const current = items[index];
    const changes = req.body?.changes;
    if (current.kind === "note" && Object.hasOwn(changes || {}, "content") && /^note-[a-zA-Z0-9-]{8,115}$/.test(id)) {
      const live = (await readCollection(noteCollection(id)))[0];
      if (live?.state) return res.status(409).json({ error: "Notatet redigeres nå i felles skriveflate. Oppdater siden før du lagrer." });
    }
    const updated = current.kind === "task"
      ? sanitizeTask(req.body?.changes, current, user.email)
      : current.kind === "note"
        ? sanitizeNote(changes, current, user.email)
        : current.kind === "goal" ? sanitizeGoal(req.body?.changes, current, user.email) : null;
    if (!updated) return res.status(400).json({ error: "Fyll ut de obligatoriske feltene." });
    items[index] = { ...updated, kind: current.kind };
    await writeCollection("workspace", items);
    if (current.kind === "task") {
      const notification = taskNotification(current, items[index], user.email);
      if (notification) await sendPush(user.email, notification);
    } else if (current.kind === "goal" && !current.completed && items[index].completed) {
      await sendPush(user.email, {
        title: "Internt mål fullført",
        body: `${actorName(user.email)} fullførte «${items[index].title}».`,
        tag: `goal-${items[index].id}`,
        url: "/crmplatform/#workspace-tools",
      });
    }
    const responseItem = current.kind === "note" ? (await notesWithLiveContent([items[index]], readCollection))[0] : items[index];
    return res.status(200).json({ item: responseItem });
  }

  if (req.method === "DELETE") {
    if (req.body?.operation === "delete-completed-tasks") {
      const deletion = removeCompletedTasks(items);
      if (deletion.deletedCount) await writeCollection("workspace", deletion.remaining);
      return res.status(200).json({ ok: true, deletedCount: deletion.deletedCount, deletedIds: deletion.deletedIds });
    }
    const id = cleanText(req.query?.id || req.body?.id, 120);
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Elementet ble ikke funnet." });
    const deleted = items.splice(index, 1)[0];
    await writeCollection("workspace", items);
    if (deleted.kind === "note" && /^note-[a-zA-Z0-9-]{8,115}$/.test(id)) {
      await Promise.all([writeCollection(noteCollection(id), []), writeCollection(noteCollection(id, "note-editors"), [])]);
    }
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

function rentalPayload(items) {
  const data = splitRentalItems(items);
  const activeTenants = data.tenants.filter((tenant) => tenant.active !== false);
  return {
    ...data,
    summary: {
      activeTenants: activeTenants.length,
      monthlyRent: activeTenants.reduce((sum, tenant) => sum + (Number(tenant.monthlyRent) || 0), 0),
    },
  };
}

async function rentalsHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  let items = await readCollection("rentals");

  const duplicateRepair = unlinkDuplicateTenantIds(items, user.email);
  if (duplicateRepair.changed) {
    items = duplicateRepair.items;
    await writeCollection("rentals", items);
  }

  if (req.method === "GET") {
    if (!items.length) {
      items = seedRentalItems(user.email);
      await writeCollection("rentals", items);
    }
    return res.status(200).json(rentalPayload(items));
  }

  if (req.method === "POST" && req.body?.kind === "tenant") {
    const tenant = sanitizeTenant(req.body?.item || {}, {}, user.email);
    if (!tenant) return res.status(400).json({ error: "Leietakeren må ha et navn." });
    items.unshift({ ...tenant, kind: "tenant" });
    await writeCollection("rentals", items);
    return res.status(201).json({ tenant: rentalPayload(items).tenants.find((item) => item.id === tenant.id) });
  }

  if (req.method === "POST" && req.body?.kind === "payment") {
    const tenantId = cleanText(req.body?.item?.tenantId, 120);
    if (!items.some((item) => item.kind === "tenant" && item.id === tenantId)) {
      return res.status(404).json({ error: "Leietakeren ble ikke funnet." });
    }
    const existingIndex = items.findIndex((item) => item.kind === "payment"
      && item.tenantId === tenantId
      && Number(item.year) === Number(req.body?.item?.year)
      && Number(item.month) === Number(req.body?.item?.month));
    const payment = sanitizePayment(req.body?.item || {}, existingIndex >= 0 ? items[existingIndex] : {}, user.email);
    if (!payment) return res.status(400).json({ error: "Betalingen har ugyldig måned eller dato." });
    if (existingIndex >= 0) items[existingIndex] = { ...payment, kind: "payment" };
    else items.push({ ...payment, kind: "payment" });
    await writeCollection("rentals", items);
    return res.status(existingIndex >= 0 ? 200 : 201).json({ payment: { ...payment, kind: "payment" } });
  }

  if (req.method === "PATCH") {
    const kind = cleanText(req.body?.kind, 40);
    const id = cleanText(req.body?.id, 120);
    const index = items.findIndex((item) => item.id === id && item.kind === kind);
    if (index < 0) return res.status(404).json({ error: "Elementet ble ikke funnet." });
    const current = items[index];
    const updated = kind === "tenant"
      ? sanitizeTenant(req.body?.changes || {}, current, user.email)
      : kind === "room-keys" ? sanitizeRoomKeys(req.body?.changes || {}, current, user.email) : null;
    if (!updated) return res.status(400).json({ error: "Endringen inneholder ugyldige verdier." });
    items[index] = { ...updated, kind };
    await writeCollection("rentals", items);
    const data = rentalPayload(items);
    return res.status(200).json(kind === "tenant"
      ? { tenant: data.tenants.find((item) => item.id === id) }
      : { room: data.rooms.find((item) => item.id === id) });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function appendLeadActivity(activity, userEmail) {
  if (!activity?.leadId) return;
  try {
    const activities = await readCollection("activities");
    const sanitized = sanitizeActivity(activity, {}, userEmail);
    if (!sanitized) return;
    activities.unshift(sanitized);
    await writeCollection("activities", activities.slice(0, 3000));
  } catch (error) {
    console.error("Lead activity log failed", error?.message);
  }
}

async function activitiesHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const activities = await readCollection("activities");

  if (req.method === "GET") {
    const leadId = cleanText(req.query?.leadId, 120);
    const limit = Math.max(1, Math.min(Number(req.query?.limit) || 100, 500));
    const visible = activities
      .filter((item) => !leadId || item.leadId === leadId)
      .sort((left, right) => String(right.occurredAt).localeCompare(String(left.occurredAt)))
      .slice(0, limit);
    return res.status(200).json({ activities: visible });
  }

  if (req.method === "POST") {
    const activity = sanitizeActivity(req.body?.activity || req.body, {}, user.email);
    if (!activity) return res.status(400).json({ error: "Velg kunde og skriv hva som skjedde." });
    activities.unshift(activity);
    await writeCollection("activities", activities.slice(0, 3000));
    return res.status(201).json({ activity });
  }

  if (req.method === "DELETE") {
    const id = cleanText(req.query?.id || req.body?.id, 120);
    const index = activities.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Aktiviteten ble ikke funnet." });
    activities.splice(index, 1);
    await writeCollection("activities", activities);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function bookingsHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const bookings = await readCollection("bookings");

  if (req.method === "GET") {
    return res.status(200).json({
      bookings: bookings.sort((left, right) => `${left.date} ${left.startTime}`.localeCompare(`${right.date} ${right.startTime}`)),
    });
  }

  if (req.method === "POST") {
    const booking = sanitizeBooking(req.body?.booking || req.body, {}, user.email);
    if (!booking) return res.status(400).json({ error: "Fyll ut tittel, dato og et gyldig tidsrom." });
    const conflict = bookingConflict(bookings, booking);
    if (conflict) return res.status(409).json({ error: `Tiden overlapper med «${conflict.title}» (${conflict.startTime}–${conflict.endTime}).` });
    bookings.push(booking);
    await writeCollection("bookings", bookings);
    await appendLeadActivity({ leadId: booking.leadId, type: "Booking", details: `${booking.service} booket ${booking.date} kl. ${booking.startTime}–${booking.endTime}.` }, user.email);
    await sendPush(user.email, {
      title: "Ny booking i Loki CRM",
      body: `${actorName(user.email)} booket «${booking.title}» ${booking.date} kl. ${booking.startTime}.`,
      tag: `booking-${booking.id}`,
      url: "/crmplatform/#operations",
    });
    return res.status(201).json({ booking });
  }

  if (req.method === "PATCH") {
    const id = cleanText(req.body?.id, 120);
    const index = bookings.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Bookingen ble ikke funnet." });
    const previous = bookings[index];
    const booking = sanitizeBooking(req.body?.changes || {}, bookings[index], user.email);
    if (!booking) return res.status(400).json({ error: "Fyll ut tittel, dato og et gyldig tidsrom." });
    const conflict = bookingConflict(bookings, booking);
    if (conflict) return res.status(409).json({ error: `Tiden overlapper med «${conflict.title}» (${conflict.startTime}–${conflict.endTime}).` });
    bookings[index] = booking;
    await writeCollection("bookings", bookings);
    if (booking.status !== previous.status || booking.date !== previous.date || booking.startTime !== previous.startTime) {
      await sendPush(user.email, {
        title: "Booking oppdatert",
        body: `${actorName(user.email)} oppdaterte «${booking.title}» til ${booking.date} kl. ${booking.startTime} (${booking.status}).`,
        tag: `booking-${booking.id}`,
        url: "/crmplatform/#operations",
      });
    }
    return res.status(200).json({ booking });
  }

  if (req.method === "DELETE") {
    const id = cleanText(req.query?.id || req.body?.id, 120);
    const index = bookings.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Bookingen ble ikke funnet." });
    bookings.splice(index, 1);
    await writeCollection("bookings", bookings);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function googleCalendarHandler(req, res) {
  if (!requireUser(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const calendar = await loadGoogleCalendar({ refresh: String(req.query?.refresh || "") === "1" });
  return res.status(200).json(calendar);
}

async function presenceHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  if (!["GET", "POST", "DELETE"].includes(req.method)) return res.status(405).json({ error: "Method not allowed" });
  const collection = presenceCollection(user.email);
  if (!collection) return res.status(403).json({ error: "Brukeren har ikke tilgang til tilstedeværelsesstatus." });

  const existing = (await readCollection(collection))[0] || {};
  if (req.method === "POST") await writeCollection(collection, [presenceHeartbeat(user.email, existing, new Date(), user.name)]);
  else if (req.method === "DELETE") await writeCollection(collection, [presenceOffline(user.email, existing, new Date(), user.name)]);

  const accessRecords = await readAccessRecords();
  const members = [
    ...CRM_OWNERS.map((owner) => ({ email: owner.email, name: owner.name })),
    ...accessRecords.filter((record) => record.kind === "user" && record.status === "active").map((record) => ({ email: record.email, name: record.name })),
  ];
  const records = await Promise.all(members.map(async (owner) => {
    const items = await readCollection(presenceCollection(owner.email));
    return items[0] || null;
  }));
  return res.status(200).json({ users: presenceStatus(records.filter(Boolean), user.email, new Date(), members), onlineWindowSeconds: 150 });
}

async function pushHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  if (!["GET", "POST", "DELETE"].includes(req.method)) return res.status(405).json({ error: "Method not allowed" });

  const subscriptions = await readCollection(PUSH_COLLECTION);
  if (req.method === "GET") {
    return res.status(200).json({
      configured: pushConfigured(),
      publicKey: pushConfigured() ? pushPublicKey() : "",
      ...publicSubscriptionStatus(subscriptions, user.email),
    });
  }

  if (!pushConfigured()) return res.status(503).json({ error: "Pushvarsler er ikke konfigurert ennå." });

  if (req.method === "POST") {
    const incoming = req.body?.subscription || req.body;
    const id = subscriptionId(String(incoming?.endpoint || ""));
    const existing = subscriptions.find((item) => item.id === id) || {};
    const subscription = sanitizeSubscription(incoming, user.email, existing);
    if (!subscription) return res.status(400).json({ error: "Nettleserabonnementet er ugyldig." });
    const remaining = subscriptions.filter((item) => item.id !== subscription.id);
    remaining.unshift(subscription);
    await writeCollection(PUSH_COLLECTION, remaining.slice(0, MAX_SUBSCRIPTIONS));
    return res.status(201).json({ ok: true, subscribed: true, device: subscription.device });
  }

  const endpoint = String(req.body?.endpoint || "");
  const id = subscriptionId(endpoint);
  const remaining = subscriptions.filter((item) => !(item.id === id && item.userEmail === user.email));
  await writeCollection(PUSH_COLLECTION, remaining);
  return res.status(200).json({ ok: true, subscribed: false });
}

async function nativePushHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  if (!["GET", "POST", "DELETE"].includes(req.method)) return res.status(405).json({ error: "Method not allowed" });
  const devices = await readCollection(NATIVE_PUSH_COLLECTION);
  if (req.method === "GET") return res.status(200).json({ configured: nativePushConfigured(), deviceCount: devices.filter((item) => item.userEmail === user.email).length });
  const id = nativeDeviceId(String(req.body?.token || "").trim().toLowerCase());
  if (req.method === "DELETE") {
    await writeCollection(NATIVE_PUSH_COLLECTION, devices.filter((item) => !(item.id === id && item.userEmail === user.email)));
    return res.status(200).json({ ok: true });
  }
  const previous = devices.find((item) => item.id === id) || {};
  const device = sanitizeNativeDevice(req.body, user.email, previous);
  if (!device) return res.status(400).json({ error: "Ugyldig iPhone-enhet." });
  await writeCollection(NATIVE_PUSH_COLLECTION, [device, ...devices.filter((item) => item.id !== id)].slice(0, MAX_NATIVE_PUSH_DEVICES));
  return res.status(201).json({ ok: true, configured: nativePushConfigured() });
}

async function quotesHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const quotes = await readCollection("quotes");

  if (req.method === "GET") {
    return res.status(200).json({ quotes: quotes.sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt))) });
  }

  if (req.method === "POST") {
    const quote = sanitizeQuote(req.body?.quote || req.body, {}, user.email);
    if (!quote) return res.status(400).json({ error: "Fyll ut kunde, prosjekt og minst én tilbudslinje." });
    quotes.unshift(quote);
    await writeCollection("quotes", quotes);
    await appendLeadActivity({ leadId: quote.leadId, type: "Tilbud", details: `Tilbud ${quote.number} opprettet på ${quote.total.toLocaleString("nb-NO")} kr.` }, user.email);
    await sendPush(user.email, {
      title: "Nytt tilbud i Loki CRM",
      body: `${actorName(user.email)} opprettet tilbud ${quote.number} for «${quote.customerName}».`,
      tag: `quote-${quote.id}`,
      url: "/crmplatform/#operations",
    });
    return res.status(201).json({ quote });
  }

  if (req.method === "PATCH") {
    const id = cleanText(req.body?.id, 120);
    const index = quotes.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Tilbudet ble ikke funnet." });
    const previousStatus = quotes[index].status;
    const quote = sanitizeQuote(req.body?.changes || {}, quotes[index], user.email);
    if (!quote) return res.status(400).json({ error: "Fyll ut kunde, prosjekt og minst én tilbudslinje." });
    quotes[index] = quote;
    await writeCollection("quotes", quotes);
    if (quote.status !== previousStatus) {
      await appendLeadActivity({ leadId: quote.leadId, type: "Tilbud", details: `Tilbud ${quote.number} markert som «${quote.status}».` }, user.email);
      await sendPush(user.email, {
        title: "Tilbudsstatus oppdatert",
        body: `${actorName(user.email)} markerte tilbud ${quote.number} som «${quote.status}».`,
        tag: `quote-${quote.id}`,
        url: "/crmplatform/#operations",
      });
    }
    return res.status(200).json({ quote });
  }

  if (req.method === "DELETE") {
    const id = cleanText(req.query?.id || req.body?.id, 120);
    const index = quotes.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "Tilbudet ble ikke funnet." });
    quotes.splice(index, 1);
    await writeCollection("quotes", quotes);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method not allowed" });
}

async function backupHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const [leads, workspace, rentals, projects, audio, audioComments, audioReviews, projectImages, audioPlaylists, documents, receipts, activities, bookings, quotes, mailSort, prospects, prospectRuns, tenantBookingUsers, tenantBookings, annualWheelRecords] = await Promise.all([
    readCollection("leads"),
    readCollection("workspace"),
    readCollection("rentals"),
    readCollection("projects"),
    readCollection("audio"),
    readCollection("audio-comments"),
    readCollection("audio-reviews"),
    readCollection("project-images"),
    readCollection("audio-playlists"),
    readCollection("documents"),
    readCollection("receipts"),
    readCollection("activities"),
    readCollection("bookings"),
    readCollection("quotes"),
    readCollection("mail-sort"),
    readCollection("cold-call-pool"),
    readCollection("cold-call-runs"),
    readCollection("tenant-booking-users"),
    readCollection("tenant-bookings"),
    readCollection("annual-wheel"),
  ]);
  const projectExport = createProjectExport(projects, audio, "", audioComments, projectImages, audioPlaylists, audioReviews);
  const safeDocuments = documents.map(({ pathname, uploadedBy, ...document }) => document);
  const safeReceipts = receipts.map(({ pathname, uploadedBy, ...receipt }) => receipt);
  return res.status(200).json({
    version: 1,
    exportedAt: new Date().toISOString(),
    exportedBy: user.email,
    studio: "Loki Lydstudio",
    containsPersonalData: true,
    leads,
    workspace: await notesWithLiveContent(workspace, readCollection),
    rentals,
    projects: projectExport.projects,
    audioFiles: projectExport.files,
    projectImages: projectExport.imageFiles,
    audioComments: audioComments.map(publicAudioComment),
    audioReviews: audioReviews.map(publicAudioReview),
    documents: safeDocuments,
    receipts: safeReceipts,
    activities,
    bookings,
    quotes,
    mailPreferences: mailSort,
    coldCallPool: prospects,
    coldCallRuns: prospectRuns,
    tenantBookingUsers,
    tenantBookings,
    annualWheel: sanitizeAnnualWheel(annualWheelRecords[0] || defaultAnnualWheel()),
  });
}

async function annualWheelHandler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  const records = await readCollection("annual-wheel");
  const existing = sanitizeAnnualWheel(records[0] || defaultAnnualWheel());
  if (req.method === "GET") return res.status(200).json({ wheel: existing });
  if (req.method === "PUT" || req.method === "PATCH") {
    const wheel = sanitizeAnnualWheel(req.body?.wheel || req.body || {}, existing, user.email);
    await writeCollection("annual-wheel", [wheel]);
    return res.status(200).json({ wheel });
  }
  return res.status(405).json({ error: "Method not allowed" });
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const action = String(req.query?.action || "");
  if (!isConfigured()) return res.status(503).json({ error: "CRM-lagringen er ikke aktivert." });
  try {
    const publicActions = new Set([
      "public-link",
      "public-share",
      "public-comments",
      "public-stream",
      "public-playlist",
      "public-playlist-comments",
      "public-playlist-stream",
      "public-review",
      "jotta-sync",
      "jotta-download",
      "prospect-sync",
      "access",
    ]);
    const tenantPublic = action.startsWith("tenant-") && !action.startsWith("tenant-admin");
    if (!publicActions.has(action) && !tenantPublic) {
      const selfService = new Set(["profile", "profile-avatar-upload", "profile-avatar-stream", "presence", "push", "native-push"]);
      const permission = selfService.has(action)
        ? "read"
        : ["backup", "project-export"].includes(action)
          ? "export"
          : req.method === "DELETE"
            ? "delete"
            : ["GET", "HEAD"].includes(req.method)
              ? "read"
              : "write";
      if (!await requireCrmAccess(req, res, permission)) return;
    }
    if (action === "access") return await accessHandler(req, res);
    if (action === "projects") return await projectsHandler(req, res);
    if (action === "project-export") return await projectExportHandler(req, res);
    if (action === "upload") return await uploadHandler(req, res);
    if (action === "project-image-upload") return await projectImageUploadHandler(req, res);
    if (action === "profile-avatar-upload") return await profileAvatarUploadHandler(req, res);
    if (action === "profile") return await userProfileHandler(req, res);
    if (action === "profile-avatar-stream") return await profileAvatarStreamHandler(req, res);
    if (action === "project-images") return await projectImagesHandler(req, res);
    if (action === "project-image-stream") return await projectImageStreamHandler(req, res);
    if (action === "audio") return await audioHandler(req, res);
    if (action === "audio-playlists") return await audioPlaylistsHandler(req, res);
    if (action === "audio-comments") return await audioCommentsHandler(req, res);
    if (action === "internal-stream") return await internalStreamHandler(req, res);
    if (action === "public-link") return await publicShortLinkHandler(req, res);
    if (action === "public-share") return await publicShareHandler(req, res);
    if (action === "public-comments") return await publicCommentsHandler(req, res);
    if (action === "public-stream") return await publicStreamHandler(req, res);
    if (action === "public-playlist") return await publicPlaylistHandler(req, res);
    if (action === "public-playlist-comments") return await publicPlaylistCommentsHandler(req, res);
    if (action === "public-playlist-stream") return await publicPlaylistStreamHandler(req, res);
    if (action === "public-review") return await publicReviewHandler(req, res);
    if (action === "jotta-sync") return await jottaSyncHandler(req, res);
    if (action === "jotta-download") return await jottaDownloadHandler(req, res);
    if (action === "workspace") return await workspaceHandler(req, res);
    if (action === "note-live") return await noteLiveHandler(req, res);
    if (action === "rentals") return await rentalsHandler(req, res);
    if (action === "activities") return await activitiesHandler(req, res);
    if (action === "bookings") return await bookingsHandler(req, res);
    if (action.startsWith("tenant-")) return await tenantBookingHandler(req, res);
    if (action === "google-calendar") return await googleCalendarHandler(req, res);
    if (action === "presence") return await presenceHandler(req, res);
    if (action === "push") return await pushHandler(req, res);
    if (action === "native-push") return await nativePushHandler(req, res);
    if (action === "quotes") return await quotesHandler(req, res);
    if (action === "annual-wheel") return await annualWheelHandler(req, res);
    if (action === "backup") return await backupHandler(req, res);
    if (action === "prospects") return await prospectsHandler(req, res);
    if (action === "prospect-sync") return await prospectSyncHandler(req, res);
    return res.status(404).json({ error: "Ukjent studiohandling." });
  } catch (error) {
    console.error(`Studio API failed (${action})`, error?.message);
    return res.status(503).json({ error: "Studiomodulen kunne ikke fullføre handlingen." });
  }
};
