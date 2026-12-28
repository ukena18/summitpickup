import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { supportRequest } from "./support.mjs";
import { venueRequest } from "./venues.mjs";
import { contributions } from "./contributions.mjs";
import { profiles, authenticate, normalizePhone, profileId, profileKey, historyPhone } from "./profiles.mjs";
import { recoverSplits, splitGame, paired, registerHour, moveHour } from "./split.mjs";
import { publicName, reviewSlots, reviewKeys, reviewMatches, reviewRequest } from "./reviews.mjs";

import {currentPolicies,policies} from "./policies.mjs";
const hash = (s) => createHash("sha256").update(String(s)).digest("hex");
const eq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const json = (data, status = 200) => ({
  statusCode: status,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(data),
});
const clean = (s) =>
  String(s || "")
    .trim()
    .slice(0, 100);
export const organizerAuthorized = (body) =>
  !!process.env.SOCCER_ADMIN_SECRET &&
  eq(body.adminSecret || "", process.env.SOCCER_ADMIN_SECRET);
// Convert Frisco wall time to UTC for calendar exports and game cutoffs.
function mountainTimestamp(day, time) {
  const local = `${day}T${time}:00`;
  const [date, clock] = local.split("T");
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = clock.split(":").map(Number);
  const localUTC = Date.UTC(y, mo - 1, d, h, mi);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  let guess = localUTC + 7 * 3600000;
  for (let n = 0; n < 3; n++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(p => [p.type, p.value]));
    const actualLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    guess += localUTC - actualLocal;
  }
  return guess;
}
export const gameEndTimestamp = session => mountainTimestamp(session.date,session.end);
export const isArchived = (session, nowMs = Date.now()) =>
  nowMs >= gameEndTimestamp(session) + 4 * 24 * 60 * 60 * 1000;

function scheduleOrder(a,b) {
  if (a.ended !== b.ended) return a.ended ? 1 : -1;
  if (a.ended) return b.endsAt - a.endsAt;
  return Number(a.status === "cancelled") - Number(b.status === "cancelled") || a.startsAt - b.startsAt;
}

// Keep identifiers inside the request. Only aggregate numbers leave this helper.
function impactReport() {
  const periods = new Map();
  function period(key) {
    if (!periods.has(key)) periods.set(key, {
      games: 0, minutes: 0, tracked: 0, visits: 0, players: new Set(), breakdown: {},
    });
    return periods.get(key);
  }
  period("all");
  const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  return {
    include(game, confirmed) {
      const year = game.date.slice(0, 4);
      const attendees = confirmed.filter(r => r.attended === true);
      const tracked = confirmed.some(r => typeof r.attended === "boolean");
      for (const [key, group] of [["all", year], [year, game.date.slice(5, 7)]]) {
        const p = period(key);
        p.games++;
        p.minutes += minutes(game.end) - minutes(game.start);
        if (tracked) p.tracked++;
        p.visits += attendees.length;
        for (const r of attendees) p.players.add(historyPhone(r) || r.playerId);
        if (tracked) p.breakdown[group] = (p.breakdown[group] ?? 0) + attendees.length;
        else p.breakdown[group] ??= null;
      }
    },
    totals() {
      return Object.fromEntries(Array.from(periods, ([key, { players, ...counts }]) =>
        [key, { ...counts, unique: players.size }]));
    },
  };
}

export function createAPI({ read, save, all, claimSplit, backupService, requireProfile=false, now = () => Date.now() }) {
  const recordEvent = async (action, who, detail) =>
    save("audit/" + Date.now() + "-" + randomUUID(), {
      action,
      who,
      detail,
      at: new Date().toISOString(),
    });
  const adminOK = organizerAuthorized;
  const sessionKey = (id) => "sessions/" + id;
  const registrationKey = (id, playerId) =>
    "registrations/" + id + "/" + playerId;
  const active = (r) => r.status === "confirmed" || r.status === "waitlist";
  const needsHourReply = from => from==="Hour changed" || from==="Supervisor added";
  async function roster(id,includeInactive=false) {
    const regs = (await all("registrations/" + id + "/"))
      .filter(r=>includeInactive || active(r))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return regs;
  }
  async function promote(id) {
    const session = await read(sessionKey(id), null);
    if (session?.status !== "open" || gameEndTimestamp(session) <= now()) return;
    const regs = await roster(id);
    const confirmed = regs.filter((r) => r.status === "confirmed");
    const wait = regs.filter((r) => r.status === "waitlist");
    const seats = confirmed.concat(wait.slice(0, Math.max(0, session.capacity - confirmed.length)));
    for (const [index,next] of seats.entries()) {
      const substitute = index >= session.capacity - (session.subSpots || 0);
      const fromWaitlist = next.status === "waitlist";
      if (!fromWaitlist && !!next.substitute === substitute) continue;
      const from = fromWaitlist ? "waitlist" : next.substitute ? "substitute" : "confirmed";
      next.status = "confirmed";
      next.substitute = substitute;
      next.updatedAt = new Date().toISOString();
      next.promotion = {id:randomUUID(),from,at:next.updatedAt};
      await save(registrationKey(id, next.playerId), next);
      await recordEvent(from === "confirmed" ? "role_changed" : "promoted", next.name, { sessionId: id, from, substitute });
    }
  }
  return async (event) => {
    try {
      const method = event.httpMethod;
      if (method === "OPTIONS") return json({ ok: true });
      const body = method === "POST" ? JSON.parse(event.body || "{}") : {};
      const action = method === "GET" ? "list" : body.action;
      const auth={admin:adminOK(body),read,save,all,claimSplit,json,eq,hash,now,recordEvent,
        mountainTimestamp,roster,registrationKey};
      if(action==="getPolicies"||action==="adminPublishPolicies")return await policies(body,auth);
      if(["playerSignup","playerLogin","playerLogout","playerChangePin","playerRename","adminProfiles","adminEditProfile","adminResetPin"].includes(action))
        return await profiles(body,auth);
      const playerRequest=["list","register","cancel","confirmHour","rides","setRide","reviewGames","submitReview"].includes(action);
      const accountRequest=playerRequest && clean(body.playerId).startsWith("pin-");
      const profile=accountRequest ? await authenticate(body,auth) : null;
      if(accountRequest&&!profile)
        return json({error:"Sign in again to access your games.",expired:true},401);
      const owns=r=>profile ? historyPhone(r)===historyPhone(profile) :
        !!body.playerSecret && r.playerId===body.playerId && eq(r.secretHash,hash(body.playerSecret));
      const claimed=async r=>{
        const phone=historyPhone(r);
        return phone && (await read(profileKey(profileId(phone,hash)),null))?.pinHash;
      };
      // Existing browser registrations keep their record IDs and attendance history.
      async function ownedRegistration(id){
        if(profile)return (await roster(id)).find(owns);
        const r=await read(registrationKey(id,clean(body.playerId)),null);
        return r && owns(r) && !await claimed(r)?r:null;
      }
      if(action==="adminMoveHour" || action==="adminAddSupervisor"){
        if(!adminOK(body))return json({error:"Incorrect admin password."},403);
        return await moveHour(body,{read,save,roster,claimSplit,json,now,gameEndTimestamp,promote,recordEvent});
      }
      if (action==="adminSplitPreview" || action==="adminSplitGame") {
        if (!adminOK(body)) return json({error:"Incorrect admin password."},403);
        return await splitGame(body,{read,save,roster,hash,json,now,mountainTimestamp,recordEvent,claimSplit});
      }
      if (["update","delete","adminEditPlayer","adminRemovePlayer","adminAttendance","register","cancel","setRide"].includes(action)
          && (await read(sessionKey(clean(body.sessionId)),null))?.splitLock)
        return json({error:"The roster has changed. Refresh and try again."},409);
      if (["adminReviews","adminReviewStatus","publicReviews","reviewGames","submitReview"].includes(action))
        return requireProfile && playerRequest && !profile ? json({error:"Sign in to leave a review."},403) : await reviewRequest(body,{admin:adminOK(body),profile,claimSplit,json,all,read,save,hash,eq,now,gameEndTimestamp,owns});
      if (["adminContributionSave","adminContributions","adminReceipts","adminSaveReceipt","adminPayReceipt"].includes(action)) {
        if (!adminOK(body)) return json({error:"Incorrect admin password."},403);
        return await contributions(body,{read,save,all,json,now,claimSplit});
      }
      if (["adminBackupStatus","adminBackupNow","adminAttendanceReport"].includes(action)) {
        if (!adminOK(body)) return json({error:"Incorrect admin password."},403);
        if (action !== "adminAttendanceReport") {
          const backups = backupService();
          return json(await (action==="adminBackupNow" ? backups.run("manual") : backups.status()));
        }
        const {from="",to=""} = body;
        const valid = d => typeof d==="string" && (!d || (/^\d{4}-\d\d-\d\d$/.test(d) &&
          Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d)));
        if (!valid(from) || !valid(to) || (from && to && from>to))
          return json({error:"Check the date range."},400);
        const instant = now();
        const games = (await all("sessions/")).filter(s=>s.status==="open" && gameEndTimestamp(s)<=instant &&
          (!from || s.date>=from) && (!to || s.date<=to))
          .sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
        const rows = [];
        for (const game of games) {
          for (const r of await roster(game.id)) {
            if (r.status!=="confirmed") continue;
            rows.push([game.date, game.start, game.end, game.location, r.name,
              r.substitute ? "substitute" : "regular",
              r.attended===true ? "Attended" : r.noShow && r.attended===false ? "No-show" : "Unmarked"]);
          }
        }
        return json({rows});
      }
      if (["adminVenues","adminVenueSave","adminVenueImages","adminVenueRemove"].includes(action)) {
        if (!adminOK(body)) return json({ error: "Incorrect admin password." }, 403);
        return await venueRequest(body,{read,save,all,json});
      }
      if (typeof action === "string" && action.startsWith("support")) {
        return await supportRequest(body, {
          read,save,all,json,admin:adminOK(body),
          async annual(year) {
            const report = impactReport();
            for (const game of await all("sessions/")) {
              if (game.status !== "open" || !game.date.startsWith(year+"-") || gameEndTimestamp(game)>now()) continue;
              report.include(game,(await roster(game.id)).filter(r=>r.status==="confirmed"));
            }
            return report.totals()[year];
          }
        });
      }
      if (action === "login") {
        return adminOK(body)
          ? json({ ok: true })
          : json({ error: "Incorrect admin password." }, 403);
      }
      if (action === "list" || action === "adminList") {
        if (action === "adminList" && !adminOK(body))
          return json({ error: "Incorrect admin password." }, 403);
        const admin = action === "adminList";
        const impact = admin ? impactReport() : null;
        const misses = new Map();
        const instant = now();
        let schedule=await all("sessions/");
        if(admin && await recoverSplits(schedule,{claimSplit,now,read,save}))schedule=await all("sessions/");
        const sessions = schedule
          .filter(s => !s.splitLock && s.status !== "deleted" && (admin || !isArchived(s, instant)))
          .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
        const output = [];
        const reviewPlayers = [];
        const upcomingRosters = new Map();
        for (const s of sessions) {
          const regs = await roster(s.id);
          if (body.playerId && body.playerSecret) reviewPlayers.push(...regs);
          if(admin && s.status==="open" && gameEndTimestamp(s)>instant)upcomingRosters.set(s.id,regs);
          let mine = regs.find(owns);
          if(mine && !profile && await claimed(mine))mine=null;
          const confirmed = regs.filter(r => r.status === "confirmed");
          if (admin && s.status === "open" && gameEndTimestamp(s) <= instant) {
            impact.include(s, confirmed);
            for (const r of confirmed) {
              if (!r.noShow || r.attended !== false) continue;
              const key = historyPhone(r) || r.playerId;
              const entry = misses.get(key) || {games:[]};
              entry.name = r.name;
              if (!entry.games.includes(s.id)) entry.games.push(s.id);
              misses.set(key, entry);
            }
          }
          const waitlist = regs.filter(r => r.status === "waitlist");
          const pending = [], hourReplies = [];
          const upcoming=s.status==="open" && gameEndTimestamp(s)>instant;
          const myHour=upcoming && mine?.status==="confirmed" && needsHourReply(mine.promotion?.from)
            ? mine.promotion.id : null;
          if (admin && s.status === "open" && gameEndTimestamp(s)>instant) {
            // The original kickoff stayed the same. Keep the player's notice, but skip the admin call.
            const changes=regs.filter(r=>r.promotion &&
              !(s.secondHourId && r.status==="confirmed" && r.promotion.from==="Game split"));
            for(let i=0;i<changes.length;i+=12){
              const batch=changes.slice(i,i+12);
              const results=await Promise.all(batch.map(async r=>{
                const {id,from}=r.promotion;
                if(needsHourReply(from) && await read("hourSeen/"+id,null))return "seen";
                return await read("contacted/"+id,null) ? "contacted" : "pending";
              }));
              batch.forEach((r,index)=>{
                if(results[index]==="pending")pending.push(r.promotion.id);
                else if(needsHourReply(r.promotion.from))
                  hourReplies.push({name:publicName(r.name),state:results[index]});
              });
            }
          }
          const endsAt = gameEndTimestamp(s);
          const {secondHourId,firstHourId,...details}=s;
          output.push({
            ...details, archived: isArchived(s, instant),
            startsAt: mountainTimestamp(s.date,s.start), endsAt,
            myStatus: mine?.status || null,
            ...(mine ? {mySubstitute:!!mine.substitute, myMove:mine.promotion?.from} : {}),
            ...(myHour ? {myHourId:myHour,myHourSeen:!!(await read("hourSeen/"+myHour,null))} : {}),
            ended: endsAt <= instant,
            confirmed: confirmed.map(r => ({ name: publicName(r.name), ...(r.substitute ? {substitute:true} : {}) })),
            waitlist: waitlist.map(r => ({ name: publicName(r.name) })),
            confirmedCount: confirmed.length,
            waitlistCount: waitlist.length,
            ...(admin ? { pending, hourReplies, attendedCount: confirmed.filter(r => r.attended === true).length } : {}),
          });
        }
        // Public cards only need a link between the two visible sessions.
        const byId=new Map(output.map(g=>[g.id,g]));
        for(const pair of sessions){
          const second=byId.get(pair.secondHourId);
          if(paired(pair,second)){
            const first=byId.get(pair.id);
            first.secondHourId=second.id;
            if(first.status==='open' && second.status==='open'){
              if(admin && upcomingRosters.has(first.id) && upcomingRosters.has(second.id)){
                const ids=new Set(upcomingRosters.get(first.id).filter(p=>p.status==="confirmed").map(p=>p.playerId));
                first.supervisorIds=second.supervisorIds=upcomingRosters.get(second.id)
                  .filter(p=>p.status==="confirmed" && ids.has(p.playerId)).map(p=>p.playerId);
              }
              if(first.myStatus && !second.myStatus)second.otherHourBooked=true;
              if(second.myStatus && !first.myStatus)first.otherHourBooked=true;
            }
          }
        }
        // Derive reminders from current rosters so they disappear when a spot fills.
        if(admin){
          for(const pair of sessions){
            if(!pair.secondHourId)continue;
            const first=byId.get(pair.id), second=byId.get(pair.secondHourId);
            if(!upcomingRosters.has(pair.id) || !upcomingRosters.has(pair.secondHourId) ||
              first.waitlistCount || first.confirmedCount>=first.capacity ||
              first.endsAt!==second.startsAt || first.location!==second.location)continue;
            const occupied=upcomingRosters.get(pair.id);
            const candidates=upcomingRosters.get(second.id).filter(r=>r.status==="confirmed" &&
              !occupied.some(p=>p.playerId===r.playerId || (p.phone && p.phone===r.phone)));
            if(candidates.length)first.vacancy={secondId:second.id,spots:first.capacity-first.confirmedCount,
              candidates:candidates.map(r=>r.playerId)};
          }
        }
        const matches=reviewMatches(sessions,reviewPlayers,body,{hash,eq,gameEndTimestamp,owns},instant);
        const reviewedGames=new Set(profile && matches.size ?
          (await Promise.all(reviewSlots(profile,hash).map(id=>read("reviews/"+id,null)))).map(r=>r?.sessionId):[]);
        for(const game of output){
          const player=matches.get(game.id);
          if(player)game.reviewed=reviewedGames.has(game.id)||(await Promise.all(reviewKeys(game.id,player,hash).map(key=>read("reviews/"+key,null)))).some(Boolean);
        }
        const noShows = [...misses.values()].sort((a,b)=>b.games.length-a.games.length);
        return json({ sessions: output.sort(scheduleOrder), policyVersion:(await currentPolicies(read)).version, ...(profile ? {profileName:profile.name,profilePhone:profile.phone} : {}), ...(admin ? { impact: impact.totals(), noShows } : {}) });
      }
      if (action === "rides" || action === "setRide") {
        const id = clean(body.sessionId);
        const game = await read(sessionKey(id), null);
        if (game?.status !== "open" || now() >= gameEndTimestamp(game))
          return json({error:"Game not available."}, 409);
        const player = await ownedRegistration(id);
        if (player?.status !== "confirmed")
          return json({error:"Confirmed players only"}, 403);
        const playerId=player.playerId,key=registrationKey(id,playerId);
        if (action === "setRide") {
          if (body.ride === null) delete player.ride;
          else {
            const {town, kind, contact, share} = body.ride || {};
            if (!["Frisco","Breckenridge","Dillon","Silverthorne"].includes(town) ||
                !["offer","need"].includes(kind) || share !== true ||
                typeof contact !== "string" || !/^\+?[0-9]{10,15}$/.test(contact))
              return json({error:"Check the ride details."},400);
            player.ride = {town, kind, contact, date:game.date, start:game.start, location:game.location};
          }
          await save(key, player);
        }
        const rides = (await roster(id)).filter(r => r.status === "confirmed" && r.ride &&
          r.ride.date === game.date && r.ride.start === game.start && r.ride.location === game.location)
          .map(({ride, name, playerId:owner}) => ({
            town:ride.town, kind:ride.kind, contact:ride.contact, name, mine:owner === playerId,
          }));
        return json({rides});
      }
      if (action === "create" || action === "update") {
        if (!adminOK(body))
          return json({ error: "Incorrect admin password." }, 403);
        const date = clean(body.date),
          start = clean(body.start),
          end = clean(body.end),
          location = clean(body.location),
          capacity = Number(body.capacity);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          Number.isNaN(Date.parse(date + "T12:00:00Z")) ||
          new Date(date + "T12:00:00Z").toISOString().slice(0, 10) !== date ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) ||
          start >= end ||
          !location ||
          !Number.isInteger(capacity) ||
          capacity < 2 ||
          capacity > 100
        )
          return json(
            { error: "Check date, time, location and capacity." },
            400,
          );
        const venue = body.venue ?? "auto", alert = body.alert ?? "normal";
        const validSubs = n => Number.isInteger(n) && n >= 0 && n <= capacity-2;
        if (!validSubs(body.subSpots ?? 0)) return json({error:"Check the substitute spots."},400);
        if (!["auto","indoor","outdoor"].includes(venue) ||
            !["normal","watch","snow","cancelled","notice"].includes(alert) ||
            (alert === "notice" && !clean(body.note)))
          return json({error:"Check the game alert."},400);
        const settings = {venue, alert, note:clean(body.note),
          status:["snow","cancelled"].includes(alert) ? "cancelled" : "open"};
        if (action === "update") {
          const s = await read(sessionKey(clean(body.sessionId)), null);
          if (!s || s.status === "deleted")
            return json({ error: "Game not found." }, 404);
          const subSpots = body.subSpots ?? s.subSpots ?? 0;
          if (!validSubs(subSpots)) return json({error:"Check the substitute spots."},400);
          const confirmed = (await roster(s.id)).filter(
            (r) => r.status === "confirmed",
          ).length;
          if (capacity < confirmed)
            return json(
              {
                error:
                  "Player limit cannot be lower than the number already registered.",
              },
              409,
            );
          // Older scheduling clients must not clear a cancellation by editing capacity.
          Object.assign(s, { date, start, end, location, capacity, subSpots });
          if (body.alert !== undefined) Object.assign(s, settings);
          else if (body.venue !== undefined) s.venue = venue;
          await save(sessionKey(s.id), s);
          await promote(s.id);
          await recordEvent("updated", "organizer", { sessionId: s.id, date, alert });
          return json({ ok: true });
        }
        const s = {
          id: randomUUID(),
          date,
          start,
          end,
          location,
          capacity,
          subSpots: body.subSpots ?? 0,
          ...settings,
          createdAt: new Date().toISOString(),
        };
        await save(sessionKey(s.id), s);
        await recordEvent("created", "organizer", { sessionId: s.id, date });
        return json({ ok: true });
      }
      if (action === "delete") {
        if (!adminOK(body))
          return json({ error: "Incorrect admin password." }, 403);
        const s = await read(sessionKey(clean(body.sessionId)), null);
        if (!s) return json({ error: "Game not found." }, 404);
        s.status = "deleted";
        await save(sessionKey(s.id), s);
        await recordEvent("deleted", "organizer", { sessionId: s.id });
        return json({ ok: true });
      }
      if (action === "confirmHour") {
        const id=clean(body.sessionId);
        const r=await ownedRegistration(id);
        if(!r)
          return json({error:"No matching active registration for this device."},403);
        const session=await read(sessionKey(id),null);
        if(session?.status!=="open" || session.splitLock || gameEndTimestamp(session)<=now() ||
          r.status!=="confirmed" || !needsHourReply(r.promotion?.from) || r.promotion.id!==body.promotionId)
          return json({error:"The roster has changed. Refresh and try again."},409);
        // A later move gets its own ID, even if the player returns to this hour.
        await save("hourSeen/"+r.promotion.id,{at:new Date(now()).toISOString()});
        return json({ok:true});
      }
      if (action === "adminContacted") {
        if (!adminOK(body)) return json({error:"Incorrect admin password."},403);
        const id=clean(body.sessionId);
        const session=await read(sessionKey(id),null);
        const r=(await roster(id)).find(r=>r.promotion && r.promotion.id===body.promotionId);
        if (!r || session?.status!=="open" || gameEndTimestamp(session)<=now())
          return json({error:"The roster has changed. Refresh and try again."},409);
        // Keep acknowledgments separate so a phone call cannot overwrite a cancellation.
        await save("contacted/"+r.promotion.id,{at:new Date().toISOString()});
        return json({ok:true});
      }
      if (action === "adminRoster") {
        if (!adminOK(body)) return json({ error: "Incorrect admin password." }, 403);
        const id = clean(body.sessionId);
        const session = await read(sessionKey(id), null);
        if (!session || session.status === "deleted") return json({ error: "Game not found." }, 404);
        const players = (await roster(id)).map((r) => ({
          playerId: r.playerId, name: r.name, displayName: publicName(r.name),
          status: r.status, phone: r.phone || null,
          ...(r.policyVersion && r.policyAcceptedAt ? {policyVersion:r.policyVersion,policyAcceptedAt:r.policyAcceptedAt} : {}),
          substitute: !!r.substitute, promotion:r.promotion,
          attended: r.attended === true,
          noShow: r.noShow === true,
        }));
        return json({ players });
      }
      if (action === "adminEditPlayer" || action === "adminRemovePlayer") {
        if (!adminOK(body)) return json({ error: "Incorrect admin password." }, 403);
        const id = clean(body.sessionId), playerId = clean(body.playerId);
        const session = await read(sessionKey(id), null);
        if (!session || session.status === "deleted") return json({ error: "Game not found." }, 404);
        const key = registrationKey(id, playerId);
        const r = await read(key, null);
        if (!r || !active(r)) return json({ error: "Active player not found." }, 404);
        if (action === "adminEditPlayer") {
          const name = clean(body.name);
          if (name.length < 2) return json({ error: "Player name must have at least two characters." }, 400);
          r.name = name;
          r.updatedAt = new Date().toISOString();
          await save(key, r);
          await recordEvent("player_edited", "organizer", { sessionId: id, playerId });
        } else {
          r.status = "removed";
          r.updatedAt = new Date().toISOString();
          await save(key, r);
          await recordEvent("player_removed", "organizer", { sessionId: id, playerId });
          await promote(id);
        }
        return json({ ok: true });
      }
      if (action === "adminAttendance") {
        if (!adminOK(body)) return json({ error: "Incorrect admin password." }, 403);
        const id = clean(body.sessionId), playerId = clean(body.playerId);
        const session = await read(sessionKey(id), null);
        if (!session || session.status === "deleted") return json({ error: "Game not found." }, 404);
        const key = registrationKey(id, playerId);
        const r = await read(key, null);
        if (!r || r.status !== "confirmed") return json({ error: "Confirmed player not found." }, 404);
        if (body.noShow === true && (session.status !== "open" || gameEndTimestamp(session)>now() || body.attended !== false))
          return json({error:"Only mark a no-show after a completed game."},400);
        if (body.attended === null) delete r.attended;
        else if (typeof body.attended === "boolean") r.attended = body.attended;
        else return json({ error: "Invalid attendance." }, 400);
        r.noShow = body.noShow === true;
        r.attendanceUpdatedAt = new Date().toISOString();
        await save(key, r);
        await recordEvent("attendance_updated", "admin", { sessionId: id, playerId, attended: body.attended });
        return json({ ok: true });
      }
      if (action === "register") {
        const policyVersion=(await currentPolicies(read)).version;
        if (body.policyVersion !== policyVersion)
          return json({ error: "Refresh the page to review the current player policies before signing up." }, 409);
        const phone=profile?.phone||normalizePhone(body.phone);
        if (!phone)
          return json({ error: "Enter a 10-digit US number, or include + and the country code." }, 400);
        if(!profile && (requireProfile || await claimed({phone})))return json({error:"Sign in again to access your games."},403);
        const id = clean(body.sessionId),
          name = clean(body.name||profile?.name),
          playerId = clean(body.playerId),
          playerSecret = clean(body.playerSecret);
        if (
          !name ||
          name.length < 2 ||
          !playerId ||
          !playerSecret ||
          playerSecret.length < 16
        )
          return json({ error: "Name and player identity required." }, 400);
        const s = await read(sessionKey(id), null);
        if (!s || s.status !== "open" || now() >= gameEndTimestamp(s))
          return json({ error: "Game not available." }, 404);
        const identityPhone=profile?historyPhone(profile):phone;
        return await registerHour(s,{phone,identityPhone,playerId},async (target,current)=>{
          const id=target.id;
          const key=registrationKey(id,playerId);
          const existing=await read(key,null);
          if(existing && active(existing))return json({error:"You are already registered for this game."},409);
          if(existing && !owns(existing))
            return json({error:"This registration belongs to another device."},403);
          const regs = current ?? await roster(id);
          if(profile && regs.some(owns))return json({error:"You are already registered for this game."},409);
          const filled = regs.filter(r => r.status === "confirmed").length;
          const status = filled < target.capacity ? "confirmed" : "waitlist";
          const substitute = status === "confirmed" && filled >= target.capacity-(target.subSpots || 0);
          const r = {
            sessionId: id,
            playerId,
            name,
            phone,
            ...(identityPhone!==phone?{identityPhone}:{}),
            secretHash: hash(profile?profile.id:playerSecret),
            policyVersion,
            policyAcceptedAt: new Date(now()).toISOString(),
            substitute,
            status,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          await save(key, r);
          await recordEvent("registered", name, { sessionId: id, playerId, status, policyVersion });
          return json({ ok: true, status, substitute, sessionId:id });
        },{read,roster,claimSplit,json,now,gameEndTimestamp});
      }
      if (action === "cancel") {
        const id = clean(body.sessionId), r=await ownedRegistration(id);
        if (!r || !active(r))
          return json(
            { error: "No matching active registration for this device." },
            403,
          );
        const key=registrationKey(id,r.playerId);
        r.status = "cancelled";
        r.updatedAt = new Date().toISOString();
        await save(key, r);
        await recordEvent("cancelled", r.name, { sessionId: id });
        await promote(id);
        return json({ ok: true });
      }
      if (action === "audit") {
        if (!adminOK(body))
          return json({ error: "Incorrect admin password." }, 403);
        const logs = (await all("audit/"))
          .sort((a, b) => b.at.localeCompare(a.at))
          .slice(0, 100);
        return json({ logs });
      }
      return json({ error: "Unknown action." }, 400);
    } catch (e) {
      console.error("Soccer API request failed:", e?.name || "Error");
      return json({ error: "Server error. Please try again." }, 500);
    }
  };
}
