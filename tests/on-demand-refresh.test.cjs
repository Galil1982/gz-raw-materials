"use strict";

// No browser, dispatch or credentials: exercise the protocol with DOM/window mocks.
const fs=require("node:fs"),vm=require("node:vm");
const test=require("node:test"),assert=require("node:assert/strict");
const source=fs.readFileSync(require.resolve("../app/refresh.js"),"utf8");
const BRIDGE="https://gz-raw-materials.galil694907.chatgpt.site";
const APP="https://materials.example.test/app/",RUN=123456789;
const clone=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();await new Promise(resolve=>setImmediate(resolve));};

function setup(options={}){
  const classes=new Set(),attributes={},timers=new Map(),listeners=new Map();
  const button={disabled:false,textContent:"רענון",title:"",classList:{
    toggle(name,on){if(on)classes.add(name);else classes.delete(name);}
  },setAttribute(name,value){attributes[name]=value;}};
  const status={hidden:true,textContent:""};
  Object.defineProperty(status,"innerHTML",{set(){throw Error("Status must be plain text");}});
  const log={opens:[],starts:[],fetches:[],worker:[],workerUpdates:0,reloads:0,focuses:0,closes:0,appFocuses:0,uuids:0};
  const control={manifest:{collection_run_id:String(RUN)},verifyStatus:200,verifyError:null,
    verifyJsonError:null,verifyGate:null,workerReply:"ready",workerError:null};
  let serial=0;
  const timer=(kind,callback,ms)=>{const id=++serial;timers.set(id,{kind,callback,ms});return id;};
  const window={
    addEventListener(type,callback){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(callback);},
    focus(){log.appFocuses++;if(options.focusThrows)throw Error("focus denied");},
    open(url,target,features){
      if(options.openThrows)throw Error("blocked");
      const popup=options.blocked?null:{closed:false,
        focus(){log.focuses++;},
        close(){log.closes++;if(options.closeThrows)throw Error("close denied");this.closed=true;},
        postMessage(data,origin){log.starts.push({data:clone(data),origin});}
      };
      log.opens.push({url,target,features,popup});return popup;
    }
  };
  const worker={state:"activated",addEventListener(){},removeEventListener(){},
    postMessage(type,ports){
      log.worker.push(type);
      if(control.workerReply!==null)ports[0].postMessage(control.workerReply);
    }
  };
  const registration={scope:APP,active:worker,
    async update(){log.workerUpdates++;if(control.workerError)throw control.workerError;}
  };
  const navigator={onLine:options.online!==false};
  if(options.workers!==false)navigator.serviceWorker={async getRegistration(){return registration;}};
  const location={href:APP+"?local_input=SHOULD_STAY_LOCAL#private-key",origin:new URL(APP).origin,
    reload(){log.reloads++;}
  };
  const document={
    getElementById(id){
      assert.ok(["refresh","refresh-state"].includes(id),"no supplier input may be read");
      return id==="refresh"?button:status;
    },
    querySelectorAll(selector){
      assert.equal(selector,"script[src],link[rel=stylesheet]");
      return [{src:APP+"app/app.js?v=draft"},{href:APP+"app/style.css?v=draft"}];
    }
  };
  class MessageChannel{
    constructor(){
      this.port1={onmessage:null,close(){}};
      this.port2={postMessage:data=>queueMicrotask(()=>this.port1.onmessage?.({data}))};
    }
  }
  const fetch=async(url,settings)=>{
    const target=new URL(url);log.fetches.push({url:target.href,settings});
    assert.equal(target.origin,new URL(APP).origin,"frontend may fetch only published same-origin files");
    if(target.searchParams.has("gz_verify")){
      if(control.verifyError)throw control.verifyError;
      if(control.verifyGate)return control.verifyGate.promise;
      return {ok:control.verifyStatus===200,async json(){
        if(control.verifyJsonError)throw control.verifyJsonError;
        return control.manifest;
      }};
    }
    return {ok:true,async arrayBuffer(){return new Uint8Array([1]).buffer;}};
  };
  const context=vm.createContext({window,document,navigator,location,URL,AbortController,MessageChannel,fetch,
    crypto:{randomUUID(){return "00000000-0000-4000-8000-"+String(++log.uuids).padStart(12,"0");}},
    setTimeout:(callback,ms)=>timer("timeout",callback,ms),clearTimeout:id=>timers.delete(id),
    setInterval:(callback,ms)=>timer("interval",callback,ms),clearInterval:id=>timers.delete(id)
  });
  vm.runInContext(source+"\nRefresh.bind();",context,{filename:"app/refresh.js"});
  const popup=()=>log.opens.at(-1)?.popup;
  const id=()=>new URL(log.opens.at(-1).url).hash.slice("#request=".length);
  const emit=(data,extra={})=>{
    for(const callback of listeners.get("message")||[])
      callback({origin:BRIDGE,source:popup(),data,...extra});
  };
  return {button,status,log,control,timers,popup,id,emit,classes,attributes,
    click:()=>button.onclick(),
    ready:()=>emit({type:"gz-refresh-ready",request_id:id()}),
    state:(state,extra={})=>emit({type:"gz-refresh-state",request_id:id(),state,...extra}),
    rebind:()=>vm.runInContext("Refresh.bind();",context),
    fireInterval(){for(const item of [...timers.values()])if(item.kind==="interval")item.callback();},
    fireTimeout(ms){
      const found=[...timers].filter(([,item])=>item.kind==="timeout"&&item.ms===ms);
      assert.ok(found.length,"expected timeout "+ms);
      for(const [id,item] of found){timers.delete(id);item.callback();}
    }
  };
}

test("page startup is inert and bind does not add another dispatch handler",()=>{
  const h=setup();h.rebind();
  assert.equal(h.log.opens.length,0);assert.equal(h.log.fetches.length,0);assert.equal(h.timers.size,0);
  h.emit({type:"gz-refresh-ready",request_id:"unsolicited"},{source:{}});
  assert.equal(h.log.starts.length,0);assert.equal(h.button.textContent,"רענון");
  h.click();h.ready();assert.equal(h.log.starts.length,1);
});

test("only an explicit click synchronously opens a bridge with an opaque UUID",()=>{
  const h=setup();h.click();
  assert.equal(h.log.opens.length,1,"popup must open before any asynchronous work");
  const target=new URL(h.log.opens[0].url);
  assert.equal(target.origin,BRIDGE);assert.equal(target.pathname,"/refresh");assert.equal(target.search,"");
  assert.match(target.hash,/^#request=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(!target.href.includes("SHOULD_STAY_LOCAL")&&!target.href.includes("private-key"));
  assert.equal(h.log.starts.length,0);assert.equal(h.log.fetches.length,0);
  h.click();assert.equal(h.log.opens.length,1);assert.equal(h.button.disabled,true);
});

test("handshake requires exact origin, exact popup and matching request and starts once",()=>{
  const h=setup();h.click();
  const ready={type:"gz-refresh-ready",request_id:h.id()};
  h.emit(ready,{origin:BRIDGE+".attacker.example"});h.emit(ready,{origin:"null"});
  h.emit(ready,{source:{}});h.emit(ready,{source:null});
  h.emit({...ready,request_id:"a-different-request"});
  h.state("published",{run_id:RUN});
  assert.equal(h.log.starts.length,0);assert.equal(h.log.fetches.length,0);
  h.ready();h.ready();h.ready();
  assert.deepEqual(h.log.starts,[{data:{type:"gz-refresh-start",request_id:h.id()},origin:BRIDGE}]);
  h.emit({...ready,type:"other-message"});
  assert.equal(h.log.starts.length,1);
});

test("progress renders text safely and never loads or declares a new snapshot",()=>{
  const h=setup();h.click();h.ready();
  for(const state of ["queued","running","collecting","publishing"]){
    const message="בדיקה <img src=x onerror=alert(1)> "+state;
    h.state(state,{run_id:RUN,message});
    assert.equal(h.status.textContent,message);assert.equal(h.button.disabled,true);
  }
  for(const state of [null,{},[],"unknown"])h.state(state);
  assert.equal(h.log.fetches.length,0);assert.equal(h.log.worker.length,0);assert.equal(h.log.reloads,0);
});

test("published is independently verified before the unchanged atomic update and reload",async()=>{
  const h=setup(),gate=deferred();h.control.verifyGate=gate;
  h.click();h.ready();h.state("running",{run_id:RUN});h.state("published",{run_id:RUN});
  h.state("published",{run_id:RUN});await flush();
  assert.equal(h.log.fetches.length,1);assert.equal(h.log.worker.length,0);assert.equal(h.log.reloads,0);
  assert.equal(h.log.closes,0);assert.equal(h.log.appFocuses,0);
  const request=h.log.fetches[0],url=new URL(request.url);
  assert.equal(url.pathname,"/app/data/latest.json");assert.equal(url.searchParams.get("gz_verify"),h.id());
  assert.deepEqual([...url.searchParams.keys()],["gz_verify"]);
  assert.equal(request.settings.cache,"no-store");assert.equal(request.settings.credentials,"omit");
  assert.equal(request.settings.referrerPolicy,"no-referrer");assert.equal(request.settings.redirect,"error");
  assert.equal(request.settings.mode,"same-origin");
  gate.resolve({ok:true,json:async()=>({collection_run_id:String(RUN)})});await flush();
  assert.equal(h.log.workerUpdates,1);assert.deepEqual(h.log.worker,["refresh-materials"]);
  assert.equal(h.log.reloads,1);assert.equal(h.log.starts.length,1);assert.equal(h.button.textContent,"רענון");
  assert.equal(h.log.closes,1);assert.equal(h.popup().closed,true);assert.equal(h.log.appFocuses,1);
  h.state("published",{run_id:RUN});await flush();assert.equal(h.log.reloads,1);
});

test("popup close and app focus are best effort after a verified atomic update",async()=>{
  const h=setup({closeThrows:true,focusThrows:true});h.click();h.ready();h.state("published",{run_id:RUN});await flush();
  assert.equal(h.log.closes,1);assert.equal(h.log.appFocuses,1);assert.equal(h.log.reloads,1);
  assert.equal(h.log.workerUpdates,1);assert.deepEqual(h.log.worker,["refresh-materials"]);
});

test("invalid or conflicting run IDs never trigger a manifest request or reload",()=>{
  for(const run_id of [undefined,null,0,-1,1.5,Infinity,NaN,Number.MAX_SAFE_INTEGER+1,"00123","123abc","1e3","9007199254740992",{},true]){
    const h=setup();h.click();h.ready();h.state("published",{run_id});
    assert.equal(h.log.fetches.length,0,String(run_id));assert.equal(h.log.reloads,0);
    assert.equal(h.button.disabled,false);assert.match(h.status.textContent,/לא ניתן לאמת/);
  }
  const h=setup();h.click();h.ready();h.state("running",{run_id:RUN});h.state("published",{run_id:RUN+1});
  assert.equal(h.log.fetches.length,0);assert.equal(h.log.reloads,0);
});

test("wrong, missing or malformed published manifests keep the existing view",async()=>{
  for(const manifest of [{collection_run_id:String(RUN+1)},{},{collection_run_id:"00123456789"},null]){
    const h=setup();h.control.manifest=manifest;h.click();h.ready();h.state("published",{run_id:RUN});await flush();
    assert.equal(h.log.worker.length,0);assert.equal(h.log.reloads,0);assert.equal(h.button.disabled,false);
    assert.equal(h.log.closes,0);assert.equal(h.log.appFocuses,0);
    assert.match(h.status.textContent,/לא ניתן לאמת/);assert.match(h.status.textContent,/הנתונים שעל המסך נשמרו/);
  }
  for(const failure of ["http","network","json"]){
    const h=setup();
    if(failure==="http")h.control.verifyStatus=503;
    if(failure==="network")h.control.verifyError=Error("offline");
    if(failure==="json")h.control.verifyJsonError=Error("invalid JSON");
    h.click();h.ready();h.state("published",{run_id:RUN});await flush();
    assert.equal(h.log.reloads,0);assert.equal(h.log.worker.length,0);assert.equal(h.log.starts.length,1);
  }
});

test("unconfirmed can later finish through status-only messages without another start",async()=>{
  const h=setup();h.click();h.ready();h.state("unconfirmed",{run_id:RUN,message:"טרם התקבל אישור."});
  assert.equal(h.button.disabled,false);h.click();h.ready();
  assert.equal(h.log.opens.length,1);assert.equal(h.log.focuses,1);assert.equal(h.log.starts.length,1);
  h.state("publishing",{run_id:String(RUN)});h.state("published",{run_id:String(RUN)});await flush();
  assert.equal(h.log.reloads,1);assert.equal(h.log.starts.length,1);
});

test("a later verified status can recover a manifest mismatch without redispatch",async()=>{
  const h=setup();h.control.manifest={collection_run_id:String(RUN-1)};
  h.click();h.ready();h.state("published",{run_id:RUN});await flush();
  assert.equal(h.log.reloads,0);h.ready();assert.equal(h.log.starts.length,1);
  h.control.manifest={collection_run_id:String(RUN)};
  h.state("published",{run_id:RUN});await flush();
  assert.equal(h.log.reloads,1);assert.equal(h.log.starts.length,1);
});

test("failure and unconfigured outcomes keep data and do not automatically retry",()=>{
  for(const state of ["failed","not_configured"]){
    const h=setup();h.click();h.ready();h.state(state,{message:"השרת לא השלים את הבקשה (503)."});
    assert.equal(h.button.disabled,false);assert.match(h.status.textContent,/הנתונים שעל המסך נשמרו/);
    if(state==="not_configured")assert.match(h.status.textContent,/עדיין לא הוגדר/);
    h.ready();h.state("published",{run_id:RUN});
    assert.equal(h.log.starts.length,1);assert.equal(h.log.fetches.length,0);assert.equal(h.log.reloads,0);
  }
});

test("offline, blocked and rejected popups leave the current app usable",()=>{
  const offline=setup({online:false});offline.click();
  assert.equal(offline.log.opens.length,0);assert.equal(offline.timers.size,0);assert.match(offline.status.textContent,/אין חיבור/);
  for(const options of [{blocked:true},{openThrows:true}]){
    const h=setup(options);h.click();assert.equal(h.button.disabled,false);
    assert.equal(h.log.starts.length,0);assert.equal(h.log.fetches.length,0);assert.equal(h.timers.size,0);
    assert.match(h.status.textContent,/הנתונים שעל המסך נשמרו/);
  }
});

test("popup closure stops waiting without claiming the collection was cancelled",()=>{
  const h=setup();h.click();h.ready();h.state("collecting",{run_id:RUN});
  h.popup().closed=true;h.fireInterval();
  assert.equal(h.button.disabled,false);assert.match(h.status.textContent,/הפסקנו להמתין/);
  assert.match(h.status.textContent,/עשוי להמשיך ברקע/);assert.equal(h.timers.size,0);
  h.state("published",{run_id:RUN});assert.equal(h.log.fetches.length,0);assert.equal(h.log.starts.length,1);
});

test("expired waiting remains unconfirmed and may accept a later status-only result",async()=>{
  const h=setup();h.click();h.ready();h.fireTimeout(20*60*1000);
  assert.equal(h.button.disabled,false);assert.match(h.status.textContent,/לא התקבל אישור/);
  h.click();h.ready();assert.equal(h.log.opens.length,1);assert.equal(h.log.starts.length,1);
  h.state("published",{run_id:RUN});await flush();assert.equal(h.log.reloads,1);
});

test("verification and atomic-update timeouts never reload unconfirmed data",async()=>{
  const verifying=setup();verifying.control.verifyGate=deferred();verifying.click();verifying.ready();
  verifying.state("published",{run_id:RUN});await flush();verifying.fireTimeout(15000);await flush();
  assert.equal(verifying.log.fetches[0].settings.signal.aborted,true);
  assert.equal(verifying.log.worker.length,0);assert.equal(verifying.log.reloads,0);
  const loading=setup();loading.control.workerReply=null;loading.click();loading.ready();
  loading.state("published",{run_id:RUN});await flush();loading.fireTimeout(80000);await flush();
  assert.equal(loading.log.reloads,0);assert.match(loading.status.textContent,/טעינתם לאפליקציה לא הושלמה/);
  assert.equal(loading.button.disabled,false);assert.equal(loading.log.starts.length,1);
});

test("atomic update failure keeps data even after the run is verified as published",async()=>{
  const h=setup();h.control.workerReply="error";h.click();h.ready();h.state("published",{run_id:RUN});await flush();
  assert.equal(h.log.worker.length,1);assert.equal(h.log.reloads,0);assert.equal(h.button.disabled,false);
  assert.match(h.status.textContent,/הנתונים פורסמו/);assert.match(h.status.textContent,/לא הושלמה/);
});

test("the worker-disabled fallback still reloads only after a matching manifest",async()=>{
  const h=setup({workers:false});h.click();h.ready();h.state("published",{run_id:RUN});await flush();
  assert.equal(h.log.reloads,1);assert.equal(h.log.worker.length,0);
  assert.equal(h.log.fetches.length,5);
  assert.ok(h.log.fetches.slice(1).every(request=>request.settings.cache==="reload"&&request.settings.mode==="same-origin"));
});

test("messages from an older popup cannot complete a later explicit request",async()=>{
  const h=setup();h.click();h.ready();const oldPopup=h.popup(),oldId=h.id();
  h.state("failed");h.click();h.ready();assert.notEqual(h.id(),oldId);
  h.emit({type:"gz-refresh-state",request_id:oldId,state:"published",run_id:RUN},{source:oldPopup});await flush();
  assert.equal(h.log.fetches.length,0);assert.equal(h.log.reloads,0);assert.equal(h.log.starts.length,2);
});
