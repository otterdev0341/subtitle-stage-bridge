export type HtmlArtifactEvent =
  | { type: "key"; key: string; code?: string; seq: number }
  | { type: "click"; selector: string; index: number; seq: number }
  | { type: "hash"; hash: string; seq: number }
  | { type: "scroll"; ratioY: number; seq: number };

export type HtmlArtifactState = {
  id: string;
  title: string;
  /** Self-contained HTML (e.g. downloaded or copied from Claude Artifact). */
  html: string;
  /** Whether this HTML Artifact is currently shown LIVE on Program/Presenter. */
  live: boolean;
  /** Monotonic sequence of the latest sync event. */
  lastEvent?: HtmlArtifactEvent | undefined;
  /** Recent navigation events so newly opened Presenters replay to the exact current slide. */
  eventLog?: HtmlArtifactEvent[] | undefined;
};

export const MAX_HTML_ARTIFACT_BYTES = 400_000;

export function htmlArtifactStorageKey(roomId: string) {
  return `relay-html-artifact-${roomId}`;
}

export function loadSavedHtmlArtifact(roomId: string): HtmlArtifactState | null {
  try {
    const raw = window.localStorage.getItem(htmlArtifactStorageKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HtmlArtifactState>;
    if (parsed && typeof parsed.html === "string" && parsed.html.trim()) {
      return {
        id: parsed.id || crypto.randomUUID(),
        title: parsed.title || "HTML Artifact",
        html: parsed.html,
        live: false,
        eventLog: [],
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function saveHtmlArtifact(roomId: string, artifact: HtmlArtifactState | null) {
  try {
    if (!artifact) {
      window.localStorage.removeItem(htmlArtifactStorageKey(roomId));
      return;
    }
    window.localStorage.setItem(
      htmlArtifactStorageKey(roomId),
      JSON.stringify({ id: artifact.id, title: artifact.title, html: artifact.html }),
    );
  } catch {
    /* ignore quota errors */
  }
}

/**
 * Injects a tiny postMessage bridge into a self-contained HTML Artifact so actions
 * (arrow keys, button clicks, hash changes, scroll) in the controller iframe are
 * mirrored instantaneously in the Presenter receiver iframe.
 */
export function injectArtifactSyncBridge(html: string, mode: "controller" | "receiver"): string {
  const script =
    mode === "controller"
      ? `<script>(function(){
if(window.__lrBridge)return;window.__lrBridge=true;
var KEYS={ArrowRight:1,ArrowLeft:1,ArrowUp:1,ArrowDown:1," ":1,PageDown:1,PageUp:1,Home:1,End:1,Enter:1};
function post(ev){try{window.parent.postMessage({__liveRelayArtifact:true,event:ev},"*");}catch(e){}}
function selectorFor(el){
  if(!el||el.nodeType!==1)return "";
  if(el.id)return "#"+CSS.escape(el.id);
  var tag=el.tagName.toLowerCase();
  if(el.getAttribute("data-slide"))return tag+'[data-slide="'+el.getAttribute("data-slide")+'"]';
  if(el.getAttribute("aria-label"))return tag+'[aria-label="'+el.getAttribute("aria-label").replace(/"/g,'\\"')+'"]';
  return tag;
}
document.addEventListener("keydown",function(e){
  if(e.__lrSynthetic)return;
  if(KEYS[e.key]||/^[0-9]$/.test(e.key)){
    post({type:"key",key:e.key,code:e.code});
  }
},true);
document.addEventListener("click",function(e){
  if(e.__lrSynthetic)return;
  var t=e.target&&e.target.closest?e.target.closest("button,a,[role='button'],[onclick],[data-slide],input[type='button'],input[type='submit']"):null;
  if(!t)return;
  var sel=selectorFor(t);
  if(!sel)return;
  var list=Array.prototype.slice.call(document.querySelectorAll(sel));
  var idx=list.indexOf(t);
  if(idx>=0)post({type:"click",selector:sel,index:idx});
},true);
window.addEventListener("hashchange",function(){
  post({type:"hash",hash:window.location.hash||""});
});
var st=0;
window.addEventListener("scroll",function(){
  clearTimeout(st);
  st=setTimeout(function(){
    var max=Math.max(1,document.documentElement.scrollHeight-window.innerHeight);
    post({type:"scroll",ratioY:Math.max(0,Math.min(1,window.scrollY/max))});
  },120);
},{passive:true});
window.addEventListener("message",function(e){
  var d=e.data;
  if(!d||!d.__liveRelayArtifactCmd||!d.event)return;
  var ev=d.event;
  if(ev.type==="key"){
    var ke=new KeyboardEvent("keydown",{key:ev.key,code:ev.code||ev.key,bubbles:true,cancelable:true});
    ke.__lrSynthetic=true;
    document.dispatchEvent(ke);
    window.dispatchEvent(ke);
  }
});
})();</script>`
      : `<script>(function(){
if(window.__lrBridge)return;window.__lrBridge=true;
function applyEvent(ev){
  if(!ev)return;
  if(ev.type==="key"){
    var kd=new KeyboardEvent("keydown",{key:ev.key,code:ev.code||ev.key,bubbles:true,cancelable:true});
    document.dispatchEvent(kd);
    window.dispatchEvent(kd);
    var ku=new KeyboardEvent("keyup",{key:ev.key,code:ev.code||ev.key,bubbles:true,cancelable:true});
    document.dispatchEvent(ku);
    window.dispatchEvent(ku);
  }else if(ev.type==="click"){
    try{
      var list=document.querySelectorAll(ev.selector);
      var el=list[ev.index];
      if(el&&typeof el.click==="function")el.click();
    }catch(e){}
  }else if(ev.type==="hash"){
    try{window.location.hash=ev.hash||"";}catch(e){}
  }else if(ev.type==="scroll"){
    var max=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
    window.scrollTo({top:Math.round((ev.ratioY||0)*max),behavior:"smooth"});
  }
}
window.addEventListener("message",function(e){
  var d=e.data;
  if(!d||!d.__liveRelayArtifactCmd)return;
  if(Array.isArray(d.events)){
    for(var i=0;i<d.events.length;i++)applyEvent(d.events[i]);
  }else if(d.event){
    applyEvent(d.event);
  }
});
})();</script>`;

  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${script}</body>`);
  }
  return `${html}\n${script}`;
}
