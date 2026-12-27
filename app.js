const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function normalizeWarningLabel(value){
  return String(value||"").trim().toLowerCase().replace(/\s+/g," ")
    .split(" ").map(word=>word.split(/([/-])/).map(part=>part==="/"||part==="-"?part:part?part[0].toUpperCase()+part.slice(1):"").join("")).join(" ");
}
function dedupeWarnings(values){
  const unique=new Map();
  (Array.isArray(values)?values:[]).forEach(value=>{
    const label=normalizeWarningLabel(value);
    const key=label.toLowerCase();
    if(label&&!unique.has(key))unique.set(key,label);
  });
  return [...unique.values()];
}

const fallback=(t,y)=>`data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750"><rect width="100%" height="100%" fill="#25282d"/><rect x="30" y="30" width="440" height="690" rx="12" fill="#17191c" stroke="#4a4f57"/><text x="250" y="350" fill="#e8e4da" font-family="Arial" font-size="38" font-weight="bold" text-anchor="middle">${t}</text><text x="250" y="400" fill="#9298a1" font-family="Arial" font-size="24" text-anchor="middle">${y}</text></svg>`)}`;

const movies=[];
let savedSeenStatus={};
let baseScores={};
let stateVotesPlaceholder={};
let movieReviews={};
let watchedMovies=[];
let watchedAttendance={};
let currentUser=window.WATCHLIST_CURRENT_USER||"Guest";
let currentProfile=window.WATCHLIST_AUTH_PROFILE||null;
let votesByUser={};
let userProfiles={};
try{localStorage.removeItem("watchlist-added-movies");localStorage.removeItem("watchlist-removed-movies");localStorage.removeItem("watchlist-seen-status");localStorage.removeItem("watchlist-votes");localStorage.removeItem("watchlist-votes-by-user");localStorage.removeItem("watchlist-reviews");localStorage.removeItem("watchlist-watched-movies");localStorage.removeItem("watchlist-watched-attendance");localStorage.removeItem("watchlist-suggestion-notes")}catch(error){}

function userKey(name){return String(name||"Guest").trim().toLowerCase()}
function identityIdForName(name){
  const target=String(name||"").trim();
  if(!target)return null;
  if(currentProfile?.id&&target.toLowerCase()===String(currentUser||"").trim().toLowerCase())return currentProfile.id;
  for(const profile of Object.values(userProfiles||{})){
    if(profile?.id&&String(profile.name||"").trim().toLowerCase()===target.toLowerCase())return profile.id;
  }
  for(const entry of Object.values(votesByUser||{})){
    if(entry?.id&&String(entry.name||"").trim().toLowerCase()===target.toLowerCase())return entry.id;
  }
  return null;
}
function stableIdentityKey(name){const raw=String(name||"").trim();if(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw))return raw;return identityIdForName(raw)||userKey(raw)}
function identityDisplayName(key,profiles={},votes={}){
  const k=String(key||"");
  const direct=profiles[k]||votes[k];
  if(direct?.name)return direct.name;
  for(const profile of Object.values(profiles||{})){if(profile?.id===k)return profile.name||k}
  for(const entry of Object.values(votes||{})){if(entry?.id===k)return entry.name||k}
  if(currentProfile?.id===k)return currentUser;
  return k;
}
function decodeIdentityMap(map={}){
  const out={};
  Object.entries(map||{}).forEach(([key,value])=>{
    const name=value?.name||identityDisplayName(key,map,{});
    const stable=value?.id||key;
    out[userKey(name)]={...value,id:value?.id||stable,name};
  });
  return out;
}
function serializeIdentityMap(map={}){
  const out={};
  Object.entries(map||{}).forEach(([key,value])=>{
    const name=value?.name||key;
    const stable=value?.id||stableIdentityKey(name);
    if(!stable)return;
    out[stable]={...value,id:value?.id||stable,name:value?.name||name};
  });
  return out;
}
function serializeMovieIdentities(movie){
  const copy={...movie};
  ["suggestedBy","addedBy"].forEach(field=>{
    const idField=field+"Id";
    let identityId=copy[idField]||null;
    if(!identityId&&copy[field])identityId=stableIdentityKey(copy[field]);
    if(identityId){
      copy[idField]=identityId;
      // Keep the legacy field populated with the stable account ID in storage.
      copy[field]=identityId;
    }
  });
  if(copy.voterResponses&&typeof copy.voterResponses==="object"){
    const responses={};
    Object.entries(copy.voterResponses).forEach(([name,answer])=>{
      const key=stableIdentityKey(name);
      if(key)responses[key]=answer;
    });
    copy.voterResponses=responses;
  }
  if(Array.isArray(copy.voters))copy.voters=copy.voters.map(v=>Array.isArray(v)?[stableIdentityKey(v[0]),v[1]]:v);
  if(Array.isArray(copy.watchedBy))copy.watchedBy=copy.watchedBy.map(name=>stableIdentityKey(name));
  // Ratings loading/error state is transient UI state and must never be persisted.
  delete copy.seen;
  delete copy.tmdbAssets;
  delete copy.tmdbCast;
  delete copy.tmdbTrailer;
  delete copy.tmdbStreaming;
  delete copy.tmdbStreamingLink;
  delete copy.tmdbStreamingRegion;
  delete copy.ratingsLoading;
  delete copy.ratingsError;
  return copy;
}
function deserializeMovieIdentities(movie,profiles={},votes={}){
  const copy={...movie};
  ["suggestedBy","addedBy"].forEach(field=>{
    const idField=field+"Id";
    let identityId=copy[idField]||null;
    if(!identityId&&copy[field]&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(copy[field]))){
      identityId=String(copy[field]);
    }
    if(!identityId&&copy[field])identityId=stableIdentityKey(copy[field]);
    if(identityId){
      copy[idField]=identityId;
      copy[field]=identityDisplayName(identityId,profiles,votes);
    }
  });
  if(copy.voterResponses&&typeof copy.voterResponses==="object"){
    const responses={};
    Object.entries(copy.voterResponses).forEach(([key,answer])=>{
      responses[identityDisplayName(key,profiles,votes)]=answer;
    });
    copy.voterResponses=responses;
  }
  if(Array.isArray(copy.voters))copy.voters=copy.voters.map(v=>Array.isArray(v)?[identityDisplayName(v[0],profiles,votes),v[1]]:v);
  if(Array.isArray(copy.watchedBy))copy.watchedBy=copy.watchedBy.map(key=>identityDisplayName(key,profiles,votes));
  return copy;
}
function serializeReviews(reviews={}){
  const out={};
  Object.entries(reviews||{}).forEach(([movieId,reviewers])=>{
    if(!reviewers||typeof reviewers!=="object"){out[movieId]=reviewers;return}
    out[movieId]={};
    Object.entries(reviewers).forEach(([name,review])=>{out[movieId][stableIdentityKey(name)]=review});
  });
  return out;
}
function deserializeReviews(reviews={},profiles={},votes={}){
  const out={};
  Object.entries(reviews||{}).forEach(([movieId,reviewers])=>{
    if(!reviewers||typeof reviewers!=="object"){out[movieId]=reviewers;return}
    out[movieId]={};
    Object.entries(reviewers).forEach(([key,review])=>{out[movieId][identityDisplayName(key,profiles,votes)]=review});
  });
  return out;
}
function serializeAttendance(attendance={}){
  const out={};
  Object.entries(attendance||{}).forEach(([movieId,names])=>{
    out[movieId]=Array.isArray(names)?names.map(stableIdentityKey):names;
  });
  return out;
}
function deserializeAttendance(attendance={},profiles={},votes={}){
  const out={};
  Object.entries(attendance||{}).forEach(([movieId,names])=>{
    if(!Array.isArray(names)){out[movieId]=names;return}
    // Resolve stored UUIDs back to canonical member names before they reach the UI,
    // then dedupe by stable identity so an old UUID + the member's name cannot
    // create an unremovable duplicate attendee.
    const resolved=names.map(key=>identityDisplayName(key,profiles,votes)).filter(Boolean);
    const unique=new Map();
    resolved.forEach(name=>{const stable=stableIdentityKey(name);if(stable&&!unique.has(stable))unique.set(stable,name)});
    out[movieId]=[...unique.values()];
  });
  return out;
}
function currentAvatar(){return currentProfile?.avatar||""}
function avatarFor(name){return userProfiles[userKey(name)]?.avatar||((name===currentUser)?currentAvatar():"")}
function avatarMarkup(name,extra=""){const url=avatarFor(name);return url?'<img class="avatar '+extra+'" data-initials="'+escapeHtml(String(name||"?").slice(0,2).toUpperCase())+'" src="'+escapeHtml(url)+'" alt="" referrerpolicy="no-referrer">':'<span class="avatar '+extra+'" aria-hidden="true">'+escapeHtml(String(name||"?").slice(0,2).toUpperCase())+'</span>'}
let loadedUserId=null;
window.watchlistAuthIdentityChanged=function(profile){
  if(!profile){try{localStorage.removeItem("watchlist-snapshot-v1")}catch(error){}}
  if(profile?.id&&profile.id===loadedUserId)return;
  loadedUserId=profile?.id||null;
  currentProfile=profile||null;
  currentUser=profile?.name||"Guest";
  window.WATCHLIST_CURRENT_USER=currentUser;
  if(currentUser!=="Guest"){loadPersistentFilterState();state.showFilters=hasAppliedFilters(state.nav);}
  window.WATCHLIST_AUTHENTICATED=!!profile;
  if(!serverUsers.includes(currentUser)&&currentUser!=="Guest")serverUsers.push(currentUser);
  if(currentUser!=="Guest"){userProfiles[userKey(currentUser)]={id:currentProfile?.id||null,name:currentUser,avatar:currentProfile?.avatar||""};try{localStorage.setItem("watchlist-user-profiles",JSON.stringify(userProfiles))}catch(error){}}
  if(currentUser!=="Guest"){activeServer=null;loadUserSettings().then(()=>loadServerContext()).catch(error=>console.warn("Could not load user settings:",error.message||error));}
  state.votes=currentUser==="Guest"?{}:(votesByUser[stableIdentityKey(currentUser)]?.votes||votesByUser[userKey(currentUser)]?.votes||{});
  if(typeof render==="function"){try{render()}catch(error){console.error("[Watchlist] Render after authentication failed:",error);requestAnimationFrame(()=>{try{render()}catch(retryError){console.error("[Watchlist] Retry render after authentication failed:",retryError)}})}}
};
let removedMovieIds=[];let removedMovieAt={};try{removedMovieIds=JSON.parse(localStorage.getItem("watchlist-removed-movies")||"[]")}catch(error){removedMovieIds=[]}for(let i=movies.length-1;i>=0;i--){if(removedMovieIds.includes(movies[i].id))movies.splice(i,1)}
let serverUsers=[];
const displaySettingKeys=["showSynopsis","showRatings","showNote","showTrailer","showCast","showStreamingLinks"];
const defaultUserSettings={showSynopsis:true,showRatings:true,showNote:true,showTrailer:true,showCast:true,showStreamingLinks:true,contentWarningsEnabled:true,warningCategories:[],view:"list",posterSize:2,activeServer:null,discordWatchThreshold:"watch"};
function normalizeDiscordWatchThreshold(value){return ["must","interested","watch","none"].includes(String(value||""))?String(value):"watch"}
function discordWatchThresholdLabel(value){return ({must:"Must Watch",interested:"Interested",watch:"I’d Watch",none:"Never"})[normalizeDiscordWatchThreshold(value)]||"I’d Watch"}
function discordInterestQualifies(interest,threshold){const rank={must:4,interested:3,watch:2,no:0};const answer=String(interest||"").toLowerCase();const minimum=normalizeDiscordWatchThreshold(threshold);return minimum!=="none"&&(rank[answer]||0)>=(rank[minimum]||0)}
function formatWatchSchedule(iso){if(!iso)return "";const date=new Date(iso);if(Number.isNaN(date.getTime()))return "";return date.toLocaleString([], {weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}
function scheduleTimestamp(iso){const date=new Date(iso);return Number.isNaN(date.getTime())?null:Math.floor(date.getTime()/1000)}
async function saveUserSettings(){
  if(currentUser==="Guest")return;
  const client=window.WATCHLIST_SUPABASE_CLIENT;if(!client)return;
  const data={showSynopsis:Boolean(state.showSynopsis),showRatings:Boolean(state.showRatings),showNote:Boolean(state.showNote),showTrailer:Boolean(state.showTrailer),showCast:Boolean(state.showCast),showStreamingLinks:Boolean(state.showStreamingLinks),contentWarningsEnabled:Boolean(contentWarningsEnabled),warningCategories:[...savedWarningCategories],posterSize:Math.max(1,Math.min(4,Math.round(Number(state.posterSize)||2))),activeServer:activeServer?{guild_id:activeServer.guild_id,guild_name:activeServer.guild_name,guild_icon_url:activeServer.guild_icon_url||null}:null,streamingRegion:normalizeStreamingRegion(state.streamingRegion),discordWatchThreshold:normalizeDiscordWatchThreshold(state.discordWatchThreshold)};
  const {error}=await client.from("watchlist_user_settings").upsert({user_id:currentProfile?.id,data,updated_at:new Date().toISOString()});
  if(error)console.warn("Could not save user settings:",error.message||error);
}
async function loadUserSettings(){
  if(currentUser==="Guest")return;
  const client=window.WATCHLIST_SUPABASE_CLIENT;if(!client)return;
  const {data,error}=await client.from("watchlist_user_settings").select("data").eq("user_id",currentProfile?.id).maybeSingle();
  if(error){console.warn("Could not load user settings:",error.message||error);return}
  const saved=(data?.data&&typeof data.data==="object")?data.data:defaultUserSettings;
  displaySettingKeys.forEach(key=>{state[key]=typeof saved[key]==="boolean"?saved[key]:defaultUserSettings[key]});
  contentWarningsEnabled=typeof saved.contentWarningsEnabled==="boolean"?saved.contentWarningsEnabled:true;
  savedWarningCategories=Array.isArray(saved.warningCategories)?saved.warningCategories:[];
  state.view=localViewPreference();
  if(saved.streamingRegion)applyStreamingRegion(saved.streamingRegion);
  state.posterSize=Math.max(1,Math.min(4,Math.round(Number(saved.posterSize)||2)));
  activeServer=saved.activeServer&&saved.activeServer.guild_id?{guild_id:saved.activeServer.guild_id,guild_name:saved.activeServer.guild_name||"",guild_icon_url:saved.activeServer.guild_icon_url||null}:null; state.discordWatchThreshold=normalizeDiscordWatchThreshold(saved.discordWatchThreshold);
  try{if(activeServer)localStorage.setItem("watchlist-active-server",JSON.stringify(activeServer));else localStorage.removeItem("watchlist-active-server")}catch(error){}
  try{localStorage.setItem("watchlist-warning-categories",JSON.stringify(savedWarningCategories));localStorage.setItem("watchlist-content-warnings-enabled",String(contentWarningsEnabled));localStorage.setItem("watchlist-display-settings",JSON.stringify(Object.fromEntries(displaySettingKeys.map(key=>[key,state[key]]))));}catch(error){}
} const warningGroups=[{name:"Violence & gore",categories:["Violence","Gore","Blood","Torture","Body horror","Dismemberment","Weapons","War"]},{name:"Animals",categories:["Animal death","Animal cruelty","Animal injury","Harm to animals"]},{name:"Sexual content",categories:["Sexual content","Nudity","Sexual assault","Rape","Sexual exploitation"]},{name:"Death & self-harm",categories:["Death","Child death","Suicide","Self-harm","Suicide/self-harm"]},{name:"Other disturbing content",categories:["Drug use","Drug overdose","Child abuse","Disturbing imagery","Medical trauma","Abduction/kidnapping","Psychological distress"]}]; const warningCategories=warningGroups.flatMap(group=>group.categories); let savedWarningCategories=[]; try{savedWarningCategories=JSON.parse(localStorage.getItem("watchlist-warning-categories")||"[]")}catch(error){savedWarningCategories=[]}let contentWarningsEnabled=true;try{const savedContentWarnings=localStorage.getItem("watchlist-content-warnings-enabled");if(savedContentWarnings!==null)contentWarningsEnabled=savedContentWarnings==="true"}catch(error){}let savedDisplaySettings={};try{const parsedDisplaySettings=JSON.parse(localStorage.getItem("watchlist-display-settings")||"{}");displaySettingKeys.forEach(key=>{if(typeof parsedDisplaySettings[key]==="boolean")savedDisplaySettings[key]=parsedDisplaySettings[key]})}catch(error){savedDisplaySettings={}}
function routeFromLocation(){
  const params=new URLSearchParams(window.location.search);
  const movieId=params.get("movie");
  if(movieId)return {nav:"detail",detail:movieId};
  const page=params.get("page");
  return {nav:["watchlist","history","people","settings"].includes(page)?page:"watchlist",detail:null,watchlistPage:1,historyPage:1};
}
function routeUrl(nav,detail=null){
  const url=new URL(window.location.href);
  url.search="";
  url.hash="";
  if(nav==="detail"&&detail)url.searchParams.set("movie",String(detail));
  else url.searchParams.set("page",nav);
  return url.pathname+url.search;
}
function applyRoute({replace=false}={}){
  const route=routeFromLocation();
  state.nav=route.nav;
  state.detail=route.detail;
  state.watchlistPage=1;
  state.historyPage=1;
  const target=routeUrl(state.nav,state.detail);
  if(replace||window.location.search!==target.slice(target.indexOf("?")))window.history.replaceState(null,document.title,target);
}
function navigateRoute(nav,detail=null,{replace=false}={}){
  const target=routeUrl(nav,detail);
  if(window.location.pathname+window.location.search!==target){
    if(replace)window.history.replaceState(null,document.title,target);
    else window.history.pushState(null,document.title,target);
  }
  state.nav=nav;
  state.detail=detail;
  render();
}
const state={nav:"watchlist",view:"list",search:"",filter:"all",posterSize:2,posterPageSize:(()=>{try{const n=Number(localStorage.getItem("watchlist-page-size"));return [25,50,100,200].includes(n)?n:50}catch(error){return 50}})(),watchlistPage:1,historyPage:1,showSynopsis:true,showRatings:false,showNote:true,showTrailer:false,showCast:true,showStreamingLinks:true,...savedDisplaySettings,discordWatchThreshold:"watch",detail:null,detailSections:{cast:true,streaming:true,trailer:true},showFilters:false,genreFilters:[],yearFrom:"",yearTo:"",interestUsers:[],interestLevel:"",seenMode:"seen",seenUsers:[],rewatchStatus:"",watchedWith:"",suggestedBy:[],suggestedByExclude:[],genreExclude:[],genreMode:"any",votes:stateVotesPlaceholder||{},removeMovieId:null,addMovieOpen:false,addMovieQuery:"",addMovieResults:[],addMovieVisibleCount:8,addMovieSelection:null,addMovieLoading:false,addMovieError:"",attendanceOpen:false,attendanceMovieId:null,attendanceSelected:[],assetEditorOpen:false,assetMovieId:null,assetLoading:false,assetError:"",assetSections:{},assetLanguageGroups:{},assetPreviewFlipped:false,noteEditorOpen:false,noteEditorMovieId:null,watchlistSort:"server",historySort:"alpha",watchlistSortDir:"desc",historySortDir:"asc"};
const MOBILE_GRID_COLS=[4,3,2,1];
const isMobileView=()=>window.matchMedia("(max-width:760px)").matches;
state.mobilePosterSize=(()=>{try{const n=Number(localStorage.getItem("watchlist-mobile-poster-size"));return n>=1&&n<=4?n:3}catch(error){return 3}})();
function localViewPreference(){try{return localStorage.getItem("watchlist-view")==="grid"?"grid":"list"}catch(error){return "list"}}
state.view=localViewPreference();
const STREAMING_REGION_CODES="AE AL AR AT AU BA BB BE BG BO BR BS CA CH CL CO CR CZ DE DK DO EC EE EG ES FI FR GB GR GT HK HN HR HU ID IE IL IN IT JM JP KR LT LV MX MY NL NO NZ PE PH PL PT PY RO RS RU SA SE SG SI SK SV TH TR TW UA US UY VE ZA".split(" ");
function normalizeStreamingRegion(value){const code=String(value||"").toUpperCase();return STREAMING_REGION_CODES.includes(code)?code:"US"}
state.streamingRegion="US";
try{state.streamingRegion=normalizeStreamingRegion(localStorage.getItem("watchlist-streaming-region"))}catch(error){}
window.WATCHLIST_STREAMING_REGION=state.streamingRegion;
const FILTER_STATE_KEY_PREFIX="watchlist-filter-state-v1:";
const FILTER_STATE_FIELDS=["search","filter","genreFilters","genreExclude","genreMode","yearFrom","yearTo","interestUsers","interestLevel","seenMode","seenUsers","rewatchStatus","suggestedBy","suggestedByExclude"];
const HISTORY_FILTER_FIELDS=["search","filter","genreFilters","genreExclude","genreMode","yearFrom","yearTo","seenMode","seenUsers","suggestedBy","suggestedByExclude"];
const WATCHLIST_FILTER_DEFAULTS={search:"",filter:"all",genreFilters:[],genreExclude:[],genreMode:"any",yearFrom:"",yearTo:"",interestUsers:[],interestLevel:"",seenMode:"seen",seenUsers:[],rewatchStatus:"",suggestedBy:[],suggestedByExclude:[]};
const HISTORY_FILTER_DEFAULTS={search:"",filter:"all",genreFilters:[],genreExclude:[],genreMode:"any",yearFrom:"",yearTo:"",seenMode:"seen",seenUsers:[],suggestedBy:[],suggestedByExclude:[]};

function filterStorageKey(){
  return currentProfile?.id?FILTER_STATE_KEY_PREFIX+String(currentProfile.id):null;
}
function filterFieldsForNav(nav){
  return nav==="history"?HISTORY_FILTER_FIELDS:FILTER_STATE_FIELDS;
}
function filterDefaultsForNav(nav){
  return nav==="history"?HISTORY_FILTER_DEFAULTS:WATCHLIST_FILTER_DEFAULTS;
}
function hasAppliedFilters(nav=state.nav){
  const fields=filterFieldsForNav(nav);
  const defaults=filterDefaultsForNav(nav);
  return fields.some(key=>{
    const value=state[key];
    const base=defaults[key];
    if(Array.isArray(value))return value.length>0;
    return String(value??"")!==String(base??"");
  });
}
function captureFilterState(nav=state.nav){
  const defaults=filterDefaultsForNav(nav),fields=filterFieldsForNav(nav),out={};
  fields.forEach(key=>{
    const value=state[key];
    out[key]=Array.isArray(value)?[...value]:typeof value==="string"?value:(value??defaults[key]);
  });
  return out;
}
function applyFilterState(nav,data){
  const defaults=filterDefaultsForNav(nav),fields=filterFieldsForNav(nav),source=data&&typeof data==="object"?data:{};
  fields.forEach(key=>{
    const value=source[key]!==undefined?source[key]:defaults[key];
    state[key]=Array.isArray(value)?[...value]:value;
  });
  // Suggester filters hold account IDs only. Filters saved earlier held display names,
  // so anything that isn't an ID is dropped rather than left matching nothing.
  const onlyIds=v=>Array.isArray(v)?v.filter(x=>UUID_RE.test(String(x))):[];
  state.suggestedBy=onlyIds(state.suggestedBy);
  state.suggestedByExclude=onlyIds(state.suggestedByExclude);
  state.seenUsers=onlyIds(state.seenUsers);
  state.interestUsers=onlyIds(state.interestUsers);
  if(!Array.isArray(state.genreExclude))state.genreExclude=[];
  state.genreMode=state.genreMode==="all"?"all":"any";
  if(nav==="watchlist"){
    HISTORY_FILTER_FIELDS.forEach(key=>{if(!FILTER_STATE_FIELDS.includes(key))state[key]=HISTORY_FILTER_DEFAULTS[key]});
  }else{
    state.interestUsers=[];state.interestLevel="";state.rewatchStatus="";
  }
}
function readStoredFilterState(){
  const key=filterStorageKey();
  if(!key)return {watchlist:{...WATCHLIST_FILTER_DEFAULTS},history:{...HISTORY_FILTER_DEFAULTS}};
  try{
    const parsed=JSON.parse(localStorage.getItem(key)||"{}");
    return {
      watchlist:{...WATCHLIST_FILTER_DEFAULTS,...(parsed.watchlist||{})},
      history:{...HISTORY_FILTER_DEFAULTS,...(parsed.history||{})}
    };
  }catch(error){
    return {watchlist:{...WATCHLIST_FILTER_DEFAULTS},history:{...HISTORY_FILTER_DEFAULTS}};
  }
}
function savePersistentFilterState(nav=state.nav){
  const key=filterStorageKey();
  if(!key)return;
  const stored=readStoredFilterState();
  stored[nav]=captureFilterState(nav);
  try{localStorage.setItem(key,JSON.stringify(stored));}catch(error){}
}
function loadPersistentFilterState(){
  if(currentUser==="Guest"||!currentProfile?.id)return;
  const stored=readStoredFilterState();
  applyFilterState(state.nav,stored[state.nav]);
}
function clearPersistentFilterState(){
  const key=filterStorageKey();
  if(key)try{localStorage.removeItem(key)}catch(error){}
  applyFilterState("watchlist",WATCHLIST_FILTER_DEFAULTS);
  applyFilterState("history",HISTORY_FILTER_DEFAULTS);
}
window.watchlistClearFilterPersistence=clearPersistentFilterState;

const voteWeights={must:3.5,interested:3,watch:1,no:0};
const POSITIVE_INTEREST_RESPONSES=new Set(["must","interested","watch"]);
function positiveInterestCount(m){return Object.values(m.voterResponses||{}).filter(answer=>POSITIVE_INTEREST_RESPONSES.has(String(answer||"").toLowerCase())).length}
function calculateMovieScore(m){
  const responses=Object.values(m.voterResponses||{});
  const responseScore=responses.reduce((sum,answer)=>sum+(voteWeights[String(answer||"").toLowerCase()]||0),0);
  // A small group-size bump rewards movies that attract broad positive interest.
  const responseCountBump=Math.max(0,positiveInterestCount(m)-3)*0.25;
  return (Number(baseScores[m.id])||0)+responseScore+responseCountBump;
}
movies.forEach(m=>{
  if(state.votes[m.id])m.score=calculateMovieScore(m);
  const ownerId=m.suggestedById||m.addedById;
  if(ownerId){
    const ownerName=identityDisplayName(ownerId,userProfiles,votesByUser);
    if(ownerName&&ownerName!==ownerId)m.suggestedBy=m.suggestedBy||ownerName;
    if(ownerName&&ownerName!==ownerId)m.addedBy=m.addedBy||ownerName;
  }
  if(!m.suggestedBy&&m.addedBy)m.suggestedBy=m.addedBy;
  if(!m.addedBy&&m.suggestedBy)m.addedBy=m.suggestedBy;
});
window.addEventListener("popstate",()=>{savePersistentFilterState(state.nav);applyRoute();loadPersistentFilterState();state.showFilters=hasAppliedFilters(state.nav);render();window.scrollTo({top:0,behavior:"smooth"});});
const app=document.querySelector("#app");
let savedCaseAssets={};
let assetEditorDirty=false;
try{savedCaseAssets=JSON.parse(localStorage.getItem("watchlist-case-assets")||"{}");}catch(error){savedCaseAssets={}}
// Temporary UI gate: once Discord auth exists, replace this with the authenticated Josh/Discord user ID check.
function canEditCaseAssets(){return !!window.WATCHLIST_AUTHENTICATED&&window.WATCHLIST_AUTH_PROFILE?.canEditArtwork===true}
function caseAssets(m){return savedCaseAssets[m.id]||{}}
function movieLogoPath(m,preferred){
  const a=caseAssets(m);
  return preferred||a.frontLogoPath||m.logoPath||m.tmdbAssets?.logos?.find(x=>x.isoLanguage==='en'||!x.isoLanguage)?.filePath||m.tmdbAssets?.logos?.[0]?.filePath||null;
}
function detailLogoPath(m){
  const a=caseAssets(m);
  return a.detailLogoPath||m.logoPath||m.tmdbAssets?.logos?.find(x=>x.isoLanguage==='en'||!x.isoLanguage)?.filePath||m.tmdbAssets?.logos?.[0]?.filePath||null;
}
const CASE_ASPECT=.565;
const SHADOW_DEFAULTS={
  front:{size:2,distance:1,angle:90,opacity:82,color:"#000000"},
  back:{size:1.5,distance:1,angle:90,opacity:72,color:"#000000"}
};
const GRADIENT_DEFAULTS={x1:50,y1:100,color1:"#000000",opacity1:100,x2:50,y2:50,color2:"#000000",opacity2:0};
const ASSET_FLAG_DEFAULTS={frontShadowOn:true,backShadowOn:true,backGradientOn:false,edgeFrontBlur:false};
const EDGE_FLAGS=["edgeFrontBlur","edgeBlur","edgeSolid"];
const EDGE_MODE_BY_FLAG={edgeFrontBlur:"front",edgeBlur:"back",edgeSolid:"color"};
const clampNum=(v,min,max,fb)=>{const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):fb};
const hexOk=v=>/^#[0-9a-f]{6}$/i.test(String(v||""));
const cssUrl=u=>"url('"+String(u||"").replace(/'/g,"%27").replace(/"/g,"%22")+"')";
function hexToRgba(hex,opacityPct){
  const h=hexOk(hex)?hex:"#000000";
  return "rgba("+parseInt(h.slice(1,3),16)+","+parseInt(h.slice(3,5),16)+","+parseInt(h.slice(5,7),16)+","+(clampNum(opacityPct,0,100,100)/100).toFixed(3)+")";
}
// Shadow units are % of case width, so shadows scale with the case (list, grid, detail, preview).
function shadowSettings(a,prefix){
  const d=SHADOW_DEFAULTS[prefix],k=n=>a[prefix+"Shadow"+n];
  return {on:k("On")!==false,size:clampNum(k("Size"),0,20,d.size),distance:clampNum(k("Distance"),0,15,d.distance),angle:clampNum(k("Angle"),0,360,d.angle),opacity:clampNum(k("Opacity"),0,100,d.opacity),color:hexOk(k("Color"))?k("Color"):d.color};
}
// angle: direction the shadow falls, 0° = right, 90° = down. quarterTurns=1 compensates the spine's rotate(90deg).
function shadowFilter(s,quarterTurns=0){
  if(!s.on||s.opacity<=0)return "none";
  const rad=s.angle*Math.PI/180;
  let dx=Math.cos(rad)*s.distance,dy=Math.sin(rad)*s.distance;
  if(quarterTurns===1){const t=dx;dx=dy;dy=-t}
  const u=n=>"calc(var(--box-width) * "+(n/100).toFixed(4)+")";
  return "drop-shadow("+u(dx)+" "+u(dy)+" "+u(s.size)+" "+hexToRgba(s.color,s.opacity)+")";
}
function frontLogoSettings(a){
  const scaled=a.frontLogoScale!==undefined;
  return {
    scale:clampNum(a.frontLogoScale,10,100,84),
    bottom:clampNum(a.frontLogoBottom,0,90,6),
    // legacy covers keep their old height cap until the new slider is touched
    maxH:scaled?.6:(clampNum(a.frontLogoSize,10,40,22)+6)/100,
    visible:a.frontLogoVisible!==false
  };
}
function imageSettings(a,prefix){ // "frontImage" | "backStill"
  const legacyX=a[prefix+"X"];
  return {
    x:clampNum(a[prefix+"PosX"]!==undefined?a[prefix+"PosX"]:(legacyX!==undefined?Number(legacyX):50),0,100,50),
    y:clampNum(a[prefix+"PosY"]!==undefined?a[prefix+"PosY"]:a[prefix+"Y"],0,100,50),
    zoom:clampNum(a[prefix+"Zoom"],1,3,prefix==="backStill"?1.04:1)
  };
}
function imageStyle(s){
  const px=100-s.x; // slider right = image moves right
  return "object-position:"+px+"% "+s.y+"%;"+(s.zoom>1?"transform-origin:"+px+"% "+s.y+"%;transform:scale("+s.zoom+");":"");
}
function gradientSettings(a){
  const d=GRADIENT_DEFAULTS;
  return {on:a.backGradientOn===true,
    x1:clampNum(a.backGradX1,0,100,d.x1),y1:clampNum(a.backGradY1,0,100,d.y1),color1:hexOk(a.backGradColor1)?a.backGradColor1:d.color1,opacity1:clampNum(a.backGradOpacity1,0,100,d.opacity1),
    x2:clampNum(a.backGradX2,0,100,d.x2),y2:clampNum(a.backGradY2,0,100,d.y2),color2:hexOk(a.backGradColor2)?a.backGradColor2:d.color2,opacity2:clampNum(a.backGradOpacity2,0,100,d.opacity2)};
}
// Two arbitrary points -> a CSS linear-gradient whose stops land exactly on those points.
function gradientCss(g){
  const W=CASE_ASPECT*1000,H=1000;
  const p1={x:g.x1/100*W,y:g.y1/100*H},p2={x:g.x2/100*W,y:g.y2/100*H};
  let dx=p2.x-p1.x,dy=p2.y-p1.y;
  if(Math.hypot(dx,dy)<1){dx=0;dy=-1}
  const t=Math.atan2(dx,-dy),sin=Math.sin(t),cos=Math.cos(t),len=Math.abs(W*sin)+Math.abs(H*cos);
  const pos=p=>(((p.x-W/2)*sin+(p.y-H/2)*-cos)/len+.5)*100;
  return "linear-gradient("+(t*180/Math.PI).toFixed(2)+"deg,"+hexToRgba(g.color1,g.opacity1)+" "+pos(p1).toFixed(2)+"%,"+hexToRgba(g.color2,g.opacity2)+" "+pos(p2).toFixed(2)+"%)";
}
function gradientNodesMarkup(g){
  const node=(w,x,y,c)=>'<button type="button" class="vhs-grad-node" data-grad-node="'+w+'" style="--gx:'+x+'%;--gy:'+y+'%;--gc:'+hexToRgba(c,100)+'" aria-label="Gradient '+(w==="1"?"start":"end")+' point" onpointerdown="startGradientDrag(event,\''+w+'\')"></button>';
  return '<div class="vhs-grad-editor"><svg class="vhs-grad-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><line x1="'+g.x1+'" y1="'+g.y1+'" x2="'+g.x2+'" y2="'+g.y2+'" vector-effect="non-scaling-stroke"/></svg>'+node("1",g.x1,g.y1,g.color1)+node("2",g.x2,g.y2,g.color2)+'</div>';
}
function edgeSettings(a){
  // Covers that have never had an edge option set default to the blurred front image.
  const explicit=EDGE_FLAGS.some(k=>a[k]!==undefined);
  return {
    mode:a.edgeSolid===true?"color":(a.edgeFrontBlur===true||!explicit)?"front":a.edgeBlur===true?"back":"black",
    color:hexOk(a.edgeColor)?a.edgeColor:"#000000",
    blur:clampNum(a.edgeBlurAmount,0,100,75),
    dim:clampNum(a.edgeDim,0,100,55)
  };
}
const gradientEditing=()=>state.assetSections.backStill===true&&state.assetSections.backGradient===true&&state.assetPreviewFlipped===true;
let activeServer=null;
try{activeServer=JSON.parse(localStorage.getItem("watchlist-active-server")||"null")}catch(error){activeServer=null}
let globalSeenByUser={};
const pendingSeenMovies=new Set();
let pendingSharedApply=null;
let pendingSharedApplyTimer=null;
// Seen state is server-authoritative. Legacy localStorage values are intentionally ignored.
try{localStorage.removeItem("watchlist-global-seen")}catch(error){}

async function loadServerMembers(){
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!client||!activeServer?.guild_id)return;
  const {data,error}=await client.from("watchlist_server_memberships").select("user_id,guild_id,display_name,avatar_url").eq("guild_id",activeServer.guild_id);
  if(error){console.warn("Could not load server members:",error.message||error);return}
  const uniqueMembers=new Map();(data||[]).forEach(row=>{const prior=uniqueMembers.get(row.user_id);if(!prior||row.display_name===currentUser)uniqueMembers.set(row.user_id,row)});const members=[...uniqueMembers.values()];serverUsers=[...new Set(members.map(row=>row.display_name).filter(Boolean))];if(currentUser!=="Guest"&&!serverUsers.includes(currentUser))serverUsers.unshift(currentUser);members.forEach(row=>{userProfiles[userKey(row.display_name)]={id:row.user_id,name:row.display_name,avatar:row.avatar_url||""}});
}

async function loadGlobalSeen(){
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!client||currentUser==="Guest")return;
  const {data,error}=await client.from("watchlist_global_seen").select("data").eq("id","seen").maybeSingle();
  if(error){console.warn("Could not load global seen state:",error.message||error);return}
  const rawSeen=data?.data&&typeof data.data==="object"?data.data:{};
  globalSeenByUser={};
  Object.entries(rawSeen).forEach(([key,value])=>{
    if(!value||typeof value!=="object")return;
    // Seen state is keyed only by the authenticated account UUID.
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(key)))return;
    globalSeenByUser[String(key)]=value;
  });
  try{localStorage.removeItem("watchlist-global-seen")}catch(error){}
  movies.forEach(m=>{
    m.seen=Object.keys(globalSeenByUser).filter(user=>globalSeenByUser[user]?.[m.id]).map(user=>identityDisplayName(user,userProfiles,votesByUser));
  });
}
async function persistGlobalSeen(){
  // The row is shared by all users; never overwrite it with a stale client-side snapshot.
  // Individual writes go through the row-locking RPC and are merged server-side.
  await loadGlobalSeen();
}
async function setSeenForAccount(userId,movieId,seen){
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!client||!userId||!movieId)throw new Error("Missing authenticated client, user, or movie.");
  const {data,error}=await client.rpc("watchlist_set_global_seen",{
    p_movie_id:String(movieId),p_seen:Boolean(seen)
  });
  if(error)throw error;
  return data;
}
async function migrateCurrentUserIdentity(){
  if(currentUser==="Guest"||!currentProfile?.id)return false;
  // 1. prefer the avatar already loaded from the membership table
  const newKey=userKey(currentUser), accountId=currentProfile.id, avatar=userProfiles[newKey]?.avatar||currentProfile.avatar||"";
  const profileEntries={...userProfiles};
  const aliases=new Set(Object.entries(profileEntries).filter(([key,p])=>key!==newKey&&(p?.id===accountId||(avatar&&p?.avatar===avatar))).map(([key])=>key));
  Object.entries(votesByUser).forEach(([key,entry])=>{if(key!==newKey&&(entry?.id===accountId||(avatar&&entry?.avatar===avatar)))aliases.add(key)});
  const aliasNames=new Set([...aliases].flatMap(key=>[key,profileEntries[key]?.name,votesByUser[key]?.name,key]).filter(Boolean).map(userKey));
  const mergedVotes={...(votesByUser[newKey]?.votes||{})};
  aliases.forEach(key=>Object.assign(mergedVotes,votesByUser[key]?.votes||{}));
  votesByUser[newKey]={...(votesByUser[newKey]||{}),id:accountId,name:currentUser,avatar,votes:mergedVotes};
  aliases.forEach(key=>delete votesByUser[key]);
  const mergedSeen={...(globalSeenByUser[newKey]||{})};
  aliases.forEach(key=>Object.assign(mergedSeen,globalSeenByUser[key]||{}));
  Object.keys(globalSeenByUser).forEach(key=>{if(key!==newKey&&aliasNames.has(userKey(key))){Object.assign(mergedSeen,globalSeenByUser[key]||{});delete globalSeenByUser[key]}});
  globalSeenByUser[newKey]=mergedSeen;
  const canonicalName=name=>aliasNames.has(userKey(name))?currentUser:name;
  movies.forEach(m=>{
    if(m.suggestedBy){
      m.suggestedBy=canonicalName(m.suggestedBy);
      if(userKey(m.suggestedBy)===userKey(currentUser))m.suggestedById=accountId;
    }else if(m.suggestedById===accountId){
      m.suggestedBy=currentUser;
    }
    if(m.addedBy){
      m.addedBy=canonicalName(m.addedBy);
      if(userKey(m.addedBy)===userKey(currentUser))m.addedById=accountId;
    }else if(m.addedById===accountId){
      m.addedBy=currentUser;
    }
    const responseMap=m.voterResponses||{}, combined={};
    Object.entries(responseMap).forEach(([name,answer])=>{const canonical=canonicalName(name);if(canonical===currentUser){if(!combined[canonical]||answer)combined[canonical]=answer}else combined[canonical]=answer});
    Object.assign(combined,mergedVotes[m.id]?{[currentUser]:mergedVotes[m.id]}:{});
    m.voterResponses=combined;
    const voterMap=new Map();(m.voters||[]).forEach(v=>{if(Array.isArray(v)){const name=canonicalName(v[0]);if(!voterMap.has(name)||name===currentUser)voterMap.set(name,[name,v[1]])}});
    Object.entries(combined).forEach(([name,answer])=>voterMap.set(name,[name,({must:"must",interested:"green",watch:"yellow",no:"red"})[answer]||answer]));
    m.voters=[...voterMap.values()];
    if(Array.isArray(m.seen))m.seen=[...new Set(m.seen.map(canonicalName))];
    if(Array.isArray(m.watchedBy))m.watchedBy=[...new Set(m.watchedBy.map(canonicalName))];
  });
  Object.keys(movieReviews).forEach(id=>{const obj=movieReviews[id];if(!obj||typeof obj!=="object")return;const value=obj[newKey]||[...aliases].map(k=>obj[k]).find(Boolean);aliases.forEach(k=>delete obj[k]);Object.keys(obj).forEach(k=>{if(aliasNames.has(userKey(k))){if(!obj[currentUser]&&obj[k])obj[currentUser]=obj[k];delete obj[k]}});if(value)obj[newKey]=value});
  Object.keys(watchedAttendance).forEach(id=>{if(Array.isArray(watchedAttendance[id]))watchedAttendance[id]=[...new Set(watchedAttendance[id].map(canonicalName))]});
  serverUsers=[...new Set(serverUsers.map(canonicalName))];
  Object.keys(userProfiles).forEach(key=>{if(aliases.has(key))delete userProfiles[key]});
  userProfiles[newKey]={...(userProfiles[newKey]||{}),id:accountId,name:currentUser,avatar};
  window.WATCHLIST_SUPABASE_CLIENT?.from("watchlist_server_memberships").update({display_name:currentUser,updated_at:new Date().toISOString()}).eq("user_id",accountId).then(({error})=>{if(error)console.warn("Could not update server membership:",error.message)});
  state.votes=mergedVotes;
  try{localStorage.setItem("watchlist-user-profiles",JSON.stringify(userProfiles));localStorage.setItem("watchlist-votes-by-user",JSON.stringify(votesByUser));localStorage.setItem("watchlist-global-seen",JSON.stringify(globalSeenByUser))}catch(error){}
  return aliases.size>0||aliasNames.size>0;
}
function saveSnapshot(data){
  try{
    const movieList=(data.movies||[]).map(({tmdbAssets,tmdbCast,tmdbTrailer,...rest})=>rest);
    localStorage.setItem("watchlist-snapshot-v1",JSON.stringify({user:currentProfile?.id,server:activeServer?.guild_id,data:{...data,movies:movieList},seen:globalSeenByUser}));
  }catch(error){}
}
function restoreSnapshot(){
  try{
    const c=JSON.parse(localStorage.getItem("watchlist-snapshot-v1")||"null");
    if(!c||c.user!==currentProfile?.id||c.server!==activeServer?.guild_id)return;
    globalSeenByUser=c.seen||{};
    sharedApply(c.data);
    sharedSyncLoaded=false;
  }catch(error){}
}
async function loadServerContext(){
  if(currentUser==="Guest")return;
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!client)return;
  try{
    if(!activeServer){
      const {data}=await client.from("watchlist_connected_servers").select("guild_id,guild_name,guild_icon_url").eq("user_id",currentProfile?.id).maybeSingle();
      if(data){
        activeServer={guild_id:data.guild_id,guild_name:data.guild_name,guild_icon_url:data.guild_icon_url};
        try{localStorage.setItem("watchlist-active-server",JSON.stringify(activeServer))}catch(error){}
      }
    }
    if(activeServer){
      restoreSnapshot();
      await Promise.all([loadServerMembers(),loadGlobalSeen()]);
      await loadSharedWatchlist();
      if(await migrateCurrentUserIdentity()&&sharedSyncLoaded){await persistSharedWatchlist();await persistGlobalSeen();}
    }
    render();
  }catch(error){console.warn("Could not load server context:",error.message||error);render()}
}

let sharedSyncChannel=null;
let sharedSyncApplying=false;
let sharedSyncLoaded=false;
let sharedSyncTimer=null;

function sharedSnapshot(){
  return {
    serverId:activeServer?.guild_id||null,
    serverName:activeServer?.guild_name||"",
    movies: movies.map(serializeMovieIdentities),
    votesByUser: serializeIdentityMap(votesByUser),
    movieReviews: serializeReviews(movieReviews),
    watchedMovies: [...watchedMovies],
    watchedAttendance: serializeAttendance(watchedAttendance),
    removedMovieIds: [...removedMovieIds],
    removedMovieAt: {...removedMovieAt},
    caseAssets: {...savedCaseAssets},
    userProfiles: serializeIdentityMap(userProfiles)
  };
}
function sharedApply(data){
  if(!data||typeof data!=="object")return;
  sharedSyncApplying=true;
  const incomingProfiles=data.userProfiles&&typeof data.userProfiles==="object"?data.userProfiles:{};
  const incomingVotes=data.votesByUser&&typeof data.votesByUser==="object"?data.votesByUser:{};
  const existingProfiles={...userProfiles};
  userProfiles=decodeIdentityMap(incomingProfiles);
  // Server membership data is loaded just before the shared snapshot. Preserve
  // any locally discovered identity details so a newer member's avatar is not
  // erased by an older shared snapshot.
  Object.entries(existingProfiles).forEach(([key,profile])=>{
    if(!profile)return;
    const current=userProfiles[key];
    if(!current)userProfiles[key]={...profile};
    else userProfiles[key]={
      ...current,
      id:current.id||profile.id||null,
      name:current.name||profile.name||key,
      avatar:profile.avatar||current.avatar||""
    };
  });
  votesByUser=decodeIdentityMap(incomingVotes);
  if(Array.isArray(data.movies)){
    const existingById=new Map(movies.map(movie=>[movie.id,movie]));
    movies.splice(0,movies.length,...data.movies.map(m=>{
      const decoded=deserializeMovieIdentities(m,incomingProfiles,incomingVotes);
      const previous=existingById.get(decoded.id);
      // TMDB artwork/details are client-side hydrated state, not part of the shared
      // JSON document. Never let a realtime shared-state update wipe them while a
      // detail/artwork view is open.
      ["tmdbAssets","tmdbCast","tmdbStreaming","tmdbStreamingRegion","tmdbTrailer","tmdbDetailsLoaded","imdbRating","rottenTomatoesRating","ratingsLoaded","ratingsLoading","ratingsError"].forEach(key=>{
        if(decoded[key]===undefined&&previous?.[key]!==undefined)decoded[key]=previous[key];
      });
      ["tmdbStreaming","tmdbStreamingLink","tmdbStreamingRegion"].forEach(key=>{
        if(previous&&previous[key]!==undefined)decoded[key]=previous[key];
      });
      const optimisticSeen=pendingSeenMovies.has(decoded.id)
        ? (previous?.seen||[])
        : Object.keys(globalSeenByUser).filter(user=>globalSeenByUser[user]?.[decoded.id]).map(user=>identityDisplayName(user,userProfiles,votesByUser));
      return {...decoded,seen:optimisticSeen,voters:Array.isArray(decoded.voters)?decoded.voters.map(v=>Array.isArray(v)?[...v]:v):[]};
    }));
  }
  movieReviews=deserializeReviews(data.movieReviews&&typeof data.movieReviews==="object"?data.movieReviews:{},incomingProfiles,incomingVotes);
  watchedMovies=Array.isArray(data.watchedMovies)?[...data.watchedMovies]:[];
  // Use the merged identity maps here. Server membership data can know about a
  // member before that member has appeared in the shared snapshot.
  watchedAttendance=deserializeAttendance(data.watchedAttendance&&typeof data.watchedAttendance==="object"?data.watchedAttendance:{},userProfiles,votesByUser);
  removedMovieIds=Array.isArray(data.removedMovieIds)?[...data.removedMovieIds]:[];
  removedMovieAt=data.removedMovieAt&&typeof data.removedMovieAt==="object"?{...data.removedMovieAt}:{};
  savedCaseAssets=data.caseAssets&&typeof data.caseAssets==="object"?data.caseAssets:{};
  // Resolve every stored response to one canonical account name before rendering.
  const canonicalByKey={};const canonicalById={};
  Object.entries(userProfiles).forEach(([key,profile])=>{if(profile?.id){canonicalByKey[key]=profile.name||key;canonicalById[profile.id]=profile.name||key}});
  Object.entries(votesByUser).forEach(([key,entry])=>{if(entry?.id){canonicalByKey[key]=canonicalById[entry.id]||entry.name||key;canonicalById[entry.id]=canonicalByKey[key]}});
  movies.forEach(m=>{
    const source=(m.voterResponses&&typeof m.voterResponses==="object")?m.voterResponses:{}, combined={};
    Object.entries(source).forEach(([name,answer])=>{const key=userKey(name),profile=userProfiles[key],id=profile?.id||votesByUser[key]?.id;const canonical=id?(canonicalById[id]||profile?.name||votesByUser[key]?.name||name):(canonicalByKey[key]||name);if(answer&&(!combined[canonical]||canonical===currentUser))combined[canonical]=answer});
    Object.entries(votesByUser).forEach(([key,entry])=>{const answer=entry?.votes?.[m.id];if(!answer)return;const id=entry?.id||userProfiles[key]?.id;const canonical=id?(canonicalById[id]||entry.name||userProfiles[key]?.name||key):(entry.name||userProfiles[key]?.name||key);combined[canonical]=answer});
    m.voterResponses=combined;m.voters=Object.entries(combined).map(([name,answer])=>[name,({must:"must",interested:"green",watch:"yellow",no:"red"})[answer]||answer]);
    m.score=calculateMovieScore(m);
  });
  savedSeenStatus=Object.fromEntries(movies.map(m=>[m.id,Object.keys(globalSeenByUser).filter(name=>globalSeenByUser[name]?.[m.id])]));
  watchedMovies.forEach(id=>{const m=movies.find(x=>x.id===id);if(m){m.watched=true;m.watchedBy=watchedAttendance[id]||m.watchedBy||[]}});
  // The in-memory identity map is name-keyed for UI compatibility, while
  // persisted records are UUID-keyed. Resolve the active user's votes by the
  // embedded stable ID/name instead of looking up only the current map key.
  const currentAccountId=currentProfile?.id||null;
  const currentVoteEntry=Object.values(votesByUser).find(entry=>{
    if(!entry||typeof entry!=="object")return false;
    if(currentAccountId&&entry.id===currentAccountId)return true;
    return String(entry.name||"").trim().toLowerCase()===String(currentUser||"").trim().toLowerCase();
  });
  state.votes=currentUser==="Guest"?{}:{...(currentVoteEntry?.votes||{})};
  // Keep the group score derived from all canonical responses, not the active user's local vote.
  sharedSyncApplying=false;
  sharedSyncLoaded=true;
  saveSnapshot(data);
  try{
    localStorage.setItem("watchlist-votes-by-user",JSON.stringify(votesByUser));
    localStorage.setItem("watchlist-user-profiles",JSON.stringify(userProfiles));
  }catch(error){}
  render();
}
async function loadSharedWatchlist(){
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!client||currentUser==="Guest")return;
  try{
    const sharedId=activeServer?.guild_id?"server:"+activeServer.guild_id:"watchlist";
    const {data,error}=await client.from("watchlist_shared_state").select("data").eq("id",sharedId).maybeSingle();
    if(error)throw error;
    if(data?.data){sharedApply(data.data);}
    else{
      let initial={serverId:activeServer?.guild_id||null,serverName:activeServer?.guild_name||"",movies:[],votesByUser:{},movieReviews:{},watchedMovies:[],watchedAttendance:{},removedMovieIds:[],caseAssets:{},userProfiles:{}};
      if(activeServer?.guild_id){
        const {data:existingServers}=await client.from("watchlist_shared_state").select("id").like("id","server:%").limit(1);
        if(!(existingServers||[]).length){
          const {data:legacy}=await client.from("watchlist_shared_state").select("data").eq("id","watchlist").maybeSingle();
          if(legacy?.data)initial=legacy.data;
        }
      }
      const {data:created,error:createError}=await client.rpc("watchlist_apply_shared_patch",{p_id:sharedId,p_patch:initial});
      if(createError)throw createError;
      if(created&&typeof created==="object")sharedApply(created);
      sharedSyncLoaded=true;
    }
    if(sharedSyncChannel)client.removeChannel(sharedSyncChannel);
    sharedSyncChannel=client.channel("watchlist-shared-state-"+(activeServer?.guild_id||"watchlist")).on("postgres_changes",{event:"*",schema:"public",table:"watchlist_shared_state"},payload=>{
      if(payload.new?.data&&!sharedSyncApplying&&payload.new.id===(activeServer?.guild_id?"server:"+activeServer.guild_id:"watchlist")){
      // The RPC response already reconciles the writer's own optimistic change.
      // Ignore the matching realtime echo so it cannot repaint the UI twice.
      if(payload.new.updated_by&&payload.new.updated_by===currentProfile?.id)return;
      if(state.noteEditorOpen){
        pendingSharedApply=payload.new.data;
        clearTimeout(pendingSharedApplyTimer);
        pendingSharedApplyTimer=setTimeout(()=>{if(pendingSharedApply&&!state.noteEditorOpen){const next=pendingSharedApply;pendingSharedApply=null;sharedApply(next)}},250);
      }else{
        sharedApply(payload.new.data);
      }
    }
    }).subscribe();
  }catch(error){console.warn("Shared watchlist sync unavailable:",error.message||error)}
}
let sharedSyncSavePromise=Promise.resolve();
async function persistSharedPatch(patch){
  if(sharedSyncApplying||currentUser==="Guest"||!activeServer?.guild_id)return;
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!client)return;
  const sharedId="server:"+activeServer.guild_id;
  sharedSyncSavePromise=sharedSyncSavePromise.then(async()=>{
    try{
      const {data:merged,error}=await client.rpc("watchlist_apply_shared_patch",{p_id:sharedId,p_patch:patch});
      if(error)throw error;
      if(merged&&typeof merged==="object")sharedApply(merged);
    }catch(error){
      console.warn("Could not save shared watchlist patch:",error.message||error);
    }
  }).catch(error=>console.warn("Could not queue shared watchlist patch:",error.message||error));
  return sharedSyncSavePromise;
}
async function persistSharedWatchlist(){
  if(sharedSyncApplying||currentUser==="Guest")return;
  return persistSharedPatch(sharedSnapshot());
}
function saveCaseAssets(movieId=state.assetMovieId,sync=true){
  try{localStorage.setItem("watchlist-case-assets",JSON.stringify(savedCaseAssets));}catch(error){}
  if(sync&&movieId)persistSharedPatch({caseAssets:{[movieId]:savedCaseAssets[movieId]||{}}});
}
function assetDraft(m){
  const a=caseAssets(m),fl=frontLogoSettings(a);
  return {
    frontLogoPath:movieLogoPath(m,a.frontLogoPath)||null,frontLogoScale:fl.scale,frontLogoBottom:fl.bottom,frontLogoVisible:fl.visible,
    frontShadow:shadowSettings(a,"front"),
    detailLogoPath:a.detailLogoPath||m.logoPath||(m.tmdbAssets?.logos?.[0]?.filePath)||null,
    backLogoPath:a.backLogoPath||movieLogoPath(m,a.frontLogoPath)||null,backShadow:shadowSettings(a,"back"),
    frontImagePath:a.frontImagePath!==undefined?a.frontImagePath:(m.textlessPosterPath||m.posterPath||null),frontImage:imageSettings(a,"frontImage"),
    backStillPath:a.backStillPath!==undefined?a.backStillPath:(m.backdropPath||null),backStill:imageSettings(a,"backStill"),
    gradient:gradientSettings(a),edge:edgeSettings(a)
  }
}
function assetValueLabel(field,v){
  const n=Number(v);
  if(/Zoom$/.test(field))return n.toFixed(2)+"×";
  if(/Angle$/.test(field))return Math.round(n)+"°";
  if(/Bottom$/.test(field))return n+"% from bottom";
  return n+"%";
}
function assetSlider(label,field,min,max,step,value){
  return '<label>'+label+' <input type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'" oninput="setAssetDraft(\''+field+'\',this.value)"><b data-asset-value="'+field+'">'+assetValueLabel(field,value)+'</b></label>';
}
function assetColor(label,field,value){
  return '<label>'+label+' <button type="button" class="color-swatch" data-color-field="'+field+'" style="--swatch:'+value+'" onclick="openColorPicker(this,event)" aria-label="'+label+' color"></button><b data-color-hex="'+field+'">'+value.toUpperCase()+'</b></label>';
}
function assetToggle(title,desc,field,on){
  return '<label class="asset-toggle"><span><strong>'+title+'</strong>'+(desc?'<small>'+desc+'</small>':'')+'</span><button type="button" class="toggle'+(on?' on':'')+'" onclick="toggleAssetFlag(\''+field+'\')" aria-label="Toggle '+title+'" aria-pressed="'+on+'"></button></label>';
}
function shadowControls(prefix,s){
  const f=n=>prefix+"Shadow"+n;
  return assetToggle("Drop shadow","",f("On"),s.on)+(s.on?'<div class="asset-controls">'+assetSlider("Size",f("Size"),0,20,.5,s.size)+assetSlider("Distance",f("Distance"),0,15,.5,s.distance)+assetSlider("Angle",f("Angle"),0,360,1,s.angle)+assetSlider("Opacity",f("Opacity"),0,100,1,s.opacity)+assetColor("Color",f("Color"),s.color)+'</div>':"");
}
// Re-render only the preview case. Cheap, and avoids per-field DOM patching.
function refreshPreviewCase(){
  const m=movies.find(x=>x.id===state.assetMovieId),stage=document.querySelector("[data-asset-preview] .vhs-stage");
  if(!m||!stage)return;
  stage.innerHTML=caseFaces(m,backContent(m),"",true,null,{gradientEditor:gradientEditing()});
  const inner=stage.querySelector(".vhs-inner");
  inner.style.setProperty("--box-width",stage.offsetWidth+"px");
  inner.style.setProperty("--box-height",stage.offsetHeight+"px");
}
window.setAssetDraft=(field,value)=>{
  const m=movies.find(x=>x.id===state.assetMovieId);if(!m||!canEditCaseAssets())return;
  const a=savedCaseAssets[m.id]||{};
  a[field]=typeof value==="boolean"?value:(typeof value==="string"&&value.charAt(0)==="#")?value:Number(value);
  savedCaseAssets[m.id]=a;assetEditorDirty=true;saveCaseAssets(false);
  const label=document.querySelector('[data-asset-value="'+field+'"]');
  if(label)label.textContent=assetValueLabel(field,a[field]);
  refreshPreviewCase();
};
window.toggleAssetFlag=field=>{
  const m=movies.find(x=>x.id===state.assetMovieId);if(!m||!canEditCaseAssets())return;
  const a=savedCaseAssets[m.id]||{};
  if(EDGE_MODE_BY_FLAG[field]){
    // radio-style: write all three explicitly so "all off" saves as black rather than falling back to the default
    const wasOn=edgeSettings(a).mode===EDGE_MODE_BY_FLAG[field];
    EDGE_FLAGS.forEach(f=>{a[f]=(f===field)&&!wasOn});
  }else{
    const cur=a[field]===undefined?ASSET_FLAG_DEFAULTS[field]:a[field];
    a[field]=!cur;
  }
  savedCaseAssets[m.id]=a;assetEditorDirty=true;saveCaseAssets(false);
  const view=preserveArtworkView();render();restoreArtworkView(view);
};
window.resetBackGradient=()=>{
  const m=movies.find(x=>x.id===state.assetMovieId);if(!m||!canEditCaseAssets())return;
  const a=savedCaseAssets[m.id]||{},d=GRADIENT_DEFAULTS;
  // write explicit defaults: the server-side JSON merge never deletes keys
  Object.assign(a,{backGradX1:d.x1,backGradY1:d.y1,backGradColor1:d.color1,backGradOpacity1:d.opacity1,backGradX2:d.x2,backGradY2:d.y2,backGradColor2:d.color2,backGradOpacity2:d.opacity2});
  savedCaseAssets[m.id]=a;assetEditorDirty=true;saveCaseAssets(false);
  const view=preserveArtworkView();render();restoreArtworkView(view);
};
function updateGradientLive(a){
  const live=document.querySelector("[data-asset-preview] .vhs-inner");if(!live)return;
  const g=gradientSettings(a);let layer=live.querySelector(".vhs-back-gradient");
  if(g.on){
    if(!layer){layer=document.createElement("div");layer.className="vhs-back-gradient";live.querySelector(".vhs-back-art").after(layer)}
    layer.style.background=gradientCss(g);
  }else if(layer)layer.remove();
  const line=live.querySelector(".vhs-grad-line line");
  if(line){line.setAttribute("x1",g.x1);line.setAttribute("y1",g.y1);line.setAttribute("x2",g.x2);line.setAttribute("y2",g.y2)}
  live.querySelectorAll(".vhs-grad-node").forEach(n=>{const w=n.dataset.gradNode;n.style.setProperty("--gx",g["x"+w]+"%");n.style.setProperty("--gy",g["y"+w]+"%");n.style.setProperty("--gc",hexToRgba(g["color"+w],100))});
}
window.startGradientDrag=(event,which)=>{
  const m=movies.find(x=>x.id===state.assetMovieId);
  if(!m||!canEditCaseAssets()||!gradientEditing())return;
  event.preventDefault();event.stopPropagation();
  const node=event.currentTarget,face=node.closest(".vhs-back");if(!face)return;
  node.setPointerCapture(event.pointerId);
  const move=e=>{
    const r=face.getBoundingClientRect();if(!r.width||!r.height)return;
    const x=Math.round(Math.max(0,Math.min(100,(e.clientX-r.left)/r.width*100))*10)/10;
    const y=Math.round(Math.max(0,Math.min(100,(e.clientY-r.top)/r.height*100))*10)/10;
    const a=savedCaseAssets[m.id]||{};a["backGradX"+which]=x;a["backGradY"+which]=y;
    savedCaseAssets[m.id]=a;assetEditorDirty=true;updateGradientLive(a);
  };
  const end=()=>{node.removeEventListener("pointermove",move);node.removeEventListener("pointerup",end);node.removeEventListener("pointercancel",end);saveCaseAssets(false)};
  node.addEventListener("pointermove",move);node.addEventListener("pointerup",end);node.addEventListener("pointercancel",end);
};

const cp={el:null,anchor:null,field:null,h:0,s:0,v:0};
const CP_PRESETS=["#000000","#ffffff","#1a1a1a","#ded6c4","#e65d54","#e29655","#e5da52","#7edb6d","#7991c5","#8a6bb8","#0f1b3d","#5a1a1a","#1f3d2b","#6b4a2b","#3a3e44","#c8cbd0"];
function hexToHsv(hex){
  const h=hexOk(hex)?hex:"#000000";
  const r=parseInt(h.slice(1,3),16)/255,g=parseInt(h.slice(3,5),16)/255,b=parseInt(h.slice(5,7),16)/255;
  const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
  let hue=0;
  if(d){hue=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;hue*=60;if(hue<0)hue+=360}
  return {h:hue,s:max?d/max:0,v:max};
}
function hsvToHex(h,s,v){
  const c=v*s,x=c*(1-Math.abs((h/60)%2-1)),m=v-c;
  let r,g,b;
  if(h<60)[r,g,b]=[c,x,0];else if(h<120)[r,g,b]=[x,c,0];else if(h<180)[r,g,b]=[0,c,x];else if(h<240)[r,g,b]=[0,x,c];else if(h<300)[r,g,b]=[x,0,c];else[r,g,b]=[c,0,x];
  const to=n=>Math.round((n+m)*255).toString(16).padStart(2,"0");
  return "#"+to(r)+to(g)+to(b);
}
function syncColorPicker(){
  if(!cp.el)return;
  const hex=hsvToHex(cp.h,cp.s,cp.v),el=cp.el;
  el.querySelector(".cp-sv").style.setProperty("--cp-hue","hsl("+cp.h+",100%,50%)");
  const handle=el.querySelector(".cp-sv-handle");handle.style.left=cp.s*100+"%";handle.style.top=(1-cp.v)*100+"%";
  el.querySelector(".cp-hue").value=cp.h;
  el.querySelector(".cp-preview").style.background=hex;
  const input=el.querySelector(".cp-hex");if(document.activeElement!==input)input.value=hex.toUpperCase();
  document.querySelectorAll('[data-color-field="'+cp.field+'"]').forEach(b=>b.style.setProperty("--swatch",hex));
  document.querySelectorAll('[data-color-hex="'+cp.field+'"]').forEach(b=>b.textContent=hex.toUpperCase());
}
function applyPickerColor(){setAssetDraft(cp.field,hsvToHex(cp.h,cp.s,cp.v));syncColorPicker()}
function setPickerHex(hex){Object.assign(cp,hexToHsv(hex));applyPickerColor()}
window.closeColorPicker=()=>{if(cp.el){cp.el.remove();cp.el=null;cp.anchor=null}};
window.openColorPicker=(btn,event)=>{
  event?.stopPropagation?.();
  if(cp.el&&cp.anchor===btn){closeColorPicker();return}
  closeColorPicker();
  Object.assign(cp,{anchor:btn,field:btn.dataset.colorField},hexToHsv(btn.style.getPropertyValue("--swatch").trim()));
  const el=document.createElement("div");
  el.className="cp-pop";el.setAttribute("role","dialog");el.setAttribute("aria-label","Color picker");
  el.innerHTML='<div class="cp-sv"><div class="cp-sv-handle"></div></div>'+
    '<input class="cp-hue" type="range" min="0" max="360" step="1" aria-label="Hue">'+
    '<div class="cp-row"><span class="cp-preview"></span><input class="cp-hex" maxlength="7" spellcheck="false" aria-label="Hex color">'+
    (window.EyeDropper?'<button type="button" class="cp-eye" title="Pick a color from the screen" aria-label="Pick a color from the screen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 7 3 3M5 19l1-4 9-9a2.1 2.1 0 0 1 3 3l-9 9-4 1ZM15 5l4 4"/></svg></button>':"")+'</div>'+
    '<div class="cp-swatches">'+CP_PRESETS.map(c=>'<button type="button" class="cp-preset" data-c="'+c+'" style="--c:'+c+'" aria-label="'+c+'"></button>').join("")+'</div>';
  document.body.appendChild(el);cp.el=el;
  const r=btn.getBoundingClientRect(),w=el.offsetWidth,h=el.offsetHeight;
  el.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+"px";
  el.style.top=(r.bottom+8+h>innerHeight-8?Math.max(8,r.top-h-8):r.bottom+8)+"px";
  const sv=el.querySelector(".cp-sv");
  const dragSv=e=>{const b=sv.getBoundingClientRect();cp.s=Math.max(0,Math.min(1,(e.clientX-b.left)/b.width));cp.v=1-Math.max(0,Math.min(1,(e.clientY-b.top)/b.height));applyPickerColor()};
  sv.addEventListener("pointerdown",e=>{sv.setPointerCapture(e.pointerId);dragSv(e);sv.onpointermove=dragSv});
  sv.addEventListener("pointerup",()=>{sv.onpointermove=null});
  el.querySelector(".cp-hue").addEventListener("input",e=>{cp.h=Number(e.target.value);applyPickerColor()});
  const hexInput=el.querySelector(".cp-hex");
  hexInput.addEventListener("input",()=>{const v=hexInput.value.trim();if(/^#?[0-9a-f]{6}$/i.test(v))setPickerHex(v.startsWith("#")?v:"#"+v)});
  hexInput.addEventListener("blur",()=>syncColorPicker());
  el.querySelectorAll(".cp-preset").forEach(b=>b.addEventListener("click",()=>setPickerHex(b.dataset.c)));
  el.querySelector(".cp-eye")?.addEventListener("click",()=>new EyeDropper().open().then(res=>setPickerHex(res.sRGBHex)).catch(()=>{}));
  syncColorPicker();
};
if(!window.__colorPickerBound){
  window.__colorPickerBound=true;
  document.addEventListener("pointerdown",e=>{if(cp.el&&!cp.el.contains(e.target)&&!e.target.closest(".color-swatch"))closeColorPicker()},true);
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&cp.el){e.stopPropagation();closeColorPicker()}},true);
  window.addEventListener("scroll",e=>{if(cp.el&&!cp.el.contains(e.target))closeColorPicker()},true);
}

function currentVote(id){return state.votes[id]||null}
function voterEntries(m){const byName=new Map();Object.entries(m.voterResponses||{}).forEach(([name,answer])=>{const color=({must:"must",interested:"green",watch:"yellow",no:"red"})[answer]||answer;byName.set(name,[name,color,responseLabel(answer)])});(m.voters||[]).forEach(([name,color])=>{if(!byName.has(name))byName.set(name,[name,color,({green:"Interested",yellow:"I'd Watch",red:"Not Interested",must:"Must Watch"})[color]||"No response"])});const mine=currentVote(m.id);if(mine)byName.set(currentUser,[currentUser,({must:"must",interested:"green",watch:"yellow",no:"red"})[mine],responseLabel(mine)]);return [...byName.values()]}

function escapeHtml(value){return String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]))}
function responseLabel(k){return ({must:"Must Watch",interested:"Interested",watch:"I'd Watch",no:"Not Interested"})[k]||"No response"}
function responseDescription(k){return ({must:"Don't watch without me, please!",interested:"I want to be included for this one.",watch:"If I'm around I'll join, but don't wait up for me.",no:"No need to include me."})[k]||""}
function rankOf(m){const ranked=movies.filter(x=>!x.watched&&!isUpcomingMovie(x)).slice().sort((a,b)=>compareServerInterest(b,a));const n=ranked.findIndex(x=>x.id===m.id);return n>=0?n+1:"—"}
function rankSticker(rank,extraClass=""){if(!Number.isFinite(Number(rank))||Number(rank)<1||Number(rank)>5)return "";const n=Number(rank);return `<span class="rank-sticker rank-sticker-${n} ${extraClass}" aria-label="Rank #${n}" style="--sticker-index:${n-1}"><span class="rank-sticker-number">#${n}</span>${n===1?'<span class="rank-sticker-shine" aria-hidden="true"></span>':""}</span>`}
function header(){return `<header class="topbar"><div class="header-prism" aria-hidden="true"><img src="thewatchlist-prism.svg" alt=""></div><button class="brand" onclick="setNav('watchlist');return false" aria-label="Go to Watchlist"><img class="brand-logo" src="thewatchlist-logo.svg" alt="The Watchlist"></button><nav class="nav">${["watchlist","history","people","settings"].map(x=>`<button class="${state.nav===x?"active":""}" onclick="setNav('${x}');return false"><span>${x[0].toUpperCase()+x.slice(1)}</span></button>`).join("")}</nav><div class="header-right">${activityButton()}${window.watchlistAuthControlMarkup?window.watchlistAuthControlMarkup():""}</div></header>`}function genreList(){return [...new Set(movies.flatMap(m=>(m.genre||"").split(/\s*[·,/&]\s*/).map(x=>x.trim()).filter(Boolean)))].sort()}
function filterActive(key){const v=state[key];return Array.isArray(v)?v.length>0:Boolean(v)}
function filterChip(label,key){return filterActive(key)?`<button class="filter-clear" title="Clear ${label}" aria-label="Clear ${label}" onclick="clearOneFilter('${key}')">×</button>`:""}
function userOptions(users,selected,placeholder){return `<option value="">${placeholder}</option>${users.map(p=>`<option value="${p}" ${selected===p?"selected":""}>${p===currentUser?p+" (you)":p}</option>`).join("")}`}
function movieGenreList(m){return String(m.genre||"").split(/\s*[·,/&]\s*/).map(x=>x.trim()).filter(Boolean)}
function movieSuggesterId(m){
  const id=m.suggestedById||m.addedById||"";
  return UUID_RE.test(String(id))?String(id):"";
}
function suggesterLabel(id){
  const name=identityDisplayName(id,userProfiles,votesByUser);
  const label=name&&name!==id?name:"Unknown member";
  return id===currentProfile?.id?label+" (you)":label;
}
const PLUS_ICON='<svg class="ifb-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
const MINUS_ICON='<svg class="ifb-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10"/></svg>';
function includeExcludeList(items,inc,exc,handler,scrollKey,labelFn=x=>x){
  return '<div class="filter-options ifb-options" data-scroll-key="'+scrollKey+'">'+items.map(v=>{
    const i=inc.includes(v),e=exc.includes(v),val=escapeHtml(v),label=escapeHtml(labelFn(v));
    return '<div class="ifb-row" data-value="'+val+'"><span class="ifb-name">'+label+'</span><span class="ifb-buttons">'+
      '<button type="button" class="ifb-btn ifb-include'+(i?' on':'')+'" title="Include" aria-label="Include '+label+'" aria-pressed="'+i+'" onclick="'+handler+'(this.closest(\'.ifb-row\').dataset.value,\'include\')">'+PLUS_ICON+'</button>'+
      '<button type="button" class="ifb-btn ifb-exclude'+(e?' on':'')+'" title="Exclude" aria-label="Exclude '+label+'" aria-pressed="'+e+'" onclick="'+handler+'(this.closest(\'.ifb-row\').dataset.value,\'exclude\')">'+MINUS_ICON+'</button></span></div>';
  }).join("")+'</div>';
}
function bothFilterChip(label,key,excludeKey){
  return (state[key]?.length||state[excludeKey]?.length)?'<button class="filter-clear" title="Clear '+label+'" aria-label="Clear '+label+'" onclick="clearOneFilter(\''+key+'\')">×</button>':"";
}
function toggleIncludeExclude(includeKey,excludeKey,value,mode){
  const inc=new Set(state[includeKey]||[]),exc=new Set(state[excludeKey]||[]);
  const target=mode==="include"?inc:exc,other=mode==="include"?exc:inc;
  if(target.has(value))target.delete(value);else{target.add(value);other.delete(value)}
  state[includeKey]=[...inc];state[excludeKey]=[...exc];
  resetMoviePages();savePersistentFilterState();render();
}
window.setGenreState=(g,mode)=>toggleIncludeExclude("genreFilters","genreExclude",g,mode);
window.setSuggestedByState=(id,mode)=>toggleIncludeExclude("suggestedBy","suggestedByExclude",id,mode);
window.setGenreMode=mode=>{state.genreMode=mode==="all"?"all":"any";resetMoviePages();savePersistentFilterState();render()};
function filterMemberIds(){
  const ids=new Set();
  Object.values(userProfiles||{}).forEach(p=>{if(p?.id&&UUID_RE.test(String(p.id)))ids.add(String(p.id))});
  if(currentProfile?.id&&UUID_RE.test(String(currentProfile.id)))ids.add(String(currentProfile.id));
  return [...ids].sort((a,b)=>a===currentProfile?.id?-1:b===currentProfile?.id?1:suggesterLabel(a).localeCompare(suggesterLabel(b),undefined,{sensitivity:"base"}));
}
function multiById(ids,arr,handler){
  return ids.map(id=>'<label class="filter-choice filter-user-choice"><input type="checkbox" value="'+escapeHtml(id)+'" '+(arr.includes(id)?"checked":"")+' onchange="'+handler+'(this.value,this.checked)"><span>'+escapeHtml(suggesterLabel(id))+'</span></label>').join("");
}
function personVoteById(m,id){
  let raw=null;
  if(id===currentProfile?.id)raw=currentVote(m.id);
  if(!raw){
    const entry=Object.values(votesByUser||{}).find(e=>e&&e.id===id);
    raw=entry?.votes?.[m.id]||null;
  }
  if(!raw)return null;
  return ({must:"must",interested:"interested",watch:"watch",no:"no"})[String(raw).toLowerCase()]||null;
}
function advancedFilterPanel(historyMode=false){
 if(!state.showFilters)return "";
 const genres=genreList(),years=movies.map(m=>Number(m.year)).filter(y=>Number.isFinite(y)&&y>0),minYear=years.length?Math.min(...years):1888,maxYear=years.length?Math.max(...years):new Date().getFullYear();
 const suggesters=[...new Set(movies.map(movieSuggesterId).filter(Boolean))].sort((a,b)=>suggesterLabel(a).localeCompare(suggesterLabel(b),undefined,{sensitivity:"base"})); 
 const memberIds=filterMemberIds();
 const selected=state.genreFilters||[];
 const yearFromValue=Number(state.yearFrom)||minYear,yearToValue=Number(state.yearTo)||maxYear,yearFromPct=(yearFromValue-minYear)/(maxYear-minYear||1)*100,yearToPct=(yearToValue-minYear)/(maxYear-minYear||1)*100,yearTrack=`linear-gradient(to right,#555b65 0%,#555b65 ${yearFromPct}%,#aeb4be ${yearFromPct}%,#aeb4be ${yearToPct}%,#555b65 ${yearToPct}%,#555b65 100%)`;
 const interestOptions=[["any","Any interest"],["must","Must watch"],["interested","Interested"],["watch","I'd watch"],["no","Not interested"],["none","No answer"]];
 const multi=(items,arr,handler)=>items.map(p=>`<label class="filter-choice ${handler==="toggleInterestUser"||handler==="toggleSeenUser"?"filter-user-choice":""}"><input type="checkbox" value="${p}" ${arr.includes(p)?"checked":""} onchange="${handler}(this.value,this.checked)"><span>${p===currentUser?p+" (you)":p}</span></label>`).join("");
 return `<div class="filter-panel">
 <button class="filter-all filter-option-button" onclick="closeFilterDropdowns();clearAllFilters()">All movies</button>
 <div class="filter-control"><details class="filter-dropdown" data-filter-id="genre"><summary>Genre(s) ${(selected.length+(state.genreExclude||[]).length)?`<span class="filter-count">${selected.length+(state.genreExclude||[]).length}</span>`:""}</summary><div class="filter-menu"><div class="ifb-mode" role="group" aria-label="Genre match mode"><button type="button" class="ifb-mode-btn ${state.genreMode!=="all"?"on":""}" onclick="setGenreMode('any')">Any</button><button type="button" class="ifb-mode-btn ${state.genreMode==="all"?"on":""}" onclick="setGenreMode('all')">All</button></div><small class="ifb-hint">${state.genreMode==="all"?"Must have every included genre":"Must have at least one included genre"}</small>${includeExcludeList(genres,selected,state.genreExclude||[],"setGenreState","genre")}</div></details>${bothFilterChip("Genre(s)","genreFilters","genreExclude")}</div> <div class="filter-control"><details class="filter-dropdown" data-filter-id="year"><summary>Release year (range)</summary><div class="filter-menu year-range-menu"><div class="year-range-values"><span>From: <b id="year-from-label">${state.yearFrom||minYear}</b></span><span>To: <b id="year-to-label">${state.yearTo||maxYear}</b></span></div><div class="dual-range" style="--range-fill:${yearTrack}"><input aria-label="From year" type="range" min="${minYear}" max="${maxYear}" step="1" value="${state.yearFrom||minYear}" oninput="previewYearRange('from',this)" onchange="setYear('from',this.value)"><input aria-label="To year" type="range" min="${minYear}" max="${maxYear}" step="1" value="${state.yearTo||maxYear}" oninput="previewYearRange('to',this)" onchange="setYear('to',this.value)"></div><small>Available years: ${minYear}–${maxYear}</small></div></details>${filterActive("yearFrom")||filterActive("yearTo")?'<button class="filter-clear" title="Clear release year range" aria-label="Clear release year range" onclick="clearOneFilter(\'yearFrom\')">×</button>':""}</div>
 <div class="filter-control"><details class="filter-dropdown" data-filter-id="suggested"><summary>Suggested by ${((state.suggestedBy||[]).length+(state.suggestedByExclude||[]).length)?`<span class="filter-count">${(state.suggestedBy||[]).length+(state.suggestedByExclude||[]).length}</span>`:""}</summary><div class="filter-menu">${includeExcludeList(suggesters,state.suggestedBy||[],state.suggestedByExclude||[],"setSuggestedByState","suggested",suggesterLabel)}</div></details>${bothFilterChip("Suggested by","suggestedBy","suggestedByExclude")}</div> ${historyMode?"":`<div class="filter-control"><details class="filter-dropdown" data-filter-id="interest"><summary>Interest level</summary><div class="filter-menu"><div class="filter-two-col"><label>User(s)<details class="filter-dropdown filter-nested" data-filter-id="interest-users"><summary>${state.interestUsers.length?state.interestUsers.length+" selected":"Choose users"}</summary><div class="filter-options">${multiById(memberIds,state.interestUsers,"toggleInterestUser")}</div></details></label><label>Interest<select onchange="setInterestLevel(this.value)"><option value="">Choose level</option>${interestOptions.map(([v,l])=>`<option value="${v}" ${state.interestLevel===v?"selected":""}>${l}</option>`).join("")}</select></label></div></div></details>${filterActive("interestUsers")||filterActive("interestLevel")?'<button class="filter-clear" title="Clear interest filters" aria-label="Clear interest filters" onclick="clearOneFilter(\'interestUsers\')">×</button>':""}</div>
 `}<div class="filter-control"><details class="filter-dropdown" data-filter-id="seen"><summary>Seen by</summary><div class="filter-menu"><div class="filter-two-col seen-filter-fields"><label>Seen status<select onchange="setSeenMode(this.value)"><option value="seen" ${state.seenMode==="seen"?"selected":""}>Seen by</option><option value="not" ${state.seenMode==="not"?"selected":""}>Not seen by</option></select></label><label>User(s)<details class="filter-dropdown filter-nested" data-filter-id="seen-users"><summary>${state.seenUsers.length?state.seenUsers.length+" selected":"Choose users"}</summary><div class="filter-options">${multiById(memberIds,state.seenUsers,"toggleSeenUser")}</div></details></label></div></div></details>${filterActive("seenUsers")||state.seenMode==="not"?'<button class="filter-clear" title="Clear seen filters" aria-label="Clear seen filters" onclick="clearOneFilter(\'seenUsers\')">×</button>':""}</div>
 ${historyMode?"":`<div class="filter-control"><details class="filter-dropdown" data-filter-id="rewatch"><summary>Set for rewatch</summary><div class="filter-menu"><select class="filter-select rewatch-select" aria-label="Set for rewatch" onchange="setRewatchStatus(this.value)"><option value="" ${!state.rewatchStatus?"selected":""}>Choose status</option><option value="yes" ${state.rewatchStatus==="yes"?"selected":""}>Yes</option><option value="no" ${state.rewatchStatus==="no"?"selected":""}>No</option></select></div></details>${filterChip("Set to rewatch","rewatchStatus")}</div>`}
 </div>`
}

function sortLabel(key){return ({server:"Server Interest",user:"User Interest",alpha:"Alphabetical",release:"Release Date",rt:"RT avg. score",imdb:"IMDb avg. score",runtime:"Runtime",added:"Date Added"})[key]||"Server Interest"}
function sortState(historyMode=false){return {key:historyMode?state.historySort:state.watchlistSort,dir:historyMode?state.historySortDir:state.watchlistSortDir}}
function setSort(key,historyMode=false){const allowed=historyMode?["alpha","release","rt","imdb","runtime","added"]:["server","user","alpha","release","rt","imdb","runtime","added"];if(!allowed.includes(key))key=historyMode?"alpha":"server";if(historyMode)state.historySort=key;else state.watchlistSort=key;resetMoviePages();render()}
function toggleSortDirection(historyMode=false){if(historyMode)state.historySortDir=state.historySortDir==="asc"?"desc":"asc";else state.watchlistSortDir=state.watchlistSortDir==="asc"?"desc":"asc";resetMoviePages();render()}
function sortNumericValue(value){if(value===null||value===undefined||value==="")return null;const n=Number(String(value).replace(/[^0-9.\-]/g,""));return Number.isFinite(n)?n:null}
function runtimeMinutes(value){if(value===null||value===undefined||value==="")return null;const text=String(value).toLowerCase().trim();const h=text.match(/(\d+(?:\.\d+)?)\s*h/),m=text.match(/(\d+(?:\.\d+)?)\s*m/);if(h||m)return (h?Number(h[1])*60:0)+(m?Number(m[1]):0);return sortNumericValue(text)}
function releaseTimestamp(m){if(!m?.releaseDate)return null;const t=new Date(m.releaseDate).getTime();return Number.isFinite(t)?t:null}
function userInterestValue(m){return ({must:4,interested:3,watch:2,no:1})[String(currentVote(m.id)||"").toLowerCase()]??null}
let addedFallbackTime=0;
function addedTimestamp(m){const t=m?.addedAt?new Date(m.addedAt).getTime():NaN;return Number.isFinite(t)?t:null}
function sortValue(m,key){switch(key){case "alpha":return String(m.title||"").toLocaleLowerCase();case "server":return Number.isFinite(Number(m.score))?Number(m.score):null;case "user":return userInterestValue(m);case "release":return releaseTimestamp(m);case "rt":return sortNumericValue(m.rottenTomatoesRating??m.rottenTomatoesScore??m.rtScore??m.rottenTomatoes);case "imdb":return sortNumericValue(m.imdbRating??m.imdbScore);case "runtime":return runtimeMinutes(m.runtime);case "added":{const t=addedTimestamp(m);return t===null?addedFallbackTime:t}default:return Number.isFinite(Number(m.score))?Number(m.score):null}}
function compareServerInterest(a,b){const av=Number(a.score),bv=Number(b.score),am=!Number.isFinite(av),bm=!Number.isFinite(bv);if(am!==bm)return am?1:-1;if(am&&bm)return String(a.title||"").localeCompare(String(b.title||""),undefined,{numeric:true,sensitivity:"base"});if(av!==bv)return av-bv;return String(a.title||"").localeCompare(String(b.title||""),undefined,{numeric:true,sensitivity:"base"})}
function sortMovies(items,historyMode=false){const {key,dir}=sortState(historyMode),factor=dir==="asc"?1:-1;if(key==="added"){const times=movies.map(addedTimestamp).filter(t=>t!==null);addedFallbackTime=times.length?Math.min(...times)-86400000:0}return items.slice().sort((a,b)=>{if(key==="server")return compareServerInterest(a,b)*factor;const av=sortValue(a,key),bv=sortValue(b,key),am=av===null,bm=bv===null;if(am!==bm)return am?1:-1;if(am&&bm)return String(a.title||"").localeCompare(String(b.title||""),undefined,{numeric:true,sensitivity:"base"});if(key==="alpha")return String(a.title||"").localeCompare(String(b.title||""),undefined,{numeric:true,sensitivity:"base"})*factor;if(av!==bv)return (av-bv)*factor;return String(a.title||"").localeCompare(String(b.title||""),undefined,{numeric:true,sensitivity:"base"})})}
function toolbar(historyMode=false){
 const sort=sortState(historyMode);
 const options=historyMode?[["alpha","Alphabetical"],["release","Release Date"],["rt","RT avg. score"],["imdb","IMDb avg. score"],["runtime","Runtime"],["added","Date Added"]]:[["server","Server Interest"],["user","User Interest"],["alpha","Alphabetical"],["release","Release Date"],["rt","RT avg. score"],["imdb","IMDb avg. score"],["runtime","Runtime"],["added","Date Added"]];
 return '<div class="toolbar"><input id="search" class="search" placeholder="Search movies..." value="'+state.search+'"><button class="icon '+(state.view==="list"?"active":"")+'" onclick="setView(\'list\')"><svg class="toolbar-icon-svg list-icon-svg" viewBox="0 0 18 18" aria-hidden="true"><circle cx="3" cy="4" r="1.15"></circle><circle cx="3" cy="9" r="1.15"></circle><circle cx="3" cy="14" r="1.15"></circle><path d="M7 4h9M7 9h9M7 14h9"></path></svg><span>List</span></button><button class="icon '+(state.view==="grid"?"active":"")+'" onclick="setView(\'grid\')"><svg class="toolbar-icon-svg" viewBox="0 0 18 18" aria-hidden="true"><rect x="1" y="1" width="4" height="4" rx=".7"></rect><rect x="7" y="1" width="4" height="4" rx=".7"></rect><rect x="13" y="1" width="4" height="4" rx=".7"></rect><rect x="1" y="7" width="4" height="4" rx=".7"></rect><rect x="7" y="7" width="4" height="4" rx=".7"></rect><rect x="13" y="7" width="4" height="4" rx=".7"></rect><rect x="1" y="13" width="4" height="4" rx=".7"></rect><rect x="7" y="13" width="4" height="4" rx=".7"></rect><rect x="13" y="13" width="4" height="4" rx=".7"></rect></svg><span>Grid</span></button><button class="ghost filter-button '+(state.showFilters?"active":"")+'" aria-pressed="'+state.showFilters+'" onclick="toggleFilters()"><svg class="filter-icon-svg" viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 4.5h15L12 10.5v4.1l-3.9 1.9v-6Z"></path></svg><span>Filters</span></button><div class="sort-control"><details class="sort-dropdown"><summary>Sort: '+sortLabel(sort.key)+'</summary><div class="sort-menu">'+options.map(([key,label])=>'<button class="'+(sort.key===key?"selected":"")+'" onclick="setSort(\''+key+'\','+historyMode+')">'+label+'</button>').join("")+'</div></details><button class="sort-direction" onclick="toggleSortDirection('+historyMode+')" aria-label="Sort '+(sort.dir==="asc"?"descending":"ascending")+'" title="Sort '+(sort.dir==="asc"?"descending":"ascending")+'">'+(sort.dir==="asc"?"↑":"↓")+'</button></div>'+(state.view==="grid"?'<input class="range" id="sizeRange" type="range" min="1" max="4" step="1" value="'+(isMobileView()?state.mobilePosterSize:state.posterSize)+'" aria-label="Poster size">':"")+'</div>'+advancedFilterPanel(historyMode);
}
function stack(v){return `<div class="stack">${v.map(([n,c,label,suggester])=>{const tip=suggester?`Suggested by ${n}${label?" · "+label:""}`:`${n}${label?" · "+label:""}`,url=avatarFor(n);return `<div class="ring ${c}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${url?`<img src="${escapeHtml(url)}" data-initials="${escapeHtml(n.slice(0,2).toUpperCase())}" alt="" referrerpolicy="no-referrer">`:escapeHtml(n.slice(0,2).toUpperCase())}</div>${suggester&&v.length>1?'<span class="stack-divider" aria-hidden="true"></span>':""}`}).join("")}</div>`}
// List view only: suggester first (even with no response), then everyone else.
function listStackEntries(m){
  const entries=voterEntries(m);
  const id=movieSuggesterId(m);
  let name=id?identityDisplayName(id,userProfiles,votesByUser):"";
  if(!name||name===id)name=m.suggestedBy||m.addedBy||"";
  if(!name||UUID_RE.test(String(name)))return entries;
  const idx=entries.findIndex(e=>userKey(e[0])===userKey(name));
  const found=idx>=0?entries.splice(idx,1)[0]:[name,"none",""];
  return [[found[0],found[1],found[2],true],...entries];
}
function seenButton(m,compact=false){const seen=m.seen.includes(currentUser);return `<button class="seen-button ${seen?"on":"off"} ${compact?"seen-button-compact":""}" data-movie-id="${m.id}" onclick="event.stopPropagation();toggleSeen(this.dataset.movieId)" aria-label="${seen?"Mark as not seen":"Mark as seen"}"><span class="seen-icon" aria-hidden="true"></span><span>${seen?"Seen":"Not seen"}</span></button>`}
function responseButtons(m,compact=false){const mine=currentVote(m.id);return `<div class="quick-votes ${compact?"compact":""}" onclick="event.stopPropagation()">${[["must","Must Watch"],["interested","Interested"],["watch","I'd Watch"],["no","Not Interested"]].map(([k,l])=>`<button class="quick-vote quick-${k} ${mine===k?"selected":""}" onclick="vote('${m.id}','${k}')" title="${responseDescription(k)}" aria-label="${l}">${compact?({must:"Must Watch",interested:"Interested",watch:"I'd Watch",no:"Not Interested"}[k]):l}</button>`).join("")}</div>`}

function listView(items,historyMode=false,showRank=true){const globalRanks=new Map(movies.filter(x=>!x.watched&&!isUpcomingMovie(x)).slice().sort((a,b)=>compareServerInterest(b,a)).map((m,i)=>[m.id,i+1]));return `<div class="list">${items.map((m,i)=>{const mine=currentVote(m.id),rank=globalRanks.get(m.id)||"—";return `<article class="row ${mine==="no"?"not-interested-row":""} ${historyMode?"history-row":""}" data-movie-id="${m.id}">${historyMode?"":`<div class="rank">${showRank?(rank<=5?rankSticker(rank,"list-rank-sticker"):`#${rank}`):""}</div>`}<div class="list-vhs" aria-hidden="true"><div class="vhs-stage">${caseFaces(m,"","list-vhs-inner")}</div></div><div data-open-movie="${m.id}" onclick="openMovie('${m.id}')" style="cursor:pointer"><div class="title">${m.title}</div><div class="meta">${m.year} · ${m.genre} · ${m.director}</div>${historyMode?"":responseButtons(m,true)}</div><div>${historyMode?stack((m.watchedBy||[]).map(n=>[n,"watched","Watched"])):stack(listStackEntries(m))}</div>${seenButton(m)}</article>`}).join("")}</div>`}

function caseFaces(m, backHtml, extraClass="",showRank=true,imageSize=null,opts={}){
  const assets=caseAssets(m);
  const isList=extraClass==="list-vhs-inner";
  const frontSize=isList?"w154":(imageSize||(state.view==="grid"&&state.posterSize>=3?"w500":"w342"));
  const poster=m.posterPath&&window.TMDB?TMDB.image(m.posterPath,frontSize):fallback(m.title,m.year);
  const defaultPoster=m.textlessPosterPath&&window.TMDB?TMDB.image(m.textlessPosterPath,frontSize):poster;
  const frontPath=assets.frontImagePath||m.textlessPosterPath||m.posterPath||null;
  const frontImage=frontPath&&window.TMDB?TMDB.image(frontPath,frontSize):defaultPoster;
  const backPath=assets.backStillPath||m.backdropPath||m.posterPath||null;
  const backdrop=backPath&&window.TMDB?TMDB.image(backPath,isList?"w300":"w780"):poster;
  const frontLogoPath=movieLogoPath(m,assets.frontLogoPath);
  const sidePath=assets.backLogoPath||frontLogoPath;
  const tmdbLogo=p=>p&&window.TMDB?TMDB.image(p,isList?"w92":"w300"):"";
  const frontLogoUrl=tmdbLogo(frontLogoPath),sideLogoUrl=tmdbLogo(sidePath);
  const fl=frontLogoSettings(assets),fs=imageSettings(assets,"frontImage"),bs=imageSettings(assets,"backStill");
  const backShadow=shadowSettings(assets,"back"),grad=gradientSettings(assets),edge=edgeSettings(assets);
  const fallbackTitle=`<div class="vhs-logo-fallback">${m.title}</div>`;
  const frontLogoMarkup=frontLogoUrl?`<img class="vhs-logo" src="${frontLogoUrl}" alt="" aria-hidden="true" style="filter:${shadowFilter(shadowSettings(assets,"front"))}">`:fallbackTitle;
  const backLogoMarkup=sideLogoUrl?`<img class="vhs-logo" src="${sideLogoUrl}" alt="" aria-hidden="true" style="filter:${shadowFilter(backShadow)}">`:fallbackTitle;
  const spineMarkup=sideLogoUrl?`<img class="vhs-spine-logo" src="${sideLogoUrl}" alt="" aria-hidden="true" style="filter:${shadowFilter(backShadow,1)}">`:`<span class="spine-label">${m.title}</span>`;
  const edgeBlurred=edge.mode==="front"||edge.mode==="back";
  const bp=edge.blur/100,blurRadius=bp<=.75?bp*.12:.09+Math.pow((bp-.75)/.25,2)*.7; // same as before up to 75%, then ramps to near-flat
  const edgeVars=edge.mode==="color"
    ?"--edge-color:"+edge.color+";--edge-image:none"
    :edgeBlurred
    ?"--edge-color:#000000;--edge-image:"+cssUrl(edge.mode==="front"?frontImage:backdrop)+";--edge-blur:calc(var(--box-width) * "+blurRadius.toFixed(4)+");--edge-dim:"+(edge.dim/100).toFixed(2)
    :"--edge-color:#000000;--edge-image:none";
  if(isList)return `<div class="vhs-inner ${extraClass}" style="${edgeVars}">
    <div class="vhs-front"><img src="${frontImage}" alt="${m.title}" style="${imageStyle(fs)}"><div class="vhs-front-logo${fl.visible?"":" asset-logo-hidden"}" style="--front-logo-scale:${fl.scale}%;--front-logo-bottom:${fl.bottom}%;--front-logo-maxh:${fl.maxH}">${frontLogoMarkup}</div></div>
    <div class="vhs-side vhs-right">${spineMarkup}</div>
  </div>`;
  return `<div class="vhs-inner ${extraClass}" style="${edgeVars}">
    <div class="vhs-front">${m.watched||!showRank?"":rankSticker(rankOf(m))}<img src="${frontImage}" alt="${m.title}" style="${imageStyle(fs)}"><div class="vhs-front-logo${fl.visible?"":" asset-logo-hidden"}" style="--front-logo-scale:${fl.scale}%;--front-logo-bottom:${fl.bottom}%;--front-logo-maxh:${fl.maxH}" aria-hidden="true">${frontLogoMarkup}</div><div class="vhs-gloss" aria-hidden="true"></div></div>
    <div class="vhs-back"><img class="vhs-back-art" src="${backdrop}" alt="" aria-hidden="true" style="${imageStyle(bs)}">${grad.on?`<div class="vhs-back-gradient" style="background:${gradientCss(grad)}"></div>`:""}<div class="vhs-back-scroll">${sideLogoUrl?`<div class="vhs-back-logo">${backLogoMarkup}</div>`:""}${backHtml}</div><div class="vhs-gloss" aria-hidden="true"></div>${opts.gradientEditor?gradientNodesMarkup(grad):""}</div>
    <div class="vhs-side vhs-right">${spineMarkup}</div>
    <div class="vhs-side vhs-left">${spineMarkup}</div><div class="vhs-side vhs-top"></div><div class="vhs-side vhs-bottom"></div>
  </div>`;
}
function externalRatings(m){
  const rt=m.rottenTomatoesRating??m.rottenTomatoesScore??m.rtScore??m.rottenTomatoes;
  const imdb=m.imdbRating??m.imdbScore;
  const parts=[];
  if(rt!==undefined&&rt!==null&&rt!==""&&rt!=="N/A")parts.push(`<strong>Rotten Tomatoes</strong> ${String(rt).endsWith("%")?"":""}${rt}${String(rt).endsWith("%")?"":"%"}`);
  if(imdb!==undefined&&imdb!==null&&imdb!==""&&imdb!=="N/A")parts.push(`<strong>IMDb</strong> ${imdb}/10`);
  return parts.length?`<div class="external-ratings">${parts.map(x=>`<span class="pill">${x}</span>`).join("")}</div>`:"";
}
function backContent(m){
  const genres=Array.isArray(m.genre)?m.genre.filter(Boolean):String(m.genre||"").split(/\\s*[·,]\s*/).filter(Boolean);
  const directors=Array.isArray(m.director)?m.director.filter(Boolean):String(m.director||"").split(/\\s*,\s*/).filter(Boolean);
  const yearRated=[m.year,m.rating?`Rated ${escapeHtml(m.rating)}`:""].filter(Boolean).join(" · ");
  const directorRuntime=[directors.join(", "),m.runtime].filter(Boolean).join(" · ");
  const rt=m.rottenTomatoesRating??m.rottenTomatoesScore??m.rtScore??m.rottenTomatoes;
  const imdb=m.imdbRating??m.imdbScore;
  const scores=state.showRatings?`
    ${rt&&rt!=="N/A"?`<div class="back-score"><strong>RT</strong> ${escapeHtml(String(rt).endsWith("%")?rt:rt+"%")}</div>`:""}
    ${imdb&&imdb!=="N/A"?`<div class="back-score"><strong>IMDb</strong> ${escapeHtml(imdb)}/10</div>`:""}
  `:"";
  const warnings=contentWarningsEnabled?dedupeWarnings(m.warnings).filter(w=>savedWarningCategories.includes(String(w).toLowerCase())).map(w=>`<span class="detail-warning-badge">⚠ ${escapeHtml(w)}</span>`).join(""):"";
  return `
    ${yearRated?`<div class="meta back-year-rated">${yearRated}</div>`:""}
    ${genres.length?`<div class="meta back-genres">${genres.map(escapeHtml).join(" · ")}</div>`:""}
    ${directorRuntime?`<div class="meta back-director-runtime">${escapeHtml(directorRuntime)}</div>`:""}
    ${state.showSynopsis&&m.synopsis?`<p class="back-synopsis">${escapeHtml(m.synopsis)}</p>`:""}
    ${scores}
    ${warnings?`<div class="back-warnings">${warnings}</div>`:""}
  `;
}
function caseArticle(m,extra="",showRank=true){const notInterested=currentVote(m.id)==="no";return `<article class="vhs ${extra} ${notInterested?"not-interested-card":""}" data-vhs="${m.id}" data-movie-id="${m.id}"><div class="vhs-stage" onclick="toggleCase(event,this.parentElement)">${caseFaces(m,backContent(m),showRank)}</div><div class="grid-title-line"><div class="grid-title" data-open-movie="${m.id}" onclick="event.stopPropagation();openMovie(this.dataset.openMovie)">${m.title}</div>${seenButton(m,true)}</div><div class="grid-meta" data-open-movie="${m.id}" onclick="event.stopPropagation();openMovie(this.dataset.openMovie)">${m.year} · ${m.genre}</div>${responseButtons(m,true)}</article>`}
function gridView(items,historyMode=false,showRank=true){return `<div class="grid" style="--grid-cols:${[12,8,6,5][state.posterSize-1]||8};--grid-cols-m:${MOBILE_GRID_COLS[state.mobilePosterSize-1]||2}">${items.map(m=>caseArticle(m,historyMode?"history-movie":"",showRank)).join("")}</div>`}
function applyAdvancedFilters(items,historyMode=false){
 let a=items.slice();
 const gInc=state.genreFilters||[],gExc=state.genreExclude||[];
 if(gInc.length||gExc.length)a=a.filter(m=>{
   const g=movieGenreList(m);
   if(gExc.some(x=>g.includes(x)))return false;
   if(!gInc.length)return true;
   return state.genreMode==="all"?gInc.every(x=>g.includes(x)):gInc.some(x=>g.includes(x));
 });
 if(state.yearFrom)a=a.filter(m=>Number(m.year)>=Number(state.yearFrom));
 if(state.yearTo)a=a.filter(m=>Number(m.year)<=Number(state.yearTo));
 if(!historyMode&&state.interestUsers?.length&&state.interestLevel)a=a.filter(m=>state.interestUsers.every(p=>{
   const answer=personVoteById(m,p);
   if(state.interestLevel==="any")return ["must","interested","watch"].includes(answer);
   if(state.interestLevel==="none")return answer===null;
   return answer===state.interestLevel;
 }));
 if(state.seenUsers?.length)a=a.filter(m=>{const seen=state.seenUsers.map(id=>Boolean(globalSeenByUser[id]?.[m.id]));return state.seenMode==="not"?seen.every(v=>!v):seen.every(Boolean)});
 if(!historyMode&&state.rewatchStatus)a=a.filter(m=>Boolean(m.setToRewatch)=== (state.rewatchStatus==="yes"));
 const sInc=state.suggestedBy||[],sExc=state.suggestedByExclude||[];
 if(sInc.length||sExc.length)a=a.filter(m=>{const s=movieSuggesterId(m);if(s&&sExc.includes(s))return false;return !sInc.length||sInc.includes(s)});
 return a;
}

function isUpcomingMovie(m){
  const now=new Date();
  const releaseDate=m.releaseDate?new Date(m.releaseDate):null;
  if(!releaseDate||Number.isNaN(releaseDate.getTime()))return !Number(m.year)||!Number.isFinite(Number(m.year))||Number(m.year)>now.getFullYear();
  if(releaseDate>now)return true;
  const digitalDate=(m.tmdbDigitalReleaseDate||m.digitalReleaseDate)?new Date(m.tmdbDigitalReleaseDate||m.digitalReleaseDate):null;
  const physicalDate=(m.tmdbPhysicalReleaseDate||m.physicalReleaseDate)?new Date(m.tmdbPhysicalReleaseDate||m.physicalReleaseDate):null;
  const hasReleasedPostTheatricalDate=[digitalDate,physicalDate].some(date=>date&&!Number.isNaN(date.getTime())&&date<=now);
  const hasFuturePostTheatricalDate=[digitalDate,physicalDate].some(date=>date&&!Number.isNaN(date.getTime())&&date>now);
  const hasStreamingAvailability=Array.isArray(m.tmdbStreaming)&&m.tmdbStreaming.some(provider=>["flatrate","free","ads","rent","buy"].includes(provider.type));
  if(hasReleasedPostTheatricalDate||hasStreamingAvailability)return false;
  if(hasFuturePostTheatricalDate)return true;
  // A movie can remain in theaters for a while after its theatrical
  // release, even when TMDB has not reported a digital/physical release yet.
  // Keep that recent theatrical window in Upcoming, but don't let an old movie
  // stay there indefinitely just because post-theatrical data is missing.
  const theatricalWindowDays=120;
  const daysSinceTheatrical=(now-releaseDate)/(1000*60*60*24);
  return daysSinceTheatrical>=0&&daysSinceTheatrical<=theatricalWindowDays;
}
function upcomingSection(items){if(!items.length)return '';return '<section class="upcoming-section"><h2 class="upcoming-heading">Upcoming releases</h2>'+(state.view==='list'?listView(items,false,false):gridView(items,false,false))+'</section>'}
function paginationControls(total,nav){const size=state.posterPageSize,pages=Math.max(1,Math.ceil(total/size)),key=nav==="history"?"historyPage":"watchlistPage";state[key]=Math.min(state[key],pages);const page=state[key],start=total?(page-1)*size+1:0,end=Math.min(page*size,total);const icon=(kind)=>kind==="first"?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5l-8 7 8 7M11 5l-8 7 8 7" /></svg>':kind==="previous"?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>':kind==="next"?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l8 7-8 7M13 5l8 7-8 7" /></svg>';const btn=(kind,label,target,disabled)=>'<button class="ghost pagination-icon-button" type="button" title="'+label+'" aria-label="'+label+'" data-page-nav="'+nav+'" data-page="'+target+'" '+(disabled?'disabled':'')+' onclick="changeMoviePage(this.dataset.pageNav, Number(this.dataset.page))">'+icon(kind)+'</button>';return '<div class="pagination-controls"><label>Per page <select aria-label="Items per page" onchange="setMoviePageSize(this.value)">'+[25,50,100,200].map(n=>'<option value="'+n+'"'+(size===n?' selected':'')+'>'+n+'</option>').join('')+'</select></label><span class="pagination-count">'+start+'–'+end+' of '+total+'</span><div class="pagination-buttons">'+btn("first","First page",1,page<=1)+btn("previous","Previous page",page-1,page<=1)+'<span class="pagination-page-label">Page '+page+' of '+pages+'</span>'+btn("next","Next page",page+1,page>=pages)+btn("last","Last page",pages,page>=pages)+'</div></div>'}
window.setMoviePageSize=value=>{const n=Number(value);if(![25,50,100,200].includes(n))return;state.posterPageSize=n;state.watchlistPage=1;state.historyPage=1;try{localStorage.setItem("watchlist-page-size",String(n))}catch(error){}render()};
window.changeMoviePage=(nav,page)=>{if(nav!=="watchlist"&&nav!=="history")return;const key=nav==="history"?"historyPage":"watchlistPage";const next=Math.max(1,Number(page)||1);if(next===state[key])return;state[key]=next;if(state.nav===nav)render();window.scrollTo({top:0,behavior:"auto"})};
window.resetMoviePages=()=>{state.watchlistPage=1;state.historyPage=1};

function watchlist(){
 const base=movies.filter(m=>!m.watched&&((m.title+' '+m.genre).toLowerCase().includes(state.search.toLowerCase())));
 const a=applyAdvancedFilters(base);const released=sortMovies(a.filter(m=>!isUpcomingMovie(m)),false);const upcoming=sortMovies(a.filter(isUpcomingMovie),false);
 const count=a.length;const hasFilters=(state.genreFilters||[]).length>0||Boolean(state.yearFrom||state.yearTo)||(state.suggestedBy||[]).length>0||(state.suggestedByExclude||[]).length>0||(state.genreExclude||[]).length>0||(state.interestUsers||[]).length>0||Boolean(state.interestLevel)||(state.seenUsers||[]).length>0||state.seenMode==='not'||Boolean(state.rewatchStatus);
 const countText=hasFilters&&count!==base.length?count+' movies narrowed down from '+base.length+' with filters.':count+' movies waiting for a movie night.';
 const pageSize=state.posterPageSize,totalPages=Math.max(1,Math.ceil(count/pageSize));state.watchlistPage=Math.min(state.watchlistPage,totalPages);
 const ordered=[...released,...upcoming],pageItems=ordered.slice((state.watchlistPage-1)*pageSize,state.watchlistPage*pageSize);
 const pageReleased=pageItems.filter(m=>!isUpcomingMovie(m)),pageUpcoming=pageItems.filter(isUpcomingMovie);
 const mainContent=(pageReleased.length?(state.view==='list'?listView(pageReleased,false,true):gridView(pageReleased,false,true)):'')+upcomingSection(pageUpcoming);
 return '<div class="hero"><div><div class="eyebrow">'+escapeHtml((activeServer?.guild_name||"YOUR SERVER").toUpperCase())+'\'S MOVIE LIBRARY</div><h1>Watchlist</h1><p class="sub">'+countText+'</p></div><button class="primary" onclick="openAddMovie()">＋ Add movie</button></div>'+toolbar()+paginationControls(count,"watchlist")+(count?mainContent:'<div class="empty">Nothing matches those filters.</div>')+paginationControls(count,"watchlist");
}
function history(){let a=movies.filter(m=>m.watched&&((m.title+" "+m.genre).toLowerCase().includes(state.search.toLowerCase())));a=sortMovies(applyAdvancedFilters(a,true),true);const totalPages=Math.max(1,Math.ceil(a.length/state.posterPageSize));state.historyPage=Math.min(state.historyPage,totalPages);const pageItems=a.slice((state.historyPage-1)*state.posterPageSize,state.historyPage*state.posterPageSize);return `<div class="hero"><div><div class="eyebrow">THE GROUP ARCHIVE</div><h1>History</h1><p class="sub">Movies watched by ${escapeHtml(activeServer?.guild_name||"this server")}.</p></div></div>${toolbar(true)}${paginationControls(a.length,"history")}${a.length?(state.view==="list"?listView(pageItems,true):gridView(pageItems,true)):`<div class="empty">Nothing matches your filters.</div>`}${paginationControls(a.length,"history")}`}
function personVote(m,p){
  // Resolve each person's exact response first; legacy color-only voter entries
  // are normalized below so every person uses the same interest/seen rules.
  const local=p===currentUser?currentVote(m.id):null;
  const recorded=(m.voterResponses||m.responses||{})[p]||(votesByUser[stableIdentityKey(p)]?.votes?.[m.id]||votesByUser[userKey(p)]?.votes?.[m.id])||null;
  const legacy=(m.voters||[]).find(([name])=>name===p)?.[1]||null;
  const raw=local||recorded||legacy;
  if(!raw)return null;
  return ({green:"interested",yellow:"watch",red:"no",must:"must",interested:"interested",watch:"watch",no:"no"})[String(raw).toLowerCase()]||null;
}
function personVoteColor(v){return ({must:"must",interested:"green",watch:"yellow",no:"red"})[v]||""}
function people(){const peopleList=[...new Set(serverUsers.filter(p=>p&&p!=="Guest"))].sort((a,b)=>a===currentUser?-1:b===currentUser?1:a.localeCompare(b));return `<div class="hero"><div><div class="eyebrow">THE SERVER</div><h1>People</h1><p class="sub">Reviews, watch history, and what everyone wants to see.</p></div></div><div class="settings">${peopleList.map(p=>`<div class="setting person-card" data-person="${escapeHtml(p)}" onclick="togglePerson('${escapeHtml(p)}')" style="cursor:pointer"><div style="display:flex;gap:13px;align-items:center">${avatarMarkup(p)}<div><strong>${escapeHtml(p)}</strong></div></div></div>`).join("")}</div>`}
window.setWarningGroup=(groupName,checked)=>{const group=warningGroups.find(g=>g.name===groupName);if(!group)return;const keys=new Set(group.categories.map(x=>x.toLowerCase()));savedWarningCategories=checked?[...new Set([...savedWarningCategories,...keys])]:savedWarningCategories.filter(x=>!keys.has(x));try{localStorage.setItem("watchlist-warning-categories",JSON.stringify(savedWarningCategories))}catch(error){}saveUserSettings();document.querySelectorAll(".warning-category-option").forEach(label=>{const name=label.querySelector("span")?.textContent?.trim().toLowerCase();if(name&&keys.has(name)){const input=label.querySelector("input");if(input)input.checked=checked}});document.querySelectorAll(".warning-picker-count").forEach(el=>el.textContent=savedWarningCategories.length+" selected")};
let discordGuildCache=null;
let discordGuildCachePromise=null;
async function getDiscordGuildsCached(){
  if(discordGuildCache)return discordGuildCache;
  if(discordGuildCachePromise)return discordGuildCachePromise;
  try{const cached=JSON.parse(sessionStorage.getItem("watchlist-discord-guilds-cache")||"null");if(cached&&Array.isArray(cached.guilds)&&Date.now()-cached.savedAt<30*60*1000){discordGuildCache=cached.guilds;return discordGuildCache}}catch(error){}
  discordGuildCachePromise=window.WATCHLIST_FETCH_DISCORD_GUILDS().then(guilds=>{discordGuildCache=guilds||[];try{sessionStorage.setItem("watchlist-discord-guilds-cache",JSON.stringify({savedAt:Date.now(),guilds:discordGuildCache}))}catch(error){}return discordGuildCache}).catch(error=>{try{const cached=JSON.parse(sessionStorage.getItem("watchlist-discord-guilds-cache")||"null");if(cached&&Array.isArray(cached.guilds))return discordGuildCache=cached.guilds}catch(cacheError){}throw error}).finally(()=>{discordGuildCachePromise=null});
  return discordGuildCachePromise;
}
async function loadConnectedDiscordServer(){
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  const uid=window.WATCHLIST_AUTH_PROFILE?.id;
  if(!client||!uid)return null;
  const {data,error}=await client.from("watchlist_connected_servers").select("guild_id,guild_name,guild_icon_url").eq("user_id",uid).maybeSingle();
  if(error){console.warn("Could not load connected Discord server:",error.message||error);return null}
  return data||null;
}
async function connectDiscordServer(guild){
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!client||!guild?.id)return;
  const {data:{user},error:authError}=await client.auth.getUser();
  if(authError||!user)throw new Error("Your Discord session is no longer available. Please sign in again.");
  const profile=window.WATCHLIST_AUTH_PROFILE||{};
  const iconUrl=guild.icon?("https://cdn.discordapp.com/icons/"+guild.id+"/"+guild.icon+".png?size=64"):null;
  const {error:connectError}=await client.rpc("watchlist_connect_server",{target_guild_id:guild.id,target_guild_name:guild.name,target_guild_icon_url:iconUrl,target_display_name:profile.name||currentUser,target_avatar_url:profile.avatar||null});
  if(connectError)throw connectError;
  activeServer={guild_id:guild.id,guild_name:guild.name,guild_icon_url:iconUrl};
  try{localStorage.setItem("watchlist-active-server",JSON.stringify(activeServer))}catch(error){}
  await saveUserSettings();
  await loadServerContext();
}

function regionName(code){try{return new Intl.DisplayNames(["en"],{type:"region"}).of(code)||code}catch(error){return code}}
function regionFlag(code){return '<img class="region-flag" src="https://flagcdn.com/w40/'+code.toLowerCase()+'.png" alt="" width="20" height="15" loading="lazy">'}
function streamingRegionPicker(){
  const current=state.streamingRegion;
  const options=STREAMING_REGION_CODES.map(c=>[c,regionName(c)]).sort((a,b)=>a[1].localeCompare(b[1]));
  return '<details class="region-picker"><summary>'+regionFlag(current)+'<span>'+escapeHtml(regionName(current))+'</span></summary><div class="region-menu">'+options.map(([code,name])=>'<button type="button" class="region-option'+(code===current?' selected':'')+'" onclick="setStreamingRegion(\''+code+'\')">'+regionFlag(code)+'<span>'+escapeHtml(name)+'</span></button>').join("")+'</div></details>';
}
function applyStreamingRegion(value){
  const code=normalizeStreamingRegion(value);
  const changed=code!==state.streamingRegion;
  state.streamingRegion=code;
  window.WATCHLIST_STREAMING_REGION=code;
  try{localStorage.setItem("watchlist-streaming-region",code)}catch(error){}
  if(changed){
    detailTmdbRefreshed.clear();
    try{localStorage.removeItem("watchlist-tmdb-preload-cache");localStorage.removeItem("watchlist-tmdb-asset-cache")}catch(error){}
    tmdbHydrated=false;
  }
  return changed;
}
window.setStreamingRegion=code=>{
  if(applyStreamingRegion(code)){saveUserSettings();render();hydrateTmdbArtwork()}
  else render();
};

let serverPicker={open:false,loading:false,error:"",needsReauth:false,guilds:[],connectingId:null};
const guildIcon=g=>g.icon?"https://cdn.discordapp.com/icons/"+g.id+"/"+g.icon+".png?size=128":"";
const guildBanner=g=>g.banner?"https://cdn.discordapp.com/banners/"+g.id+"/"+g.banner+".png?size=480":"";
function serverIconMarkup(url,name){
  return url?'<img class="server-icon" src="'+escapeHtml(url)+'" alt="">':'<span class="server-icon server-icon-fallback">'+escapeHtml(String(name||"?").slice(0,1).toUpperCase())+'</span>';
}
function serverPickerButton(){
  const s=activeServer;
  return '<button type="button" class="ghost server-picker-button" onclick="openServerPicker()">'+
    (s?serverIconMarkup(s.guild_icon_url,s.guild_name)+'<span class="server-picker-name">'+escapeHtml(s.guild_name||"Connected server")+'</span><span class="server-picker-action">Change</span>':'<span>Choose a server…</span>')+'</button>';
}
function serverPickerModal(){
  if(!serverPicker.open)return "";
  let body;
  if(serverPicker.loading)body='<div class="add-status">Loading your Discord servers…</div>';
  else if(serverPicker.needsReauth)body='<div class="add-status">Discord needs you to re-authorize before The Watchlist can list your servers.<br><br><button class="primary" onclick="reconnectDiscordForServers()">Reconnect Discord</button></div>';
  else if(!serverPicker.guilds.length)body='<div class="add-status'+(serverPicker.error?' error':'')+'">'+escapeHtml(serverPicker.error||"No Discord servers found.")+'</div>';
  else body=(serverPicker.error?'<div class="add-status error">'+escapeHtml(serverPicker.error)+'</div>':"")+'<div class="server-list" data-scroll-key="server-picker">'+serverPicker.guilds.map(g=>{
    const current=activeServer?.guild_id===g.id,connecting=serverPicker.connectingId===g.id,banner=guildBanner(g);
    return '<button type="button" class="server-card'+(current?' current':'')+'" data-guild-id="'+escapeHtml(g.id)+'" onclick="selectServer(this.dataset.guildId)"'+(serverPicker.connectingId?' disabled':'')+'>'+
      (banner?'<span class="server-card-bg" style="background-image:url(\''+escapeHtml(banner)+'\')"></span>':'')+
      serverIconMarkup(guildIcon(g),g.name)+'<span class="server-card-name">'+escapeHtml(g.name)+'</span>'+
      (connecting?'<span class="server-card-status">Connecting…</span>':current?'<span class="server-card-status">Connected</span>':'')+'</button>';
  }).join("")+'</div>';
  return '<div class="modal-backdrop open" onclick="if(event.target===this)closeServerPicker()"><section class="add-modal server-picker-modal" role="dialog" aria-modal="true" aria-labelledby="server-picker-title"><div class="modal-head"><div><div class="eyebrow">DISCORD</div><h2 id="server-picker-title">Choose a server</h2></div><button class="modal-close" onclick="closeServerPicker()" aria-label="Close">×</button></div>'+body+'</section></div>';
}
async function loadServerPickerGuilds(){
  serverPicker={...serverPicker,loading:true,error:"",needsReauth:false};render();
  try{
    const guilds=await getDiscordGuildsCached();
    serverPicker.guilds=guilds.slice().sort((a,b)=>a.name.localeCompare(b.name));
  }catch(error){
    if(error?.code==="DISCORD_REAUTH_NEEDED")serverPicker.needsReauth=true;
    else serverPicker.error=error.message||"Could not load your Discord servers.";
  }
  serverPicker.loading=false;render();
}
window.openServerPicker=()=>{serverPicker.open=true;loadServerPickerGuilds()};
window.closeServerPicker=()=>{serverPicker.open=false;render()};
window.reconnectDiscordForServers=async()=>{
  try{
    discordGuildCache=null;try{sessionStorage.removeItem("watchlist-discord-guilds-cache")}catch(e){}
    await window.WATCHLIST_REAUTH_DISCORD();
    await loadServerPickerGuilds();
  }catch(error){serverPicker.error=error.message||"Could not reconnect Discord.";render()}
};
window.selectServer=async id=>{
  const guild=serverPicker.guilds.find(g=>g.id===id);
  if(!guild||serverPicker.connectingId)return;
  if(activeServer?.guild_id===id){closeServerPicker();return}
  serverPicker.connectingId=id;serverPicker.error="";render();
  try{await connectDiscordServer(guild);serverPicker.open=false}
  catch(error){serverPicker.error=error.message||"Could not connect this Discord server."}
  serverPicker.connectingId=null;render();
};

if(!window.__regionPickerBound){window.__regionPickerBound=true;document.addEventListener("click",e=>{document.querySelectorAll(".region-picker[open]").forEach(el=>{if(!el.contains(e.target))el.open=false})})}

function settings(){let rows=[["Show synopsis","Show movie synopses on cards and details.","showSynopsis"],["Show RT/IMDb scores","Show Rotten Tomatoes and IMDb scores when available.","showRatings"],["Show suggester's note","Show personal notes attached to suggestions on Details screens.","showNote"],["Show cast","Show cast photos and names on movie details.","showCast"],["Show streaming links","Show streaming availability and provider links on movie details.","showStreamingLinks"],["Show trailers","Allow trailers to appear in details.","showTrailer"]];return `<div class="hero"><div><div class="eyebrow">YOUR PREFERENCES</div><h1>Settings</h1><p class="sub">Control how much pre-watch information The Watchlist shows you.</p></div></div><div class="settings">${rows.map(([a,b,k])=>`<div class="setting"><div><strong>${a}</strong><span>${b}</span></div><button class="toggle ${state[k]?"on":""}" onclick="toggleSetting('${k}')" aria-label="Toggle ${a}"></button></div>`).join("")}<div class="setting warning-settings"><div class="warning-settings-header"><div><strong>Content warnings</strong><span>Choose which warning categories you want surfaced.</span></div><button class="toggle ${contentWarningsEnabled?"on":""}" onclick="toggleContentWarnings()" aria-label="Toggle content warnings" aria-pressed="${contentWarningsEnabled}"></button></div><div class="warning-category-controls"><details class="warning-category-picker"><summary>Choose categories <span class="warning-picker-count">${savedWarningCategories.length} selected</span><span class="tmdb-section-chevron warning-picker-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" focusable="false"><path d="M5 10h10"/><path class="warning-chevron-vertical" d="M10 5v10"/></svg></span></summary><div class="warning-category-groups">${warningGroups.map(group=>'<details class="warning-category-group"><summary>'+escapeHtml(group.name)+'<span class="tmdb-section-chevron warning-picker-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" focusable="false"><path d="M5 10h10"/><path class="warning-chevron-vertical" d="M10 5v10"/></svg></span></summary><div class="warning-category-options"><div class="warning-group-actions"><button type="button" onclick="setWarningGroup(&quot;'+group.name+'&quot;,true)">Check all</button><button type="button" onclick="setWarningGroup(&quot;'+group.name+'&quot;,false)">Uncheck all</button></div>'+group.categories.map(category=>'<label class="warning-category-option"><input type="checkbox" '+(savedWarningCategories.includes(category.toLowerCase())?'checked':'')+' onchange="toggleWarningCategory(\&quot;'+category+'\&quot;,this.checked)"><span>'+escapeHtml(category)+'</span></label>').join("")+'</div></details>').join("")}<p class="warning-picker-help">Each heading expands to a scrollable list of individual warning categories with toggles.</p></div></details></div></div><div class="setting streaming-region-setting"><div><strong>Streaming country</strong><span>Choose which country's streaming availability shows under Where to watch.</span></div>${streamingRegionPicker()}</div><div class="setting discord-server-setting"><div><strong>Discord server</strong><span>Connect The Watchlist to a Discord server you belong to.</span></div>${serverPickerButton()}</div></div>`}
window.setDiscordWatchThreshold=value=>{return}; // Notifications are disabled while watch scheduling is unavailable.
window.toggleContentWarnings=()=>{contentWarningsEnabled=!contentWarningsEnabled;try{localStorage.setItem("watchlist-content-warnings-enabled",String(contentWarningsEnabled))}catch(error){}saveUserSettings();render()};
function peopleRatingStars(value){const rating=Math.max(0,Math.min(5,Number(value)||0));let html='<span class="review-stars people-review-stars">';for(let i=0;i<5;i++){const fill=Math.round(Math.max(0,Math.min(1,rating-i))*2)/2;html+='<span class="rating-star"><span class="star-base">★</span><span class="star-fill" style="--people-star-fill:'+(fill*100)+'%;width:'+(fill*100)+'%">★</span></span>'}return html+'</span>'}
function ratingStars(value,interactive=false,inline=false){const rating=Math.max(0,Math.min(5,Number(value)||0));const wrapper=inline?'span':'div';let html='<'+wrapper+' class="review-stars'+(interactive?' interactive':'')+(inline?' review-stars-inline':'')+'">';for(let i=0;i<5;i++){const fill=Math.round(Math.max(0,Math.min(1,rating-i))*2)/2;const pct=fill*100;const tag=interactive?'button':'span';const attrs=interactive?' class="rating-star" onclick="setReviewRating(event,'+i+')"':' class="rating-star"';html+='<'+tag+attrs+'><span class="star-gradient" style="--star-fill:'+pct+'%">★</span></'+tag+'>'}return html+'</'+wrapper+'>'}
function movieReviewsSection(m){if(!m.watched)return "";const reviews=movieReviews[m.id]||{};const mine=reviews[currentUser]||{};let html='<section class="review-section" data-rating="'+(mine.rating||0)+'"><div class="review-heading"><div><div class="eyebrow">AFTER THE WATCH</div><h3>Reviews</h3></div><span class="review-count">'+Object.keys(reviews).length+'</span></div><div class="review-form"><div class="review-form-label">Your rating</div>'+ratingStars(mine.rating||0,true)+'<textarea id="reviewText" class="review-text" rows="3" placeholder="What did you think?">'+(mine.review||"")+'</textarea><div class="review-form-actions"><button class="primary" onclick="saveReview(\''+m.id+'\')">'+(mine.rating||mine.review?"Update review":"Add review")+'</button></div></div>';Object.entries(reviews).forEach(([name,r])=>{html+='<article class="review-card"><div class="review-card-head"><div class="review-author">'+avatarMarkup(name)+'<strong>'+escapeHtml(name)+'</strong></div>'+ratingStars(r.rating||0)+'</div>'+(r.review?'<div class="review-body">'+r.review+'</div>':"")+'</article>'});return html+'</section>'}
function tmdbDetailsSections(m){
  const regionOk=String(m.tmdbStreamingRegion||"US").toUpperCase()===state.streamingRegion;
  const cast=m.tmdbCast||[],providers=regionOk?(m.tmdbStreaming||[]).filter(p=>["flatrate","free","ads"].includes(p.type)):[],trailer=m.tmdbTrailer;
  const collapsible=(key,label,body)=>'<section class="tmdb-detail-section tmdb-section-'+key+'"><button class="tmdb-section-toggle" aria-expanded="'+Boolean(state.detailSections[key])+'" onclick="toggleDetailSection(\''+key+'\')"><span>'+label+'</span><span class="tmdb-section-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" focusable="false"><path d="'+(state.detailSections[key]?"M5 10h10":"M10 5v10 M5 10h10")+'"/></svg></span></button>'+(state.detailSections[key]?'<div class="tmdb-section-body">'+body+'</div>':"")+'</section>';
  let castMarkup="";
  if(state.showCast&&cast.length){
    const cards=cast.map(person=>'<div class="tmdb-cast-card">'+(person.profilePath?'<img src="'+TMDB.image(person.profilePath,"w185")+'" alt="" loading="lazy">':'<div class="tmdb-cast-no-image">No photo</div>')+'<strong>'+escapeHtml(person.name)+'</strong><span>'+escapeHtml(person.character||"")+'</span></div>').join("");
    const castLink=m.tmdbId?"https://www.themoviedb.org/movie/"+encodeURIComponent(m.tmdbId)+"/cast":"";
    const fullCastSlot=castLink?'<a class="tmdb-cast-card tmdb-cast-full-link" href="'+castLink+'" target="_blank" rel="noopener noreferrer" aria-label="See full cast and crew on TMDB"><span class="tmdb-cast-full-link-art"><span>See more</span></span><strong>Full cast &amp; crew</strong><span>View on TMDB ↗</span></a>':"";
    castMarkup=collapsible("cast","Cast",'<div class="tmdb-cast-grid">'+cards+fullCastSlot+'</div>');
  }
  const uniqueProviders=providers.filter((p,i,all)=>all.findIndex(x=>x.id===p.id)===i);
  let streamingMarkup="";
  if(state.showStreamingLinks&&uniqueProviders.length) streamingMarkup=collapsible("streaming","Where to watch"+'<small>'+escapeHtml(m.tmdbStreamingRegion||"US")+'</small>','<div class="tmdb-provider-list">'+uniqueProviders.map(p=>'<a class="tmdb-provider" href="'+escapeHtml(m.tmdbStreamingLink||("https://www.themoviedb.org/movie/"+encodeURIComponent(m.tmdbId||"")+"/watch"))+'" target="_blank" rel="noopener noreferrer" aria-label="Find '+escapeHtml(m.title)+' on '+escapeHtml(p.name)+'"><span class="tmdb-provider-identity">'+(p.logoPath?'<img src="'+TMDB.image(p.logoPath,"w92")+'" alt="">':"")+'<span>'+escapeHtml(p.name)+'</span></span><small>Stream ↗</small></a>').join("")+'</div>');
  const trailerMarkup=state.showTrailer&&trailer&&trailer.site==="YouTube"&&trailer.key?collapsible("trailer","Trailer",'<div class="tmdb-trailer"><iframe src="https://www.youtube-nocookie.com/embed/'+encodeURIComponent(trailer.key)+'" title="'+escapeHtml(m.title)+' trailer" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>'):"";
  return castMarkup+trailerMarkup+streamingMarkup;
}
const detailTmdbRefreshed=new Set();
function refreshDetailTmdb(movie){
  if(!movie?.tmdbId||!window.TMDB||detailTmdbRefreshed.has(movie.id))return;
  detailTmdbRefreshed.add(movie.id);
  const id=movie.id;
  const dates=m=>JSON.stringify([m.releaseDate||null,m.year||null,m.tmdbDigitalReleaseDate||null,m.tmdbPhysicalReleaseDate||null]);
  TMDB.details(movie.tmdbId,state.streamingRegion).then(async data=>{
    const current=movies.find(x=>x.id===id);
    if(!current)return;
    const before=dates(current);
    TMDB.apply(current,data);
    current.tmdbDetailsLoaded=true;
    // Release dates are the same for everyone, so they're shared. Streaming data is per-country, so it stays local.
    if(dates(current)!==before){
      await persistSharedPatch({movies:[{
        id:current.id,
        releaseDate:current.releaseDate||null,
        year:current.year||null,
        tmdbDigitalReleaseDate:current.tmdbDigitalReleaseDate||null,
        tmdbPhysicalReleaseDate:current.tmdbPhysicalReleaseDate||null
      }]});
    }
    if(state.nav==="detail"&&state.detail===id)render();
  }).catch(error=>console.warn("TMDB refresh skipped for "+movie.title,error.message||error));
}
function detail(){
 let m=movies.find(x=>x.id===state.detail);
 if(!m)return '<div class="hero"><div><div class="eyebrow">MOVIE</div><h1>Details</h1></div></div><section class="detail"><p class="muted">Movie not found.</p></section>';
 if(state.showRatings)requestAnimationFrame(()=>loadExternalRatings(m));
 if(m.tmdbId)requestAnimationFrame(()=>refreshDetailTmdb(m));
 let selected=currentVote(m.id);
 const detailWarnings=contentWarningsEnabled?dedupeWarnings(m.warnings).filter(w=>savedWarningCategories.includes(String(w).toLowerCase())):[];
 const detailGenres=(Array.isArray(m.genre)?m.genre:String(m.genre||"").split(/\\s*[·,/]\s*/)).map(x=>String(x).trim()).filter(Boolean);
 const detailDirectors=Array.isArray(m.director)?m.director.filter(Boolean):String(m.director||"").split(/\\s*,\s*/).filter(Boolean);
 return `<div class="hero"><div><div class="eyebrow">${escapeHtml((m.title||"Movie")+(m.year?" ("+m.year+")":""))}</div><h1>Details</h1></div></div>
 <section class="detail ${m.watched?"history-detail":""}">
   <div class="detail-cover-column"><div class="detail-vhs" data-vhs="${m.id}" onclick="toggleCase(event,this)" title="Click the VHS case to flip it"><div class="vhs-stage">${caseFaces(m,backContent(m),"",true,"w780")}</div></div>${canEditCaseAssets()&&m.tmdbId?`<button class="watched-together-button artwork-button" onclick="openAssetEditor('${m.id}')">✎ Customize case artwork</button>`:""}</div>
   <div>
    <div class="eyebrow" style="${m.watched?"display:none":""}">CURRENT RANK #${rankOf(m)}</div><div class="detail-title-row"><h2>${detailLogoPath(m)&&window.TMDB?'<img class="detail-logo" src="'+TMDB.image(detailLogoPath(m),"w300")+'" alt="'+m.title+'">':'<span>'+m.title+'</span>'}</h2><button class="seen-button detail-seen-button ${m.seen.includes(currentUser)?"on":"off"}" data-movie-id="${m.id}" onclick="toggleSeen(this.dataset.movieId)" aria-label="${m.seen.includes(currentUser)?"Mark as not seen":"Mark as seen"}"><span class="seen-icon" aria-hidden="true"></span><span>${m.seen.includes(currentUser)?"I have seen this":"I have not seen this"}</span></button></div><div class="detail-info-primary">${escapeHtml(m.year)}${m.rating?' · Rated '+escapeHtml(m.rating):""}${detailWarnings.length?detailWarnings.map(w=>'<span class="detail-warning-badge">⚠ '+escapeHtml(w)+'</span>').join(""):""}</div><div class="detail-info-genres">${detailGenres.map(escapeHtml).join(" · ")}</div><div class="detail-info-credits">${detailDirectors.map(escapeHtml).join(", ")}${m.runtime?' · '+escapeHtml(m.runtime):""}</div>${state.showRatings?`<div class="external-ratings" aria-label="External movie ratings">${m.imdbRating?`<span class="external-rating imdb-rating"><strong>IMDb</strong> ${escapeHtml(m.imdbRating)}<small>/10</small></span>`:""}${m.rottenTomatoesRating?`<span class="external-rating rt-rating"><strong>Rotten Tomatoes</strong> ${escapeHtml(m.rottenTomatoesRating)}</span>`:""}${m.ratingsLoading?`<span class="external-ratings-loading">Loading IMDb / Rotten Tomatoes…</span>`:""}${m.ratingsError&&!m.ratingsLoading?`<span class="external-ratings-unavailable">External ratings unavailable</span>`:""}</div>`:""}
    <div class="people-strip"><div class="people-strip-label">${m.watched?"WHO WATCHED":"RESPONSES"}</div>${m.watched?stack((m.watchedBy||[]).map(n=>[n,"watched","Watched"])):stack(voterEntries(m).map(([n,color])=>{const mine=n==="Josh"?currentVote(m.id):null;return [n,color,mine?responseLabel(mine):({green:"Interested",yellow:"I’d Watch",red:"Not Interested",must:"Must Watch"})[color]||"No response"]}))}</div>
    <div class="vote-box"><div class="vote-label">Your response</div><div class="votes">${[["must","Must Watch"],["interested","Interested"],["watch","I'd Watch"],["no","Not Interested"]].map(([k,l])=>`<button class="vote vote-${k} ${selected===k?"selected":""}" onclick="vote('${m.id}','${k}')" title="${responseDescription(k)}" aria-label="${l}">${l}</button>`).join("")}</div></div>
    ${state.showSynopsis?`<section class="detail-synopsis-section"><h3>Synopsis</h3><p class="detail-synopsis">${m.synopsis}</p></section>`:""}
    ${tmdbDetailsSections(m)}
    ${suggestionNoteMarkup(m)}
    ${m.watched?`<div class="history-actions"><button class="watched-together-button" onclick="editWatchedBy(\'${m.id}\')">✎ Edit who watched</button><button class="watched-together-button" onclick="watchAgain(\'${m.id}\')">↻ Watch again</button></div>`:`<div class="detail-movie-actions"><button class="watched-together-button" onclick="markWatchedTogether(\'${m.id}\',false)">✓ Mark watched together</button><button class="remove-movie-button" onclick="openRemoveMovie(\'${m.id}\')">Remove ✕</button></div>`}${watchScheduleMarkup(m)}
    ${movieReviewsSection(m)}
   </div>
 </section>`;
}
function suggestionNoteMarkup(m){
  const ownerId=m.suggestedById||m.addedById;
  const resolved=ownerId?identityDisplayName(ownerId,userProfiles,votesByUser):"";
  const who=resolved&&resolved!==ownerId?resolved:(m.suggestedBy||m.addedBy||"Unknown");
  const editable=ownerId?ownerId===currentProfile?.id:who===currentUser;
  const avatar=avatarFor(who);
  return '<div class="detail-note '+(!m.note?'detail-note-empty':'')+'"><div class="detail-note-label">'+(avatar?'<img class="avatar" data-initials="'+escapeHtml(who.slice(0,2).toUpperCase())+'" src="'+escapeHtml(avatar)+'" alt="" referrerpolicy="no-referrer">':'<span class="avatar">'+escapeHtml(who.slice(0,2).toUpperCase())+'</span>')+'<span>Suggested by '+escapeHtml(who)+'</span></div>'+(state.showNote&&m.note?'<div class="detail-note-text">'+escapeHtml(m.note)+'</div>':"")+(state.showNote&&editable?'<div class="detail-note-actions"><button class="edit-suggestion-note" onclick="editSuggestionNote(\''+m.id+'\')">'+(m.note?"Edit note":"Add note")+'</button></div>':"")+'</div>';
}
function addMovieResults(){
if(state.addMovieLoading)return '<div class="add-status">Searching TMDB…</div>';
if(state.addMovieError)return `<div class="add-status error">${state.addMovieError}</div>`;
if(!state.addMovieQuery)return '<div class="add-status">Search TMDB for a movie, then choose the correct title and year.</div>';
if(!state.addMovieResults?.length)return '<div class="add-status">No movies found.</div>';
const visible=state.addMovieResults.slice(0,state.addMovieVisibleCount||8);
const rows=visible.map(r=>{const poster=r.textlessPosterPath||r.posterPath;const posterMarkup=poster?`<img src="${TMDB.image(poster,"w185")}" alt="">`:"";const logoMarkup=r.logoPath?`<span class="add-result-logo"><img src="${TMDB.image(r.logoPath,"w300")}" alt="" aria-hidden="true"></span>`:"";return `<button class="add-result" onclick="selectAddMovie(${r.tmdbId})"><span class="add-result-poster">${posterMarkup}${logoMarkup}</span><span><strong>${r.title}</strong><small>${r.year||"Year unknown"}</small></span></button>`}).join("");
const more=visible.length<state.addMovieResults.length?`<button class="add-load-more" onclick="loadMoreAddMovies()">Load more</button>`:"";
return rows+more}
function addMovieForm(){const d=state.addMovieSelection;return `<div class="add-selected"><div class="add-selected-poster">${d.posterPath?'<img src="'+TMDB.image(d.posterPath,"w154")+'" alt="">':""}</div><div class="add-selected-info"><div class="eyebrow">SELECTED MOVIE</div><h3>${d.title}</h3><div class="meta">${d.year||"Year unknown"} · ${(d.genre||[]).join(" · ")}</div>${state.addMovieError?'<div class="add-status error">'+state.addMovieError+'</div>':""}<label class="add-label">Your note (optional)<textarea id="addMovieNote" rows="3" placeholder="Why should we watch this?"></textarea></label><div class="add-form-actions"><button class="ghost" onclick="clearAddMovieSelection()">← Choose another</button><button class="primary" onclick="confirmAddMovie()">Add to watchlist</button></div></div></div>`}
function addMovieModal(){return `<div class="modal-backdrop ${state.addMovieOpen?"open":""}" onclick="if(event.target===this)closeAddMovie()"><section class="add-modal" role="dialog" aria-modal="true" aria-labelledby="add-movie-title"><div class="modal-head"><div><div class="eyebrow">TMDB SEARCH</div><h2 id="add-movie-title">Add a movie</h2></div><button class="modal-close" onclick="closeAddMovie()" aria-label="Close">×</button></div>${state.addMovieSelection?addMovieForm():`<div class="add-search-row"><input id="addMovieSearch" class="search" placeholder="Search by movie title..." value="${state.addMovieQuery||""}" onkeydown="if(event.key==='Enter')searchAddMovies()"><button class="primary" onclick="searchAddMovies()">Search</button></div><div id="addMovieResults" class="add-results">${addMovieResults()}</div>`}</section></div>`}
function attendanceModal(){
  if(!state.attendanceOpen)return "";
  const m=movies.find(x=>x.id===state.attendanceMovieId);
  if(!m)return "";
  return `<div class="modal-backdrop open" onclick="if(event.target===this)closeAttendance()"><section class="attendance-modal" role="dialog" aria-modal="true" aria-labelledby="attendance-title"><div class="modal-head"><div><div class="eyebrow">GROUP WATCH</div><h2 id="attendance-title">Who watched?</h2><p class="attendance-sub">Select everyone who watched <strong>${m.title}</strong>.</p></div><button class="modal-close" onclick="closeAttendance()" aria-label="Close">×</button></div><div class="attendance-list">${serverUsers.map(name=>`<button class="attendance-user ${state.attendanceSelected.includes(name)?"selected":""}" onclick="toggleAttendanceUser(event,&quot;${name}&quot;)"><span class="avatar">${name.slice(0,2)}</span><span class="attendance-user-name">${name}</span><span class="attendance-check">${state.attendanceSelected.includes(name)?"✓":""}</span></button>`).join("")}</div><div class="attendance-actions"><button class="ghost" onclick="closeAttendance()">Cancel</button><button class="primary" onclick="confirmAttendance()">Confirm watched</button></div></section></div>`;
}
function assetImage(path,size="w185"){return path&&window.TMDB?TMDB.image(path,size):""}
function assetLanguageLabel(a){return a.isoLanguage||"No language"}
function assetLanguageKey(a){return a.isoLanguage||"none"}
function assetLanguageName(key){return key==="none"?"No language":String(key).toUpperCase()}
function assetCards(items,type,selected){
  if(!items?.length)return '<div class="asset-empty">No TMDB assets found.</div>';
  const groups=new Map();
  items.forEach(a=>{const key=assetLanguageKey(a);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(a)});
  return [...groups.entries()].map(([key,group])=>{
    const id="asset-lang-"+type.replace(/[^a-z0-9]/gi,"")+"-"+key.replace(/[^a-z0-9]/gi,"none");
    const open=state.assetLanguageGroups[id]!==false;
    const cards=group.map(a=>{
      const safe=encodeURIComponent(String(a.filePath));
      const sel=selected===a.filePath?" selected":"";
      const size=type==="logo"||type==="detail-logo"||type==="back-logo"?"w300":type==="poster"?"w185":"w300";
      return `<button class="asset-card${sel}" onclick="chooseAsset('${type}','${safe}')" title="${assetLanguageName(key)}"><img src="${assetImage(a.filePath,size)}" alt=""><span>${assetLanguageName(key)}</span></button>`;
    }).join("");
    return `<div class="asset-language-group ${open?"open":""}">
      <button type="button" class="asset-language-heading" onclick="toggleAssetLanguage('${id}',event)" aria-expanded="${open}">
        <strong>${assetLanguageName(key)}</strong><span>${group.length} asset${group.length===1?"":"s"} <b>${open?"−":"+"}</b></span>
      </button>
      ${open?`<div class="asset-language-grid ${type==="logo"||type==="detail-logo"?"logo-assets":type==="poster"?"poster-assets":"backdrop-assets"}">${cards}</div>`:""}
    </div>`;
  }).join("")
}
function assetSection(id,number,title,description,body,extraClass=""){
  const open=state.assetSections[id]===true;
  return `<div class="asset-section ${extraClass} ${open?"open":""}">
    <button type="button" class="asset-heading asset-section-toggle" onclick="toggleAssetSection('${id}',event)" aria-expanded="${open}">
      <span><strong>${number?number+". ":""}${title}</strong><small>${description}</small></span><b>${open?"−":"+"}</b>
    </button>
    ${open?body:""}
  </div>`
}
let assetPreviewFlipRequest=0;
function preserveArtworkView(){
  const controls=document.querySelector(".artwork-controls-column");
  const grids=[...document.querySelectorAll(".artwork-controls-column .asset-grid-scroll")];
  const preview=document.querySelector("[data-asset-preview]");
  return {
    controlsTop:controls?.scrollTop||0,
    grids:grids.map((el,i)=>[i,el.scrollTop]),
    flipped:state.assetPreviewFlipped
  };
}
function restoreArtworkView(view){
  if(!view)return;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const controls=document.querySelector(".artwork-controls-column");
    if(controls)controls.scrollTop=view.controlsTop;
    [...document.querySelectorAll(".artwork-controls-column .asset-grid-scroll")].forEach((el,i)=>{
      const saved=view.grids.find(x=>x[0]===i);
      if(saved)el.scrollTop=saved[1];
    });
    const preview=document.querySelector("[data-asset-preview]");
    if(preview)preview.classList.toggle("flipped",Boolean(state.assetPreviewFlipped));
  }));
}
window.toggleAssetSection=(id,event)=>{
  event?.stopPropagation();
  ++assetPreviewFlipRequest;
  const view=preserveArtworkView();
  state.assetSections[id]=!state.assetSections[id];
  if(id==="backGradient"&&state.assetSections[id])state.assetPreviewFlipped=true; // gradient lives on the back
  render();
  restoreArtworkView(view);
};
window.toggleAssetLanguage=(id,event)=>{
  event?.stopPropagation();
  ++assetPreviewFlipRequest;
  const view=preserveArtworkView();
  state.assetLanguageGroups[id]=state.assetLanguageGroups[id]===false;
  render();
  restoreArtworkView(view);
};
function assetEditor(){
  const m=movies.find(x=>x.id===state.assetMovieId);
  if(!state.assetEditorOpen||state.nav!=="detail"||state.detail!==state.assetMovieId||!m||!canEditCaseAssets())return "";
  const d=assetDraft(m),tmdb=m.tmdbAssets||{},editing=gradientEditing();
  const picker=(items,type,selected,cls)=>'<div class="asset-grid-scroll"><div class="asset-grid asset-language-list '+cls+'">'+assetCards(items||[],type,selected)+'</div></div>';
  const frontLogoBody=picker(tmdb.logos,"logo",d.frontLogoPath,"logo-grid")+
    '<div class="asset-controls">'+assetSlider("Logo size","frontLogoScale",10,100,1,d.frontLogoScale)+assetSlider("Vertical position","frontLogoBottom",0,90,1,d.frontLogoBottom)+'</div>'+
    '<label class="asset-toggle"><span><strong>Show logo on front</strong><small>Keep the logo on the back and spines even when hidden here.</small></span><button type="button" class="toggle '+(d.frontLogoVisible?"on":"")+'" onclick="toggleAssetLogo(this)" aria-label="Toggle front logo"></button></label>'+
    shadowControls("front",d.frontShadow);
  const detailLogoBody=picker(tmdb.logos,"detail-logo",d.detailLogoPath,"logo-grid");
  const sideLogoBody=picker(tmdb.logos,"back-logo",d.backLogoPath,"logo-grid")+shadowControls("back",d.backShadow);
  const frontImageBody=picker(tmdb.posters,"poster",d.frontImagePath,"poster-grid")+
    '<div class="asset-controls">'+assetSlider("Horizontal position","frontImagePosX",0,100,1,d.frontImage.x)+assetSlider("Vertical position","frontImagePosY",0,100,1,d.frontImage.y)+assetSlider("Zoom","frontImageZoom",1,3,.01,d.frontImage.zoom)+'</div>';
  const g=d.gradient;
  const gradientBody=assetToggle("Enable gradient","Fades the back image. Drag the two nodes on the cover to place it.","backGradientOn",g.on)+
    '<div class="asset-stop"><div class="asset-stop-title">Start node</div><div class="asset-controls">'+assetColor("Color","backGradColor1",g.color1)+assetSlider("Opacity","backGradOpacity1",0,100,1,g.opacity1)+'</div></div>'+
    '<div class="asset-stop"><div class="asset-stop-title">End node</div><div class="asset-controls">'+assetColor("Color","backGradColor2",g.color2)+assetSlider("Opacity","backGradOpacity2",0,100,1,g.opacity2)+'</div></div>'+
    '<div class="asset-inline-actions"><button type="button" class="ghost" onclick="resetBackGradient()">Reset gradient</button></div>';
  const backStillBody=picker(tmdb.backdrops,"backdrop",d.backStillPath,"backdrop-grid")+
    '<div class="asset-controls">'+assetSlider("Horizontal position","backStillPosX",0,100,1,d.backStill.x)+assetSlider("Vertical position","backStillPosY",0,100,1,d.backStill.y)+assetSlider("Zoom","backStillZoom",1,3,.01,d.backStill.zoom)+'</div>'+
    assetSection("backGradient","","Gradient overlay","Optional fade over the back image.",gradientBody,"asset-subsection");
  const e=d.edge;
  const edgeBlurred=e.mode==="front"||e.mode==="back";
  const edgeBody=assetToggle("Blurred front image","Use a blurred copy of the front image. Turns off the other two options.","edgeFrontBlur",e.mode==="front")+
    assetToggle("Blurred back image","Use a blurred copy of the back image. Turns off the other two options.","edgeBlur",e.mode==="back")+
    (edgeBlurred?'<div class="asset-controls">'+assetSlider("Blur","edgeBlurAmount",0,100,1,e.blur)+assetSlider("Dimness","edgeDim",0,100,1,e.dim)+'</div>':"")+
    assetToggle("Solid color","Turns off the blurred options. Plain black when all three are off.","edgeSolid",e.mode==="color")+
    (e.mode==="color"?'<div class="asset-controls">'+assetColor("Color","edgeColor",e.color)+'</div>':"");
  return '<div class="modal-backdrop open artwork-backdrop" onclick="if(event.target===this)closeAssetEditor()">'+
    '<section class="asset-modal artwork-picker" role="dialog" aria-modal="true" aria-labelledby="asset-title">'+
      '<div class="artwork-live-preview"><div class="artwork-preview-label">LIVE PREVIEW</div><div class="artwork-preview-case'+(state.assetPreviewFlipped?" flipped":"")+(editing?" gradient-editing":"")+'" data-asset-preview data-vhs="'+m.id+'" title="Move the mouse over the case to tilt · click to flip"><div class="vhs-stage" onclick="toggleCase(event,this.parentElement)">'+caseFaces(m,backContent(m),"",true,null,{gradientEditor:editing})+'</div></div><div class="artwork-preview-hint">'+(editing?"Drag the nodes to position the gradient":"Move over the case to tilt · click to flip")+'</div></div>'+
      '<div class="artwork-controls-column"><div class="modal-head"><div><div class="eyebrow">TMDB ARTWORK</div><h2 id="asset-title">Customize case artwork</h2><p class="asset-sub">Choose the artwork you want to use for this movie.</p></div><button class="modal-close" onclick="closeAssetEditor()" aria-label="Close">×</button></div>'+
      (state.assetLoading?'<div class="add-status">Loading artwork from TMDB…</div>':state.assetError?'<div class="add-status error">'+state.assetError+'</div>':
        assetSection("frontLogo",1,"Front logo","Size, position and shadow of the logo on the front.",frontLogoBody)+
        assetSection("sideLogo",2,"Back & side logo","Used on the back cover and spines, with its own shadow.",sideLogoBody)+
        assetSection("detailLogo",3,"Details-page logo","Independent from the logo used on the physical case.",detailLogoBody)+
        assetSection("frontImage",4,"Front image","Choose a TMDB poster, then position and zoom it.",frontImageBody)+
        assetSection("backStill",5,"Back image","Choose a TMDB backdrop, position it, and add a gradient.",backStillBody)+
        assetSection("edges",6,"Top & sides","Look of the case's top, bottom and side faces.",edgeBody)+
        '<div class="asset-actions"><button class="ghost" onclick="closeAssetEditor()">Done</button></div>')+
      '</div></section></div>';
}
function openRemoveMovie(id){state.removeMovieId=id;render()}
function closeRemoveMovie(){state.removeMovieId=null;render()}
function confirmRemoveMovie(){const id=state.removeMovieId;if(!id)return;const idx=movies.findIndex(x=>x.id===id);if(idx<0)return;removedMovieIds.push(id);removedMovieAt[id]=new Date().toISOString();try{localStorage.setItem('watchlist-removed-movies',JSON.stringify([...new Set(removedMovieIds)]));if(id.startsWith('tmdb-'))localStorage.setItem('watchlist-added-movies',JSON.stringify(movies.filter(x=>x.id.startsWith('tmdb-')&&x.id!==id).map(x=>({...x,score:0}))));}catch(error){}movies.splice(idx,1);
persistSharedPatch({removedMovieIds:[id],removedMovieAt:{[id]:removedMovieAt[id]}});
state.removeMovieId=null;state.detail=null;state.nav='watchlist';render()}
function removeMovieModal(){if(!state.removeMovieId)return '';const m=movies.find(x=>x.id===state.removeMovieId);if(!m)return '';return '<div class="modal-backdrop open" onclick="if(event.target===this)closeRemoveMovie()"><section class="remove-confirm-modal" role="dialog" aria-modal="true"><h2>Remove '+m.title+'?</h2><p>Are you sure?</p><div class="remove-confirm-actions"><button class="ghost" onclick="closeRemoveMovie()">No</button><button class="remove-movie-button" onclick="confirmRemoveMovie()">Yes</button></div></section></div>'}
/* ---------- Recently added panel ---------- */
const ACTIVITY_LIMIT=5;
state.activityOpen=false;
let activityNewIds=new Set();
let activityNewTimer=null,activityFadeTimer=null;
function activitySeenKey(){return currentProfile?.id?"watchlist-activity-seen-v1:"+currentProfile.id:null}
// First visit on a device sets the baseline to "now", so existing movies aren't all flagged NEW.
function activityLastSeen(){
  const key=activitySeenKey();if(!key)return null;
  try{
    let v=localStorage.getItem(key);
    if(v===null){v=String(Date.now());localStorage.setItem(key,v)}
    const n=Number(v);return Number.isFinite(n)?n:Date.now();
  }catch(error){return null}
}
const RELEASE_EVENT_WINDOW_DAYS=14;
function dateOnlyMs(v){
  if(!v)return null;
  const s=String(v);
  const t=new Date(s.length===10?s+"T00:00:00":s).getTime();
  return Number.isFinite(t)?t:null;
}
function releaseEvent(m){
  if(m.watched||isUpcomingMovie(m)||!m.releasedAt)return null;
  const ts=dateOnlyMs(m.releasedAt),now=Date.now();
  if(ts===null||now-ts>RELEASE_EVENT_WINDOW_DAYS*86400000)return null;
  const streams=Array.isArray(m.tmdbStreaming)&&m.tmdbStreaming.some(p=>["flatrate","free","ads"].includes(p.type));
  const past=d=>{const t=dateOnlyMs(d);return t!==null&&t<=now};
  const label=streams?"Now available to stream!"
    :past(m.tmdbDigitalReleaseDate||m.digitalReleaseDate)?"Now available digitally!"
    :past(m.tmdbPhysicalReleaseDate||m.physicalReleaseDate)?"Now available on disc!":"Out now!";
  return {ts,label};
}
function allActivityItems(){
  const items=[];
  movies.forEach(m=>{
    const added=addedTimestamp(m);
    if(added!==null)items.push({key:"added:"+m.id,type:"added",movie:m,ts:added});
    const ev=releaseEvent(m);
    if(ev)items.push({key:"released:"+m.id,type:"released",movie:m,ts:ev.ts,label:ev.label});
  });
  return items.sort((a,b)=>b.ts-a.ts);
}
function recentActivity(){return allActivityItems().slice(0,ACTIVITY_LIMIT)}
function unseenActivity(){
  const last=activityLastSeen();if(last===null)return [];
  return allActivityItems().filter(i=>i.ts>last&&(i.type==="released"||!isAddedByMe(i.movie)));
}
function dayLabel(ts){
  const d=Math.floor((Date.now()-ts)/86400000);
  return d<=0?"today":d===1?"yesterday":d+"d ago";
}
function releaseSweep(){
  if(currentUser==="Guest"||!activeServer?.guild_id||!sharedSyncLoaded||sharedSyncApplying)return;
  const patches=[];
  movies.forEach(m=>{
    if(m.watched)return;
    const upcoming=isUpcomingMovie(m);
    if(upcoming&&!m.wasUpcoming){
      m.wasUpcoming=true;patches.push({id:m.id,wasUpcoming:true});
    }else if(!upcoming&&m.wasUpcoming&&!m.releasedAt){
      m.releasedAt=new Date().toISOString();
      patches.push({id:m.id,releasedAt:m.releasedAt});
    }
  });
  if(patches.length)persistSharedPatch({movies:patches});
}
function isAddedByMe(m){
  const id=movieSuggesterId(m);
  if(id&&currentProfile?.id)return id===currentProfile.id;
  const n=m.addedBy||m.suggestedBy;
  return !!n&&n===currentUser;
}
function timeAgo(ts){
  const s=Math.max(0,(Date.now()-ts)/1000);if(s<60)return "just now";
  const m=Math.floor(s/60);if(m<60)return m+"m ago";
  const h=Math.floor(m/60);if(h<24)return h+"h ago";
  const d=Math.floor(h/24);if(d<7)return d+"d ago";
  return new Date(ts).toLocaleDateString([],{month:"short",day:"numeric"});
}
function activityButton(){
  if(!window.WATCHLIST_AUTHENTICATED)return "";
  const hasNew=unseenActivity().length>0
  return '<button type="button" class="activity-button'+(state.activityOpen?' active':'')+'" onclick="toggleActivityPanel(event)" aria-label="Recently added movies'+(hasNew?' (new additions)':'')+'" aria-haspopup="true" aria-expanded="'+state.activityOpen+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>'+(hasNew?'<span class="activity-dot"></span>':'')+'</button>';}
function activityPanel(){
  if(!state.activityOpen||!window.WATCHLIST_AUTHENTICATED)return "";
  const rows=recentActivity().map(item=>{
  const m=item.movie,isNew=activityNewIds.has(item.key);
  const poster=m.posterPath&&window.TMDB?'<img class="activity-poster" src="'+TMDB.image(m.posterPath,"w92")+'" alt="">':'<span class="activity-poster"></span>';
  const title='<span class="activity-title">'+escapeHtml(m.title)+(m.year?' <small>('+escapeHtml(m.year)+')</small>':'')+(isNew?'<span class="activity-new">NEW</span>':'')+'</span>';
  let meta;
  if(item.type==="released"){
    meta='<span class="activity-meta activity-release"><span>'+escapeHtml(item.label)+'</span><span class="activity-when">· '+dayLabel(item.ts)+'</span></span>';
  }else{
    const id=movieSuggesterId(m);
    let who=id?identityDisplayName(id,userProfiles,votesByUser):"";
    if(!who||who===id)who=m.addedBy||m.suggestedBy||"Someone";
    if(UUID_RE.test(String(who)))who="Someone";
    meta='<span class="activity-meta">'+avatarMarkup(who,"activity-avatar")+'<span>Added by '+(isAddedByMe(m)?'you':escapeHtml(who))+' · '+timeAgo(item.ts)+'</span></span>';
  }
  return '<button type="button" class="activity-row" data-open-movie="'+escapeHtml(m.id)+'" onclick="closeActivityPanel();openMovie(this.dataset.openMovie)">'+poster+'<span class="activity-info">'+title+meta+'</span></button>';
}).join("");
  return '<div class="activity-panel" role="dialog" aria-label="Recently added movies"><div class="activity-head"><strong>Recently added</strong></div>'+(rows?'<div class="activity-list">'+rows+'</div>':'<div class="activity-empty">No movies added yet.</div>')+'</div>';
}
window.toggleActivityPanel=event=>{
  event?.stopPropagation?.();
  if(state.activityOpen){closeActivityPanel();return}
  activityNewIds=new Set(unseenActivity().map(i=>i.key));
  const key=activitySeenKey();
  if(key)try{localStorage.setItem(key,String(Math.max(Date.now(),...movies.map(m=>addedTimestamp(m)||0))))}catch(error){}
  state.activityOpen=true;render();
  clearTimeout(activityNewTimer);clearTimeout(activityFadeTimer);
  if(activityNewIds.size){
    activityNewTimer=setTimeout(()=>{
      document.querySelectorAll(".activity-new").forEach(el=>el.classList.add("fading"));
      activityFadeTimer=setTimeout(()=>{activityNewIds=new Set();if(state.activityOpen)render()},500);
    },3000);
  }
};
window.closeActivityPanel=()=>{
  clearTimeout(activityNewTimer);clearTimeout(activityFadeTimer);
  state.activityOpen=false;activityNewIds=new Set();render();
};
if(!window.__activityPanelBound){
  window.__activityPanelBound=true;
  document.addEventListener("click",e=>{if(state.activityOpen&&!e.target.closest(".activity-panel,.activity-button"))closeActivityPanel()});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&state.activityOpen)closeActivityPanel()});
}
let headerPrismIntroPlayed=false;
function syncHeaderPrism(){const logo=document.querySelector(".brand-logo"),avatar=document.querySelector(".topbar .header-right"),prism=document.querySelector(".header-prism");if(!logo||!avatar||!prism)return;const l=logo.getBoundingClientRect(),u=avatar.getBoundingClientRect();const left=l.right-l.width*.139,right=u.left-24,width=Math.max(0,right-left);prism.style.setProperty("position","fixed","important");prism.style.setProperty("left",left+"px","important");prism.style.setProperty("right","auto","important");prism.style.setProperty("top",l.top+"px","important");prism.style.setProperty("bottom","auto","important");prism.style.setProperty("width",width+"px","important");prism.style.setProperty("height",l.height+"px","important");prism.style.setProperty("transform","none","important");prism.style.setProperty("margin","0","important");prism.style.setProperty("--prism-height",l.height+"px");if(!headerPrismIntroPlayed){headerPrismIntroPlayed=true;const beam=prism.querySelector("img");if(beam){const reduceMotion=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;if(reduceMotion){beam.style.transform="none";}else{beam.style.transformOrigin="left center";beam.style.transform="scaleX(0)";beam.getBoundingClientRect();beam.animate([{transform:"scaleX(0)"},{transform:"scaleX(1)"}],{duration:650,easing:"cubic-bezier(.18,.72,.25,1)",fill:"both"});}}}}
function openMovieInNewTab(movieId){
  if(!movieId)return;
  const target=routeUrl("detail",movieId);
  window.open(target,"_blank","noopener");
}
function bindMovieMiddleClick(){
  if(window.__watchlistMovieMiddleClickBound)return;
  window.__watchlistMovieMiddleClickBound=true;
  document.addEventListener("mousedown",event=>{
    if(event.button!==1)return;
    const target=event.target;
    if(target.closest?.(".quick-votes"))return;
    const movieTarget=target.closest?.("[data-open-movie]");
    if(!movieTarget)return;
    const movieId=movieTarget.dataset.openMovie;
    if(!movieId)return;
    event.preventDefault();
    event.stopPropagation();
    openMovieInNewTab(movieId);
  },true);
}

function render(){window.closeColorPicker&&closeColorPicker();bindMovieMiddleClick();;const scrollKeep={};document.querySelectorAll("[data-scroll-key]").forEach(el=>{scrollKeep[el.dataset.scrollKey]=el.scrollTop});const openFilterIds=[...document.querySelectorAll(".filter-dropdown[open][data-filter-id]")].map(el=>el.dataset.filterId);const signedIn=!!window.WATCHLIST_AUTHENTICATED;const content=signedIn?(state.nav==="watchlist"?watchlist():state.nav==="history"?history():state.nav==="people"?people():state.nav==="settings"?settings():detail()):'<section class="empty-state signed-out-message"><h2>Sign in with Discord to start tracking your watchlist.</h2></section>';app.innerHTML=header()+`<main class="content${signedIn?"":" signed-out-content"}">${content}</main>`+addMovieModal()+attendanceModal()+assetEditor()+removeMovieModal()+suggestionNoteEditorModal()+watchNoteModal()+serverPickerModal()+activityPanel()+'<button id="scroll-to-top" class="scroll-to-top" type="button" title="Back to top" aria-label="Back to top" onclick="window.scrollTo({top:0,behavior:\'smooth\'})"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 14 7-7 7 7M12 7v13" /></svg></button>';openFilterIds.forEach(id=>{const el=[...document.querySelectorAll(".filter-dropdown[data-filter-id]")].find(x=>x.dataset.filterId===id);if(el)el.open=true});document.querySelectorAll("[data-scroll-key]").forEach(el=>{if(scrollKeep[el.dataset.scrollKey]!==undefined)el.scrollTop=scrollKeep[el.dataset.scrollKey]});bindLiveInputs();bindVhsTilt();bindScrollToTop();requestAnimationFrame(syncHeaderPrism);if(!window.__watchlistPrismResize){window.__watchlistPrismResize=true;window.addEventListener("resize",()=>requestAnimationFrame(syncHeaderPrism));window.addEventListener("scroll",()=>requestAnimationFrame(syncHeaderPrism),{passive:true});}}
function bindScrollToTop(){const button=document.querySelector("#scroll-to-top");if(!button)return;const update=()=>button.classList.toggle("is-visible",window.scrollY>0);update();if(!window.__watchlistScrollToTopBound){window.__watchlistScrollToTopBound=true;window.addEventListener("scroll",()=>{const el=document.querySelector("#scroll-to-top");if(el)el.classList.toggle("is-visible",window.scrollY>0)},{passive:true})}}
let addMovieSearchTimer=null;let addMovieSearchRequest=0;
function bindLiveInputs(){let s=document.querySelector("#search");if(s)s.addEventListener("input",e=>{state.search=e.target.value;resetMoviePages();savePersistentFilterState();updateListOnly()});let r=document.querySelector("#sizeRange");if(r)r.addEventListener("input",e=>{if(!isMobileView()){setPosterSize(e.target.value);return}const n=Math.max(1,Math.min(4,Math.round(Number(e.target.value)||1)));state.mobilePosterSize=n;try{localStorage.setItem("watchlist-mobile-poster-size",String(n))}catch(error){}document.querySelectorAll(".grid").forEach(g=>g.style.setProperty("--grid-cols-m",MOBILE_GRID_COLS[n-1]));bindVhsTilt()});let a=document.querySelector("#addMovieSearch");if(a)a.addEventListener("input",e=>{state.addMovieQuery=e.target.value;clearTimeout(addMovieSearchTimer);const query=e.target.value.trim();if(!query){state.addMovieResults=[];state.addMovieError="";document.querySelector("#addMovieResults").innerHTML=addMovieResults();return}addMovieSearchTimer=setTimeout(()=>searchAddMovies(query),300)})}
function updateListOnly(){let main=document.querySelector("main.content");if(!main)return;let active=document.activeElement===document.querySelector("#search");let pos=document.querySelector("#search")?.selectionStart;const page=state.nav==="history"?history():state.nav==="watchlist"?watchlist():null;if(page===null){render();return}main.innerHTML=page;bindLiveInputs();bindVhsTilt();let s=document.querySelector("#search");if(active&&s){s.focus();s.setSelectionRange(pos,pos)}}
function bindVhsTilt(){
  const records=[];
  document.querySelectorAll("[data-vhs]").forEach(card=>{
    const stage=card.querySelector(".vhs-stage"),inner=card.querySelector(".vhs-inner");
    if(!stage||!inner)return;
    const r=stage.getBoundingClientRect();
    inner.style.setProperty("--box-width",r.width+"px");
    inner.style.setProperty("--box-height",r.height+"px");
    records.push({stage,rect:r});
  });
  (window.__vhsCleanup||[]).forEach(fn=>fn());
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  const refresh=()=>records.forEach(rec=>{if(rec.stage.isConnected)rec.rect=rec.stage.getBoundingClientRect()});
  const apply=(rec,cx,cy,touch)=>{
    const r=rec.rect;
    if(!rec.stage.isConnected||!r.width||!r.height)return;
    const kY=touch?40:14,mY=touch?35:20,kX=touch?20:10,mX=touch?14:10;
    const x=(cx-r.left)/r.width-.5,y=(cy-r.top)/r.height-.5,tiltY=clamp(x*kY,-mY,mY);
    rec.stage.style.setProperty("--tilt-x",clamp(-y*kX,-mX,mX).toFixed(2)+"deg");
    rec.stage.style.setProperty("--tilt-y",tiltY.toFixed(2)+"deg");
    rec.stage.style.setProperty("--sticker-shine",(tiltY/mY*45).toFixed(2)+"%");
        // faked gloss: strongest when the pointer is up and to the left of the cover's center
    const dx=x+.4,dy=y+.4,g=Math.exp(-(dx*dx+dy*dy)/.18),gi=clamp((g-.12)/.88,0,1);
    if(gi>.004||rec.gloss>.004){ // skip the work for covers with no shine
      const hx=clamp(50-dx*110,-40,140),hy=clamp(50-dy*110,-40,140);
      const s=(((hx-50)/100*565*.9063+(hy-50)/100*1000*.4226)/935+.5)*100; // streak position along its 115° axis
      const st=rec.stage.style;
      st.setProperty("--gloss-i",gi.toFixed(3));
      st.setProperty("--gloss-x",hx.toFixed(1)+"%");
      st.setProperty("--gloss-y",hy.toFixed(1)+"%");
      st.setProperty("--gloss-s",s.toFixed(1)+"%");
    }
    rec.gloss=gi;
  };
  const reset=rec=>{
    if(!rec.stage.isConnected)return;
    rec.stage.style.setProperty("--tilt-x","0deg");
    rec.stage.style.setProperty("--tilt-y","0deg");
    rec.stage.style.setProperty("--sticker-shine","0%");
    rec.gloss=0;rec.stage.style.setProperty("--gloss-i","0");
  };
  let frame=0,lastX=0,lastY=0,touchRec=null;
  const onDown=e=>{
    if(e.pointerType!=="touch")return;
    refresh();
    touchRec=records.find(rec=>rec.stage.contains(e.target))||null;
    if(touchRec){lastX=e.clientX;lastY=e.clientY;apply(touchRec,lastX,lastY,true)}
  };
  const onMove=e=>{
    lastX=e.clientX;lastY=e.clientY;
    if(e.pointerType==="touch"){
      if(!touchRec||frame)return;
      frame=requestAnimationFrame(()=>{frame=0;if(touchRec)apply(touchRec,lastX,lastY,true)});
      return;
    }
    if(frame)return;
    frame=requestAnimationFrame(()=>{frame=0;records.forEach(rec=>apply(rec,lastX,lastY,false))});
  };
  const onUp=e=>{
    if(e.pointerType!=="touch"||!touchRec)return;
    const rec=touchRec;touchRec=null;
    if(frame){cancelAnimationFrame(frame);frame=0}
    reset(rec);                       // CSS transition eases it back to facing forward
  };
  const onLeave=()=>{if(frame){cancelAnimationFrame(frame);frame=0}records.forEach(reset)};
  const onCtx=e=>{if(window.matchMedia("(pointer:coarse)").matches&&e.target.closest&&e.target.closest(".vhs-stage"))e.preventDefault()};
  const listeners=[["pointerdown",onDown],["pointermove",onMove],["pointerup",onUp],["pointercancel",onUp],["pointerleave",onLeave],["scroll",refresh],["resize",refresh]];
  listeners.forEach(([type,fn])=>window.addEventListener(type,fn,{passive:true}));
  window.addEventListener("contextmenu",onCtx);
  window.__vhsCleanup=[()=>{listeners.forEach(([type,fn])=>window.removeEventListener(type,fn));window.removeEventListener("contextmenu",onCtx)}];
}
window.toggleCase=(e,el)=>{
  if(!el||e.target.closest("button,input"))return;
  if(el.classList.contains("gradient-editing"))return;
  el.classList.toggle("flipped");
  if(el.closest("[data-asset-preview]"))state.assetPreviewFlipped=el.classList.contains("flipped");
};
// Grid cards: top two-thirds flips the case, bottom third opens the details page.
window.gridCaseClick=(e,card,movieId)=>{
  if(e.target.closest("button,input"))return;
  const r=e.currentTarget.getBoundingClientRect();
  const fromTop=(e.clientY-r.top)/r.height;
  if(fromTop>=2/3){
    e.stopPropagation();
    openMovie(movieId);
    return;
  }
  toggleCase(e,card);
};
// Hover cue for the "open details" zone (bottom third of grid covers, mouse only).
if(!window.__gridZoneBound){
  window.__gridZoneBound=true;
  let activeStage=null;
  document.addEventListener("mousemove",e=>{
    const stage=e.target.closest?.(".grid .vhs-stage")||null;
    let inZone=false;
    if(stage){
      const r=stage.getBoundingClientRect();
      inZone=(e.clientY-r.top)/r.height>=2/3;
    }
    const next=inZone?stage:null;
    if(next===activeStage)return;
    activeStage?.classList.remove("open-zone");
    next?.classList.add("open-zone");
    activeStage=next;
  },{passive:true});
}
// Bottom third of a grid cover opens details. Capture phase, so it runs before
// the stage's own onclick (toggleCase) and doesn't depend on caseArticle's markup.
if(!window.__gridZoneClickBound){
  window.__gridZoneClickBound=true;
  document.addEventListener("click",e=>{
    if(e.target.closest("button,input,a"))return;
    const stage=e.target.closest?.(".grid .vhs-stage");
    if(!stage)return;
    const r=stage.getBoundingClientRect();
    if((e.clientY-r.top)/r.height<2/3)return;
    const id=stage.closest("[data-movie-id]")?.dataset.movieId;
    if(!id)return;
    e.stopPropagation();
    e.preventDefault();
    openMovie(id);
  },true);
}
window.openAddMovie=()=>{state.addMovieOpen=true;state.addMovieQuery="";state.addMovieResults=[];state.addMovieSelection=null;state.addMovieError="";state.addMovieLoading=false;render();requestAnimationFrame(()=>document.querySelector("#addMovieSearch")?.focus())};
window.closeAddMovie=()=>{state.addMovieOpen=false;render()};
window.searchAddMovies=async queryArg=>{const input=document.querySelector("#addMovieSearch");const query=(queryArg??input?.value??state.addMovieQuery??"").trim();if(!query)return;state.addMovieQuery=query;state.addMovieLoading=true;state.addMovieError="";state.addMovieResults=[];state.addMovieVisibleCount=8;const request=++addMovieSearchRequest;const results=document.querySelector("#addMovieResults");if(results)results.innerHTML=addMovieResults();try{const data=await TMDB.search(query);if(request!==addMovieSearchRequest)return;state.addMovieResults=data.results||[];state.addMovieVisibleCount=8;const currentInput=document.querySelector("#addMovieSearch");if(currentInput?.value.trim()!==state.addMovieQuery.trim())return;state.addMovieLoading=false;if(results)results.innerHTML=addMovieResults();}catch(error){if(request!==addMovieSearchRequest)return;state.addMovieError=error.message||"TMDB search failed.";state.addMovieLoading=false;if(results)results.innerHTML=addMovieResults();}};
window.loadMoreAddMovies=()=>{state.addMovieVisibleCount=(state.addMovieVisibleCount||8)+8;const results=document.querySelector("#addMovieResults");if(results)results.innerHTML=addMovieResults()};
window.selectAddMovie=async tmdbId=>{state.addMovieLoading=true;state.addMovieError="";render();try{state.addMovieSelection=await TMDB.details(tmdbId);}catch(error){state.addMovieError=error.message||"Could not load that movie.";state.addMovieSelection=null;}finally{state.addMovieLoading=false;render()}};
window.clearAddMovieSelection=()=>{state.addMovieSelection=null;state.addMovieError="";render()};
window.confirmAddMovie=()=>{
  const d=state.addMovieSelection;
  if(!d?.tmdbId)return;
  const identityId=currentProfile?.id||window.WATCHLIST_AUTH_PROFILE?.id||null;
  if(!identityId||currentUser==="Guest"){
    state.addMovieError="Your Discord account could not be identified. Please sign in again.";
    return render();
  }
  const normalizeTitle=s=>String(s||"").trim().toLowerCase().replace(/[^a-z0-9]+/g," ");
  const duplicate=movies.some(m=>m.tmdbId===d.tmdbId||(normalizeTitle(m.title)===normalizeTitle(d.title)&&String(m.year)===String(d.year||"")));
  if(duplicate){state.addMovieError="Already in watchlist";return render()}
  const note=(document.querySelector("#addMovieNote")?.value||"").trim();
  const movie={id:"tmdb-"+d.tmdbId,title:d.title,year:d.year||"",genre:(d.genre||[]).join(" · "),director:(d.director||[]).join(", "),runtime:d.runtime?formatRuntime(d.runtime):"",rating:d.rating||"",score:0,seen:[],voters:[],synopsis:d.synopsis||"",note,warnings:Array.isArray(d.warnings)?d.warnings:[],watched:false,suggestedBy:currentUser,addedBy:currentUser,suggestedById:identityId,addedById:identityId,releaseDate:d.releaseDate||"",tmdbId:d.tmdbId,imdbId:d.imdbId||null,posterPath:d.posterPath||null,textlessPosterPath:d.textlessPosterPath||null,backdropPath:d.backdropPath||null,logoPath:d.logoPath||null,digitalReleaseDate:d.digitalReleaseDate||null,physicalReleaseDate:d.physicalReleaseDate||null,tmdbStreaming:Array.isArray(d.streaming)?d.streaming:[],tmdbStreamingRegion:d.streamingRegion||"US",addedAt:new Date().toISOString(),watchStateUpdatedAt:new Date().toISOString()};
  movies.push(movie);
  removedMovieIds=removedMovieIds.filter(removedId=>removedId!==movie.id);delete removedMovieAt[movie.id];
  try{localStorage.setItem("watchlist-removed-movies",JSON.stringify(removedMovieIds));localStorage.setItem("watchlist-added-movies",JSON.stringify(movies.filter(m=>m.id.startsWith("tmdb-")).map(m=>({...m,score:0}))));}catch(error){}
  // The movie is already painted locally; persist only the new movie and its
  // removal-tombstone cleanup in the background.
  persistSharedPatch({movies:[serializeMovieIdentities(movie)],removedMovieIds:removedMovieIds,removedMovieAt:removedMovieAt});
  state.addMovieOpen=false;state.addMovieSelection=null;state.addMovieError="";render()
};

window.openAssetEditor=async id=>{
  if(!canEditCaseAssets()||state.nav!=="detail"||state.detail!==id)return;
  assetEditorDirty=false;
  state.assetSections={};
  state.assetMovieId=id;state.assetEditorOpen=true;state.assetLoading=true;state.assetError="";render();
  const initialMovie=movies.find(x=>x.id===id);
  try{
    if(!initialMovie?.tmdbId)throw new Error("This movie is not linked to TMDB.");
    let cache={};
    try{cache=JSON.parse(localStorage.getItem("watchlist-tmdb-asset-cache")||"{}")}catch(error){cache={}}
    if(cache[initialMovie.tmdbId]){
      const cachedMovie=movies.find(x=>x.id===id);
      if(cachedMovie)TMDB.apply(cachedMovie,cache[initialMovie.tmdbId]);
      render();
    }
    const data=await TMDB.details(initialMovie.tmdbId);
    // A realtime update may have replaced the movie object while the request was
    // in flight. Always apply the response to the current movie, never the stale
    // object captured before the request.
    const currentMovie=movies.find(x=>x.id===id);
    if(currentMovie){
      const previous={releaseDate:currentMovie.releaseDate||null,year:currentMovie.year,digital:currentMovie.tmdbDigitalReleaseDate||null,physical:currentMovie.tmdbPhysicalReleaseDate||null};
      TMDB.apply(currentMovie,data);
      const changed=(currentMovie.releaseDate||null)!==previous.releaseDate||
        Number(currentMovie.year)!==Number(previous.year)||
        (currentMovie.tmdbDigitalReleaseDate||null)!==previous.digital||
        (currentMovie.tmdbPhysicalReleaseDate||null)!==previous.physical;
      // Detail/asset refreshes are often the freshest TMDB lookup this movie
      // receives. Persist release metadata so a later shared snapshot doesn't
      // restore the stale Upcoming classification.
      if(changed){
        await persistSharedPatch({movies:[{
          id:currentMovie.id,releaseDate:currentMovie.releaseDate||null,year:currentMovie.year||null,
          tmdbDigitalReleaseDate:currentMovie.tmdbDigitalReleaseDate||null,
          tmdbPhysicalReleaseDate:currentMovie.tmdbPhysicalReleaseDate||null
        }]});
      }
    }
    cache[initialMovie.tmdbId]=data;
    try{localStorage.setItem("watchlist-tmdb-asset-cache",JSON.stringify(cache))}catch(error){}
  }catch(error){
    const currentMovie=movies.find(x=>x.id===id);
    if(!currentMovie?.tmdbAssets?.logos?.length&&!currentMovie?.tmdbAssets?.posters?.length&&!currentMovie?.tmdbAssets?.backdrops?.length){
      state.assetError=error.message||"Could not load TMDB artwork.";
    }
  }finally{
    state.assetLoading=false;render()
  }
};
window.closeAssetEditor=()=>{
  const shouldSync=assetEditorDirty;
  const movieId=state.assetMovieId;
  assetEditorDirty=false;
  state.assetEditorOpen=false;state.assetMovieId=null;state.assetLoading=false;
  if(shouldSync)saveCaseAssets(movieId,true);
  render();
};
window.chooseAsset=(type,encodedPath)=>{
  const m=movies.find(x=>x.id===state.assetMovieId);if(!m||!canEditCaseAssets())return;
  const view=preserveArtworkView();
  const wasFlipped=Boolean(state.assetPreviewFlipped);
  const path=decodeURIComponent(encodedPath);
  const a=savedCaseAssets[m.id]||{};
  if(type==="logo")a.frontLogoPath=path;
  else if(type==="detail-logo")a.detailLogoPath=path;
  else if(type==="back-logo")a.backLogoPath=path;
  else if(type==="poster")a.frontImagePath=path;
  else if(type==="backdrop")a.backStillPath=path;
  savedCaseAssets[m.id]=a;assetEditorDirty=true;saveCaseAssets(false);

  const targetFlipped=(type==="backdrop"||type==="back-logo")?true:type==="poster"?false:wasFlipped;
  const shouldAnimateFlip=(type==="poster"||type==="backdrop"||type==="back-logo")&&wasFlipped!==targetFlipped;
  const request=++assetPreviewFlipRequest;

  // When changing to the opposite side, render the preview on its current side
  // first so the existing 3D transition can animate from that side to the target.
  state.assetPreviewFlipped=shouldAnimateFlip?wasFlipped:targetFlipped;
  render();
  restoreArtworkView(view);

  if(shouldAnimateFlip){
    requestAnimationFrame(()=>{
      if(request!==assetPreviewFlipRequest)return;
      const preview=document.querySelector("[data-asset-preview]");
      const inner=preview?.querySelector(".vhs-inner");
      if(!preview||!inner)return;
      state.assetPreviewFlipped=targetFlipped;
      void inner.offsetWidth;
      requestAnimationFrame(()=>{
        if(request!==assetPreviewFlipRequest)return;
        preview.classList.toggle("flipped",targetFlipped);
      });
    });
  }
};
window.toggleAssetLogo=(button)=>{
  const m=movies.find(x=>x.id===state.assetMovieId);if(!m||!canEditCaseAssets())return;
  const a=savedCaseAssets[m.id]||{};
  const visible=a.frontLogoVisible!==false;
  const next=!visible;
  a.frontLogoVisible=next;
  savedCaseAssets[m.id]=a;
  assetEditorDirty=true;
  saveCaseAssets(false);
  const live=document.querySelector("[data-asset-preview] .vhs-inner");
  const logo=live?.querySelector(".vhs-front-logo");
  if(logo)logo.classList.toggle("asset-logo-hidden",!next);
  if(button)button.classList.toggle("on",next);
};

window.setNav=x=>{if(!["watchlist","history","people","settings"].includes(x))return;savePersistentFilterState(state.nav);state.watchlistPage=1;state.historyPage=1;state.nav=x;state.detail=null;loadPersistentFilterState();state.showFilters=hasAppliedFilters(x);const target=routeUrl(x,null);if(window.location.pathname+window.location.search!==target)window.history.pushState(null,document.title,target);render();};window.setView=x=>{state.view=x==="grid"?"grid":"list";try{localStorage.setItem("watchlist-view",state.view)}catch(error){}render()};window.toggleFilters=()=>{state.showFilters=!state.showFilters;render()};window.setFilter=x=>{resetMoviePages();state.filter=x;render()};window.setPosterSize=x=>{state.posterSize=Math.max(1,Math.min(4,Math.round(Number(x)||1)));saveUserSettings();render()};window.toggleSetting=k=>{state[k]=!state[k];if(displaySettingKeys.includes(k)){try{const saved={};displaySettingKeys.forEach(key=>saved[key]=Boolean(state[key]));localStorage.setItem("watchlist-display-settings",JSON.stringify(saved))}catch(error){}saveUserSettings()}render();if(k==="showRatings"&&state[k]&&state.nav==="detail"){const movie=movies.find(x=>x.id===state.detail);if(movie)loadExternalRatings(movie)}};window.toggleDetailSection=k=>{state.detailSections[k]=!state.detailSections[k];render()};async function loadExternalRatings(movie){if(!state.showRatings||movie.ratingsLoaded||movie.ratingsLoading||movie.ratingsError)return;movie.ratingsLoading=true;movie.ratingsError=false;try{if(!movie.imdbId&&movie.tmdbId){const details=await TMDB.details(movie.tmdbId);TMDB.apply(movie,details)}if(!movie.imdbId)throw new Error("No IMDb ID");const endpoint=window.WATCHLIST_OMDB_ENDPOINT||(location.hostname.endsWith("github.io")?"https://the-watchlist-two.vercel.app/api/omdb":"/api/omdb");const url=new URL(endpoint,window.location.origin);url.searchParams.set("imdbID",movie.imdbId);const response=await fetch(url);const data=await response.json().catch(()=>({}));if(!response.ok||data.error)throw new Error("Ratings unavailable");movie.imdbRating=data.imdbRating&&data.imdbRating!=="N/A"?data.imdbRating:null;movie.rottenTomatoesRating=data.rottenTomatoesRating&&data.rottenTomatoesRating!=="N/A"?data.rottenTomatoesRating:null;movie.ratingsLoaded=true;movie.ratingsLoading=false;
persistSharedPatch({movies:[{id:movie.id,imdbRating:movie.imdbRating,rottenTomatoesRating:movie.rottenTomatoesRating}]});}catch(error){movie.ratingsError=true;}finally{movie.ratingsLoading=false;if(state.nav==="detail"&&state.detail===movie.id)render()}}
window.openMovie=id=>{const movie=movies.find(x=>String(x.id)===String(id));if(!movie)return;navigateRoute("detail",movie.id);window.scrollTo(0,0)};window.togglePerson=p=>{
const card=document.querySelector('[data-person="'+p+'"]');if(!card)return;const old=card.querySelector(".person-details");if(old){old.remove();return}
// "Interested in watching" only covers movies still on the watchlist; once a
// movie is marked watched it moves to History and drops off this list.
const interests=movies.filter(m=>{if(m.watched)return false;const v=personVote(m,p);return Boolean(v)&&v!=="no"}).sort((a,b)=>{const rank={must:4,interested:3,watch:2};const av=rank[personVote(a,p)]||0;const bv=rank[personVote(b,p)]||0;return (bv-av)||String(a.title||"").localeCompare(String(b.title||""));});
const watched=movies.filter(m=>(m.watchedBy||[]).includes(p));
const together=p===currentUser?[]:movies.filter(m=>(m.watchedBy||[]).includes(p)&&(m.watchedBy||[]).includes(currentUser));
const reviewed=movies.filter(m=>(movieReviews[m.id]||{})[p]);
const suggested=movies.filter(m=>m.suggestedBy===p||m.addedBy===p);
const row=(m,label,cls,showWatchers=false)=>'<button type="button" class="person-movie" onclick="event.stopPropagation();openMovie(this.dataset.id)" data-id="'+m.id+'"><span>'+m.title+'</span>'+(label?'<span class="'+cls+'">'+label+'</span>':"")+(showWatchers?stack((m.watchedBy||[]).map(n=>[n,"watched","Watched"])):"")+'</button>';
const section=(title,items,empty,cls)=>'<div><div class="person-section-label">'+title+' ('+items.length+')</div><div class="person-movies">'+(items.join("")||'<div class="person-empty">'+empty+'</div>')+'</div></div>';
const details=document.createElement("div");details.className="person-details";
details.innerHTML=section("INTERESTED IN WATCHING",interests.map(m=>{const vote=personVote(m,p);const label=({must:"Must Watch",interested:"Interested",watch:"I’d Watch",no:"Not Interested"})[vote]||"No response";return row(m,label,"person-interest "+personVoteColor(vote))}),"No interest responses yet.")+section("MOVIES WATCHED",watched.map(m=>row(m,"","",true)),"No watched movies recorded.")+(p===currentUser?"":section("WATCHED WITH YOU",together.map(m=>row(m,"","",true)),"No movies recorded as watched together."))+section("REVIEWS",reviewed.map(m=>{const review=movieReviews[m.id][p]||{};const stars=review.rating?peopleRatingStars(review.rating):"";const quote=review.review?'<span class="people-review-quote"><span class="people-review-open">“</span><span class="people-review-quote-text">'+escapeHtml(review.review)+'</span><span class="people-review-close">”</span></span>':"Review posted";const content='<span class="people-review-content">'+(review.rating?'<span class="people-review-score">'+stars+'</span><span class="people-review-copy">'+(review.review?'<em>'+quote+'</em>':quote)+'</span>':(review.review?'<em>'+quote+'</em>':quote))+'</span>';return row(m,content,"person-seen")}),"No reviews yet.")+section("SUGGESTED",suggested.map(m=>row(m,"","")),"No suggestions yet.");
card.appendChild(details)};
window.previewYearRange=(which,input)=>{const years=movies.map(m=>Number(m.year)).filter(y=>Number.isFinite(y)&&y>0),min=years.length?Math.min(...years):1888,max=years.length?Math.max(...years):new Date().getFullYear();const fromEl=document.querySelector(".dual-range input[aria-label=\"From year\"]"),toEl=document.querySelector(".dual-range input[aria-label=\"To year\"]");let from=Number(fromEl?.value)||min,to=Number(toEl?.value)||max,n=Math.max(min,Math.min(max,Number(input.value)));if(which==="from"){n=Math.min(n,to);input.value=n;from=n}else{n=Math.max(n,from);input.value=n;to=n}const fl=document.getElementById("year-from-label"),tl=document.getElementById("year-to-label");if(fl)fl.textContent=from;if(tl)tl.textContent=to;const p1=(from-min)/(max-min||1)*100,p2=(to-min)/(max-min||1)*100,track=document.querySelector(".dual-range");if(track)track.style.setProperty("--range-fill",`linear-gradient(to right,#555b65 0%,#555b65 ${p1}%,#aeb4be ${p1}%,#aeb4be ${p2}%,#555b65 ${p2}%,#555b65 100%)`)};window.setYear=(which,value)=>{resetMoviePages();const years=movies.map(m=>Number(m.year)).filter(y=>Number.isFinite(y)&&y>0),min=years.length?Math.min(...years):1888,max=years.length?Math.max(...years):new Date().getFullYear();let n=Math.max(min,Math.min(max,Number(value)));if(which==="from"){const upper=Number(state.yearTo)||max;n=Math.min(n,upper);state.yearFrom=String(n)}else{const lower=Number(state.yearFrom)||min;n=Math.max(n,lower);state.yearTo=String(n)}savePersistentFilterState();render()};window.toggleInterestUser=(p,on)=>{resetMoviePages();state.interestUsers=on?[...new Set([...state.interestUsers,p])]:state.interestUsers.filter(x=>x!==p);savePersistentFilterState();render()};window.setInterestLevel=x=>{resetMoviePages();state.interestLevel=x;savePersistentFilterState();render()};
window.setSeenMode=x=>{resetMoviePages();state.seenMode=x;savePersistentFilterState();render()};
window.toggleSeenUser=(p,on)=>{resetMoviePages();state.seenUsers=on?[...new Set([...(state.seenUsers||[]),p])]: (state.seenUsers||[]).filter(x=>x!==p);savePersistentFilterState();render()};
window.setRewatchStatus=x=>{resetMoviePages();state.rewatchStatus=x;savePersistentFilterState();render()};
window.clearOneFilter=key=>{resetMoviePages();if(key==="yearFrom"||key==="yearTo"){state.yearFrom="";state.yearTo=""}else if(key==="interestUsers"||key==="interestLevel"){state.interestUsers=[];state.interestLevel=""}else if(key==="seenUsers"){state.seenUsers=[];state.seenMode="seen"}else if(key==="seenMode"){state.seenMode="seen"}else if(key==="genreFilters"||key==="genreExclude"){state.genreFilters=[];state.genreExclude=[];state.genreMode="any"}else if(key==="suggestedBy"||key==="suggestedByExclude"){state.suggestedBy=[];state.suggestedByExclude=[]}else state[key]=Array.isArray(state[key])?[]:"";const owner={genre:"genre",genreFilters:"genre",yearFrom:"year",yearTo:"year",suggestedBy:"suggested",interestUsers:"interest",interestLevel:"interest",seenUsers:"seen",seenMode:"seen",rewatchStatus:"rewatch"}[key];if(owner){const el=document.querySelector('[data-filter-id="'+owner+'"]');if(el)el.open=false}savePersistentFilterState();render()};
window.closeFilterDropdowns=()=>document.querySelectorAll(".filter-dropdown[open]").forEach(el=>el.open=false);if(!window.__filterOutsideBound){document.addEventListener("click",e=>{if(!e.target.closest(".filter-dropdown"))window.closeFilterDropdowns()});window.__filterOutsideBound=true;}if(!window.__filterSwitchBound){document.addEventListener("click",e=>{const summary=e.target.closest(".filter-dropdown>summary");if(!summary)return;const dropdown=summary.parentElement;const topControl=dropdown.closest(".filter-control");if(!topControl)return;document.querySelectorAll(".filter-dropdown[open]").forEach(other=>{if(other===dropdown)return;const otherTopControl=other.closest(".filter-control");if(otherTopControl&&otherTopControl!==topControl)other.open=false;});});window.__filterSwitchBound=true;}
window.clearAllFilters=()=>{resetMoviePages();state.genreFilters=[];state.genreExclude=[];state.genreMode="any";state.yearFrom="";state.yearTo="";state.interestUsers=[];state.interestLevel="";state.seenMode="seen";state.seenUsers=[];state.rewatchStatus="";state.suggestedBy=[];state.suggestedByExclude=[];state.filter="all";state.search="";savePersistentFilterState();render()};
window.resetAdvancedFilters=window.clearAllFilters;
window.vote=async(id,k)=>{if(currentUser==="Guest")return;const old=state.votes[id];if(old===k)k=null;const before=new Map([...document.querySelectorAll("[data-movie-id]")].map(el=>[el.dataset.movieId,el.getBoundingClientRect()]));const m=movies.find(x=>x.id===id);if(!m)return;if(k===null){delete state.votes[id];m.voterResponses={...(m.voterResponses||{})};delete m.voterResponses[currentUser]}else{state.votes[id]=k;m.voterResponses={...(m.voterResponses||{}),[currentUser]:k};}const voteAccountKey=currentProfile?.id||identityIdForName(currentUser)||userKey(currentUser);const persistedVotes={...state.votes};if(k===null)delete persistedVotes[id];votesByUser[voteAccountKey]={id:currentProfile?.id||identityIdForName(currentUser)||null,name:currentUser,avatar:currentAvatar(),votes:persistedVotes};m.score=calculateMovieScore(m);try{localStorage.setItem("watchlist-votes-by-user",JSON.stringify(votesByUser));localStorage.setItem("watchlist-votes",JSON.stringify(state.votes));localStorage.setItem("watchlist-added-movies",JSON.stringify(movies.filter(x=>x.id.startsWith("tmdb-")).map(x=>({...x,score:0}))))}catch(error){}

// Render and animate immediately. Persistence is queued in the background so a
// slow Supabase round trip never blocks the interaction or ranking update.
render();requestAnimationFrame(()=>{document.querySelectorAll("[data-movie-id]").forEach(el=>{const first=before.get(el.dataset.movieId);if(!first)return;const last=el.getBoundingClientRect();const dx=first.left-last.left,dy=first.top-last.top;if(Math.abs(dx)+Math.abs(dy)>1){el.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:"translate(0,0)"}],{duration:420,easing:"cubic-bezier(.2,.75,.2,1)"})}})});
persistSharedPatch({
  votesByUser:{[currentProfile?.id||identityIdForName(currentUser)||userKey(currentUser)]:votesByUser[currentProfile?.id||identityIdForName(currentUser)||userKey(currentUser)]},
  movies:[{id:m.id,voterResponses:{[currentUser]:k}}]
});};
window.toggleSeen=async id=>{
  if(currentUser==="Guest"||!currentProfile?.id)return;
  const m=movies.find(x=>x.id===id);
  if(!m)return;
  const userId=currentProfile.id;
  const wasSeen=Boolean(globalSeenByUser[userId]?.[id]);
  const nextSeen=!wasSeen;
  pendingSeenMovies.add(id);
  globalSeenByUser[userId]={...(globalSeenByUser[userId]||{})};
  if(nextSeen)globalSeenByUser[userId][id]=true;else delete globalSeenByUser[userId][id];
  m.seen=Object.keys(globalSeenByUser).filter(uid=>globalSeenByUser[uid]?.[id]).map(uid=>identityDisplayName(uid,userProfiles,votesByUser));
  savedSeenStatus[id]=m.seen;
  render();
  try{
    await setSeenForAccount(userId,id,nextSeen);
    loadGlobalSeen().then(()=>{
      pendingSeenMovies.delete(id);
      savedSeenStatus[id]=Object.keys(globalSeenByUser).filter(uid=>globalSeenByUser[uid]?.[id]).map(uid=>identityDisplayName(uid,userProfiles,votesByUser));
      render()
    });
  }catch(error){
    if(nextSeen)delete globalSeenByUser[userId][id];else globalSeenByUser[userId][id]=true;
    m.seen=Object.keys(globalSeenByUser).filter(uid=>globalSeenByUser[uid]?.[id]).map(uid=>identityDisplayName(uid,userProfiles,votesByUser));
    savedSeenStatus[id]=m.seen;
    pendingSeenMovies.delete(id);
    render();
    console.warn("Could not save seen state:",error.message||error);
  }
};
const WATCH_SCHEDULER_ENABLED=false; // Keep the scheduler code available, but disable it until redesigned.
let watchScheduleDraft={movieId:"",date:"",time:"",note:""};
let watchNoteOpen=false;
let watchVoiceChannels=[];
let watchVoiceChannelsLoading=false;
let watchVoiceChannelsGuild="";
let watchVoiceChannelsError="";
let watchVoiceChannelOpen=false;
let watchVoiceChannelSelected="";

async function loadWatchVoiceChannels(){
  if(!WATCH_SCHEDULER_ENABLED)return;
  const guildId=activeServer?.guild_id;
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(!guildId||!client||watchVoiceChannelsLoading)return;
  if(watchVoiceChannelsGuild===String(guildId))return;
  watchVoiceChannelsLoading=true;
  watchVoiceChannelsError="";
  render();
  try{
    const {data,error}=await client.functions.invoke("discord-watch-scheduler",{body:{action:"list_voice_channels",guildId:String(guildId)}});
    if(error)throw error;
    if(data?.ok===false)throw new Error(data.error||"Could not load voice channels.");
    watchVoiceChannels=Array.isArray(data?.channels)?data.channels:[];
    watchVoiceChannelsGuild=String(guildId);
  }catch(error){
    watchVoiceChannelsError=error?.message||String(error);
    console.warn("Could not load Discord voice channels:",watchVoiceChannelsError);
  }finally{
    watchVoiceChannelsLoading=false;
    render();
  }
}

function watchVoiceChannelPicker(){
  const selected=watchVoiceChannels.find(ch=>String(ch.id)===String(watchVoiceChannelSelected||""));
  const label=selected?.name||"Choose a voice channel…";
  let menu="";
  if(watchVoiceChannelOpen){
    if(watchVoiceChannelsLoading){
      menu='<div class="watch-voice-option muted">Loading voice channels…</div>';
    }else if(watchVoiceChannelsError){
      menu='<div class="watch-voice-option muted">'+escapeHtml(watchVoiceChannelsError)+'</div><button type="button" class="watch-voice-option" onclick="loadWatchVoiceChannels()">Try again</button>';
    }else if(!watchVoiceChannels.length){
      menu='<div class="watch-voice-option muted">No public voice channels available</div>';
    }else{
      menu=watchVoiceChannels.map(ch=>'<button type="button" class="watch-voice-option '+(String(ch.id)===String(watchVoiceChannelSelected||"")?"selected":"")+'" data-watch-voice-id="'+escapeHtml(String(ch.id))+'">'+escapeHtml(ch.name)+'</button>').join("");
    }
  }
  return '<div class="watch-voice-picker">'+
    '<button type="button" class="watch-voice-trigger" onclick="toggleWatchVoiceChannelPicker(event)" aria-haspopup="listbox" aria-expanded="'+(watchVoiceChannelOpen?"true":"false")+'"><span>'+escapeHtml(label)+'</span><span aria-hidden="true">⌄</span></button>'+
    (watchVoiceChannelOpen?'<div class="watch-voice-menu" role="listbox" onclick="handleWatchVoiceChannelMenu(event)">'+menu+'</div>':'')+
    '</div><input id="watchVoiceChannel" type="hidden" value="'+escapeHtml(watchVoiceChannelSelected||"")+'">';
}

window.toggleWatchVoiceChannelPicker=async event=>{
  event?.preventDefault?.();
  watchVoiceChannelOpen=!watchVoiceChannelOpen;
  if(watchVoiceChannelOpen&&!watchVoiceChannelsGuild&&activeServer?.guild_id){
    render();
    await loadWatchVoiceChannels();
    return;
  }
  render();
};

window.handleWatchVoiceChannelMenu=event=>{
  const button=event.target?.closest?.("[data-watch-voice-id]");
  if(!button)return;
  const id=button.getAttribute("data-watch-voice-id");
  const channel=watchVoiceChannels.find(ch=>String(ch.id)===String(id));
  if(!channel)return;
  watchVoiceChannelSelected=String(channel.id);
  watchVoiceChannelOpen=false;
  render();
};

function watchScheduleMarkup(m){
  if(!WATCH_SCHEDULER_ENABLED)return "";
  const schedule=m.watchSchedule&&m.watchSchedule.scheduledAt?m.watchSchedule:null;
  const canSchedule=!!currentProfile?.id&&!m.watched;
  if(schedule&&schedule.voiceChannelId)watchVoiceChannelSelected=String(schedule.voiceChannelId);
  if(watchScheduleDraft.movieId!==String(m.id)){
    watchScheduleDraft={movieId:String(m.id),date:"",time:"",note:""};
  }
  return '<section class="watch-schedule-section"><div class="watch-schedule-head"><div><div class="eyebrow">WATCH DATE</div><h3>'+ (schedule?'Scheduled watch':'Schedule a watch') +'</h3></div>'+ (schedule?'<span class="watch-schedule-badge">Scheduled</span>':'') +'</div>'+
    (schedule?'<p class="watch-schedule-time"><strong>'+escapeHtml(formatWatchSchedule(schedule.scheduledAt))+'</strong><span>'+ (schedule.voiceChannelName?'Discord will announce this in <strong>'+escapeHtml(schedule.voiceChannelName)+'</strong> when the time arrives.':'Discord will announce this when the time arrives.')+'</span></p>' :
      (canSchedule?'<div class="watch-schedule-form"><label>Date<input id="watchDate" type="date" min="'+(()=>{const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)})()+'" value="'+escapeHtml(watchScheduleDraft.date)+'" oninput="watchScheduleDraft.date=this.value"></label><label>Time<input id="watchTime" type="time" value="'+escapeHtml(watchScheduleDraft.time)+'" oninput="watchScheduleDraft.time=this.value"></label><label>Voice channel'+watchVoiceChannelPicker()+'</label><div class="watch-note-control">'+(watchScheduleDraft.note?'<span class="watch-note-added">Note added</span>':'')+'<button type="button" class="ghost" onclick="openWatchNote(event)">'+(watchScheduleDraft.note?'Edit note':'Add note')+'</button></div><button class="primary watch-schedule-submit" onclick="scheduleMovieWatch(\''+m.id+'\')">Schedule watch</button></div>':'<p class="muted">Sign in to schedule a watch date.</p>')) +
    (schedule&&canSchedule?'<div class="watch-schedule-actions"><button class="ghost" onclick="clearMovieWatchSchedule(\''+m.id+'\')">Clear watch date</button></div>':'')+'</section>';
}
function watchNoteModal(){
  if(!watchNoteOpen)return "";
  const movie=movies.find(x=>String(x.id)===String(watchScheduleDraft.movieId));
  const movieLabel=(movie?.title||"Movie")+(movie?.year?" ("+movie.year+")":"");
  return '<div class="modal-backdrop open" onclick="if(event.target===this)closeWatchNote()"><section class="add-modal watch-note-modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">WATCH ANNOUNCEMENT</div><h2>Add a note</h2></div><button class="modal-close" onclick="closeWatchNote()" aria-label="Close">×</button></div><div class="watch-note-preview"><strong>'+escapeHtml(movieLabel)+'</strong> <input id="watchNoteInput" class="watch-note-inline-input" type="text" maxlength="100" value="'+escapeHtml(watchScheduleDraft.note)+'" placeholder="is starting now!" autofocus></div><p class="muted">Your note replaces “is starting now!” Maximum 100 characters.</p><div class="add-form-actions"><button class="ghost" onclick="closeWatchNote()">Cancel</button><button class="primary" onclick="saveWatchNote()">Save note</button></div></section></div>';
}
window.openWatchNote=event=>{event?.preventDefault?.();watchNoteOpen=true;render();};
window.closeWatchNote=()=>{watchNoteOpen=false;render();};
window.saveWatchNote=()=>{const input=document.querySelector("#watchNoteInput");const value=(input?.value||"").trim();watchScheduleDraft.note=value.slice(0,100);watchNoteOpen=false;render();};
window.scheduleMovieWatch=async(id)=>{
  if(!WATCH_SCHEDULER_ENABLED)return;
  const m=movies.find(x=>x.id===id);if(!m||!currentProfile?.id)return;
  const date=watchScheduleDraft.date||document.querySelector("#watchDate")?.value,time=watchScheduleDraft.time||document.querySelector("#watchTime")?.value,voiceChannelId=document.querySelector("#watchVoiceChannel")?.value,note=(watchScheduleDraft.note||"").trim();
  if(!date||!time){alert("Choose a date and time first.");return}
  if(!voiceChannelId){alert("Choose a voice channel.");return}
  const voiceChannel=watchVoiceChannels.find(ch=>String(ch.id)===String(voiceChannelId));
  if(!voiceChannel){alert("Choose a valid public voice channel.");return}
  const iso=new Date(date+"T"+time).toISOString();
  const watchlistUrl=new URL(routeUrl("detail",m.id),window.location.origin).href;
  if(new Date(iso)<=new Date()){alert("Choose a future date and time.");return}
  m.watchSchedule={scheduledAt:iso,scheduledById:currentProfile.id,scheduledBy:currentUser,voiceChannelId:String(voiceChannel.id),voiceChannelName:voiceChannel.name,note:note.slice(0,100),watchlistUrl,scheduledAnnouncementAt:null,announcedAt:null};
  await persistSharedPatch({movies:[{id:m.id,watchSchedule:m.watchSchedule}]});
  render();
  const client=window.WATCHLIST_SUPABASE_CLIENT;
  if(client&&activeServer?.guild_id){
    const {error}=await client.functions.invoke("discord-watch-scheduler",{body:{action:"scheduled_announcement",sharedId:"server:"+activeServer.guild_id,movieId:String(m.id)}});
    if(error)console.warn("Could not send scheduled watch announcement:",error.message||error)
  }
};
window.clearMovieWatchSchedule=(id)=>{if(!WATCH_SCHEDULER_ENABLED)return;const m=movies.find(x=>x.id===id);if(!m)return;m.watchSchedule=null;persistSharedPatch({movies:[{id:m.id,watchSchedule:null}]});render()};
window.openAttendance=id=>{
  const m=movies.find(x=>x.id===id);if(!m)return;
  state.attendanceMovieId=id;
  state.attendanceSelected=[...(watchedAttendance[id]||m.watchedBy||[])];
  state.attendanceOpen=true;render();
};
window.closeAttendance=()=>{state.attendanceOpen=false;state.attendanceMovieId=null;state.attendanceSelected=[];render()};
window.toggleAttendanceUser=(event,name)=>{
  event?.preventDefault?.();
  const selected=state.attendanceSelected;
  const idx=selected.findIndex(value=>userKey(value)===userKey(name));
  if(idx>=0)selected.splice(idx,1);else selected.push(name);
  render();
};
window.confirmAttendance=async()=>{
  const id=state.attendanceMovieId,m=movies.find(x=>x.id===id);
  if(!m||!currentProfile?.id)return;
  const attendees=[...state.attendanceSelected];
  const ids=[...new Set(attendees.map(name=>identityIdForName(name)).filter(Boolean))];
  if(!ids.length){alert("Select at least one group member.");return}

  // Commit the visible result optimistically. The database operations happen
  // underneath it, so "Mark watched" never feels like a blocking save.
  const previous={watched:Boolean(m.watched),watchedBy:[...(m.watchedBy||[])],setToRewatch:Boolean(m.setToRewatch),watchStateUpdatedAt:m.watchStateUpdatedAt||null,attendance:[...(watchedAttendance[id]||[])],wasListed:watchedMovies.includes(id)};
  const watchStateUpdatedAt=new Date().toISOString();
  watchedAttendance[id]=attendees;
  if(!watchedMovies.includes(id))watchedMovies.push(id);
  m.watched=true;m.watchedBy=attendees;m.setToRewatch=false;m.watchStateUpdatedAt=watchStateUpdatedAt;
  state.attendanceOpen=false;state.attendanceMovieId=null;state.attendanceSelected=[];
  try{
    localStorage.setItem("watchlist-watched-movies",JSON.stringify(watchedMovies));
    localStorage.setItem("watchlist-watched-attendance",JSON.stringify(watchedAttendance));
  }catch(error){}
  render();

  const client=window.WATCHLIST_SUPABASE_CLIENT;
  try{
    if(!client)throw new Error("Supabase client unavailable");
    const {error:groupError}=await client.rpc("watchlist_set_group_seen",{p_movie_id:String(id),p_user_ids:ids});
    if(groupError)throw groupError;
    persistSharedPatch({movies:[{id,watched:true,watchedBy:attendees,setToRewatch:false,watchStateUpdatedAt}],watchedMovies:[...watchedMovies],watchedAttendance:serializeAttendance(watchedAttendance)});
    loadGlobalSeen().then(()=>render());
  }catch(error){
    m.watched=previous.watched;m.watchedBy=previous.watchedBy;m.setToRewatch=previous.setToRewatch;m.watchStateUpdatedAt=previous.watchStateUpdatedAt;
    watchedAttendance[id]=previous.attendance;
    if(!previous.wasListed)watchedMovies=watchedMovies.filter(x=>x!==id);
    try{
      localStorage.setItem("watchlist-watched-movies",JSON.stringify(watchedMovies));
      localStorage.setItem("watchlist-watched-attendance",JSON.stringify(watchedAttendance));
    }catch(ignore){}
    render();
    console.warn("Could not save group watch:",error.message||error);
  }
};
window.markWatchedTogether=(id,undo)=>{if(undo)return;openAttendance(id)};
window.watchAgain=id=>{const m=movies.find(x=>x.id===id);if(!m)return;m.setToRewatch=true;m.watched=false;m.watchedBy=[];m.watchStateUpdatedAt=new Date().toISOString();watchedMovies=watchedMovies.filter(x=>x!==id);try{localStorage.setItem("watchlist-watched-movies",JSON.stringify(watchedMovies));localStorage.setItem("watchlist-watched-attendance",JSON.stringify(Object.fromEntries(movies.filter(x=>x.watched).map(x=>[x.id,x.watchedBy||[]]))));}catch(error){}persistSharedPatch({movies:[{id:m.id,watched:false,watchedBy:[],setToRewatch:true,watchStateUpdatedAt:m.watchStateUpdatedAt}]});state.nav="watchlist";state.detail=null;render()};
window.editWatchedBy=id=>{const m=movies.find(x=>x.id===id);if(!m)return;openAttendance(id)};
window.setReviewRating=(event,index)=>{const button=event.currentTarget;const rect=button.getBoundingClientRect();const value=index+(event.clientX-rect.left<rect.width/2?.5:1);const section=document.querySelector(".review-section");if(section)section.dataset.rating=value;document.querySelectorAll(".review-form .rating-star .star-gradient").forEach((el,i)=>{const fill=Math.round(Math.max(0,Math.min(1,value-i))*2)/2;el.style.setProperty("--star-fill",fill*100+"%")});};
window.editSuggestionNote=id=>{
  const m=movies.find(x=>x.id===id);if(!m)return;
  const ownerId=m.suggestedById||m.addedById;
  if(ownerId?ownerId!==currentProfile?.id:(m.suggestedBy||m.addedBy)!==currentUser)return;
  state.noteEditorMovieId=id;state.noteEditorOpen=true;render()
};
function suggestionNoteEditorModal(){if(!state.noteEditorOpen)return "";const m=movies.find(x=>x.id===state.noteEditorMovieId);if(!m)return "";return '<div class="modal-backdrop open note-editor-backdrop" onclick="if(event.target===this)closeSuggestionNoteEditor()"><section class="add-modal note-editor-modal" role="dialog" aria-modal="true" aria-labelledby="suggestion-note-editor-title"><div class="modal-head"><div><div class="eyebrow">YOUR SUGGESTION</div><h2 id="suggestion-note-editor-title">'+(m.note?"Edit note":"Add a note")+'</h2><p class="attendance-sub">'+escapeHtml(m.title)+'</p></div><button class="modal-close" onclick="closeSuggestionNoteEditor()" aria-label="Close">×</button></div><label class="add-label">Your note<textarea id="suggestionNoteDraft" class="review-text" rows="4" placeholder="Why should we watch this?">'+escapeHtml(m.note||"")+'</textarea></label><div class="add-form-actions"><button class="ghost" onclick="closeSuggestionNoteEditor()">Cancel</button><button class="primary" onclick="saveSuggestionNote()">Save note</button></div></section></div>'}
window.closeSuggestionNoteEditor=()=>{
  state.noteEditorOpen=false;state.noteEditorMovieId=null;
  const pending=pendingSharedApply;pendingSharedApply=null;clearTimeout(pendingSharedApplyTimer);
  render();
  if(pending)sharedApply(pending);
};
window.saveSuggestionNote=()=>{const m=movies.find(x=>x.id===state.noteEditorMovieId);if(!m)return;const note=(document.querySelector("#suggestionNoteDraft")?.value||"").trim();m.note=note;const identityId=currentProfile?.id||window.WATCHLIST_AUTH_PROFILE?.id||null;m.suggestedById=m.suggestedById||m.addedById||identityId;m.addedById=m.addedById||identityId;m.suggestedBy=m.suggestedBy||currentUser;m.addedBy=m.addedBy||currentUser;try{if(m.id.startsWith("tmdb-"))localStorage.setItem("watchlist-added-movies",JSON.stringify(movies.filter(x=>x.id.startsWith("tmdb-")).map(x=>({...x,score:0}))));else{let notes={};try{notes=JSON.parse(localStorage.getItem("watchlist-suggestion-notes")||"{}")}catch(error){}notes[m.id]=m.note;localStorage.setItem("watchlist-suggestion-notes",JSON.stringify(notes));}}catch(error){}persistSharedPatch({movies:[{id:m.id,note:m.note,suggestedById:m.suggestedById,addedById:m.addedById}]});
state.noteEditorOpen=false;state.noteEditorMovieId=null;
const pending=pendingSharedApply;pendingSharedApply=null;clearTimeout(pendingSharedApplyTimer);
render();
if(pending)sharedApply(pending);
};
window.saveReview=id=>{const section=document.querySelector(".review-section");if(!section)return;const text=(document.querySelector("#reviewText")?.value||"").trim();const rating=Number(section.dataset.rating||0);if(!rating&&!text)return;movieReviews[id]=movieReviews[id]||{};movieReviews[id][currentUser]={rating,review:text,userId:currentProfile?.id||identityIdForName(currentUser)||null,name:currentUser,avatar:currentAvatar()};try{localStorage.setItem("watchlist-movie-reviews",JSON.stringify(movieReviews));}catch(error){}
const reviewKey=stableIdentityKey(currentUser);
persistSharedPatch({movieReviews:{[id]:{[reviewKey]:movieReviews[id][currentUser]}}});
render()};
let tmdbHydrated=false;
async function hydrateTmdbArtwork(){
  if(tmdbHydrated||!window.TMDB)return;
  tmdbHydrated=true;
  let storedCache={};try{storedCache=JSON.parse(localStorage.getItem("watchlist-tmdb-preload-cache")||"{}")}catch(error){storedCache={}}
  const cache={},now=Date.now(),DAY_MS=24*60*60*1000;
  let appliedCache=false;
  const candidates=movies.filter(movie=>{
    const id=Number(movie.tmdbId||String(movie.id||"").match(/^tmdb-(\d+)$/)?.[1]);
    if(!Number.isFinite(id)||id<=0)return false;
    const release=movie.releaseDate?new Date(movie.releaseDate+"T00:00:00Z"):null;
    const currentYear=new Date().getUTCFullYear();
    // Refresh only movies that can plausibly change Upcoming classification:
    // unreleased titles and theatrical releases from the last 120 days.
    const digital=(movie.tmdbDigitalReleaseDate||movie.digitalReleaseDate)?new Date((movie.tmdbDigitalReleaseDate||movie.digitalReleaseDate)+"T00:00:00Z"):null;
    const physical=(movie.tmdbPhysicalReleaseDate||movie.physicalReleaseDate)?new Date((movie.tmdbPhysicalReleaseDate||movie.physicalReleaseDate)+"T00:00:00Z"):null;
    const postTheatricalRelevant=[digital,physical].some(date=>date&&!Number.isNaN(date.getTime())&&date.getTime()>=now-30*DAY_MS);
    return !release||Number.isNaN(release.getTime())||release>new Date()||
      (now-release.getTime()<=120*DAY_MS&&now>=release.getTime())||
      postTheatricalRelevant||(!Number(movie.year)||Number(movie.year)>=currentYear);
  });
  const needsRefresh=[];
  candidates.forEach(movie=>{
    const entry=storedCache[movie.id];
    const data=entry&&entry.data?entry.data:entry;
    const fetchedAt=entry&&entry.data?Number(entry.fetchedAt)||0:0;
    if(data){TMDB.apply(movie,data);appliedCache=true}
    // Older cache entries have no timestamp; use them once without forcing a
    // deployment-wide refetch, then refresh them after the normal 24h window.
    if(data&&fetchedAt===0){
      cache[movie.id]={data,fetchedAt:now};
    }else if(data&&now-fetchedAt<DAY_MS){
      cache[movie.id]={data,fetchedAt};
    }else{
      needsRefresh.push(movie);
      if(data)cache[movie.id]={data,fetchedAt};
    }
  });
  if(appliedCache)render();
  const changedMovies=[];
  // Small batches prevent an app load from flooding our own endpoint or TMDB.
  for(let i=0;i<needsRefresh.length;i+=3){
    await Promise.all(needsRefresh.slice(i,i+3).map(async movie=>{
      const tmdbId=Number(movie.tmdbId||String(movie.id||"").match(/^tmdb-(\d+)$/)?.[1]);
      try{
        const previous={releaseDate:movie.releaseDate||null,year:movie.year,digital:movie.tmdbDigitalReleaseDate||null,physical:movie.tmdbPhysicalReleaseDate||null};
        const details=await TMDB.details(tmdbId);
        TMDB.apply(movie,details);
        cache[movie.id]={data:details,fetchedAt:Date.now()};
        const changed=(movie.releaseDate||null)!==previous.releaseDate||
          Number(movie.year)!==Number(previous.year)||
          (movie.tmdbDigitalReleaseDate||null)!==previous.digital||
          (movie.tmdbPhysicalReleaseDate||null)!==previous.physical;
        if(changed){
          changedMovies.push({
            id:movie.id,releaseDate:movie.releaseDate||null,year:movie.year||null,
            tmdbDigitalReleaseDate:movie.tmdbDigitalReleaseDate||null,
            tmdbPhysicalReleaseDate:movie.tmdbPhysicalReleaseDate||null
          });
        }
        render();if(state.showRatings)loadExternalRatings(movie);
      }catch(error){console.warn("TMDB hydration skipped for "+movie.title,error.message)}
    }));
  }
  if(changedMovies.length)await persistSharedPatch({movies:changedMovies});
  try{localStorage.setItem("watchlist-tmdb-preload-cache",JSON.stringify({...storedCache,...cache}))}catch(error){}
  render();
}
window.toggleWarningCategory=(category,checked)=>{const key=String(category).toLowerCase();savedWarningCategories=checked?[...new Set([...savedWarningCategories,key])]:savedWarningCategories.filter(x=>x!==key);try{localStorage.setItem("watchlist-warning-categories",JSON.stringify(savedWarningCategories))}catch(error){}saveUserSettings();document.querySelectorAll(".warning-picker-count").forEach(el=>el.textContent=savedWarningCategories.length+" selected")};
applyRoute({replace:true});
loadPersistentFilterState();
state.showFilters=hasAppliedFilters(state.nav);
render();
hydrateTmdbArtwork();document.addEventListener("toggle",event=>{const target=event.target;if(!target.matches(".filter-dropdown")||!target.open)return;document.querySelectorAll(".filter-dropdown[open]").forEach(other=>{if(other!==target&&!other.contains(target)&&!target.contains(other))other.open=false})},true);
document.addEventListener("error", e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.matches(".avatar,.ring>img,.auth-avatar")) return;
  const span = document.createElement("span");
  span.className = img.className;
  span.setAttribute("aria-hidden", "true");
  span.textContent = img.dataset.initials || "?";
  img.replaceWith(span);
}, true);
