"use strict";

// Synthetic loaded observations: no protected quotes or user browser state.
const fs=require("node:fs"),vm=require("node:vm");
const test=require("node:test"),assert=require("node:assert/strict");
const source=fs.readFileSync(require.resolve("../app/instruments.js"),"utf8");
const quote=(value=9000)=>({
  d:["2026-12-10","2026-12-11"],v:[8900,value],src:["Fixture source","Fixture source"],
  collected_at:"2026-12-11T07:15:00Z"
});

// Minimal element surface for isolated picker events; browser layout is covered
// separately by the managed browser tests.
function documentFixture(){
  const document={activeElement:null,addEventListener(){}};
  document.createElement=tag=>({
    tag,children:[],dataset:{},attributes:{},classList:{add(){}},textContent:"",value:"",hidden:false,
    append(...children){this.children.push(...children);},
    replaceChildren(...children){this.children=children;this.textContent="";},
    setAttribute(key,value){this.attributes[key]=String(value);},
    removeAttribute(key){delete this.attributes[key];},
    addEventListener(){},
    querySelectorAll(selector){
      assert.equal(selector,"button:not(:disabled)");
      return this.children.filter(child=>child.tag==="button"&&!child.disabled);
    },
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;},
    focus(){document.activeElement=this;},blur(){document.activeElement=null;},
    contains(node){return node===this||this.children.some(child=>child.contains(node));}
  });
  return document;
}

function fixture(){
  const catalog=[
    {id:"lme_cu_close",unit:"$ לטון",dec:2,source:"Fixture MCU"},
    {id:"lme_cu_3m",unit:"$ לטון",dec:2,source:"Fixture reference"},
    {id:"comex_hg_t",unit:"$ לטון",dec:2,source:"Fixture COMEX"},
    {id:"dce_pp",unit:"יואן לטון",dec:0,source:"Fixture PP"},
    {id:"jtgroup",unit:"יואן למניה",dec:2,source:"Fixture stock"},
    {id:"cny_usd",unit:"$ ליואן",dec:8}
  ];
  const data={comex_hg_t:quote()},meta={series:{
    comex_hg_t:{status:"OK",collected_at:"2026-12-11T07:15:00Z"},
    lme_cu_close:{status:"OK",private:true,first:"2019-01-02",last:"2026-12-11"}
  }};
  const document=documentFixture();
  const context=vm.createContext({
    CATALOG:catalog,BYID:Object.fromEntries(catalog.map(item=>[item.id,item])),DATA:data,META:meta,
    fmt:(value,decimals)=>value.toFixed(decimals),sourceAt:(item,series,index)=>item.source||series.src[index],
    document,dmy:value=>value,Freshness:{node:()=>document.createElement("span")}
  });
  vm.runInContext(source,context,{filename:"app/instruments.js"});
  return {api:vm.runInContext("Instruments",context),data,meta,document};
}

function picker(f,options={}){
  const container=f.document.createElement("div");container.id="picker";
  const chosen=[],state=f.api.mount(container,{...options,onChoose:id=>chosen.push(id)});
  const child=id=>container.children.find(node=>node.id==="picker-search"+id);
  return {state,chosen,input:child(""),results:child("-results"),status:child("-status"),hint:child("-hint"),
    card:container.children.find(node=>node.className==="instrument-selected")};
}

test("a loaded positive quote keeps its exact identity, observation and unit",()=>{
  const {api,data}=fixture(),before=JSON.stringify(data),item=api.describe("comex_hg_t");
  assert.equal(item.available,true);
  assert.equal(item.id,"comex_hg_t");
  assert.equal(item.price,9000);
  assert.equal(item.date,"2026-12-11");
  assert.equal(item.first,"2026-12-10");
  assert.equal(item.priceText,"9000.00 $ לטון");
  assert.equal(item.source,"Fixture COMEX");
  assert.equal(JSON.stringify(data),before);
});

test("an absent protected MCU quote never uses COMEX or the separate reference quote",()=>{
  const {api,data}=fixture();data.lme_cu_3m=quote(9100);
  const before=JSON.stringify(data),item=api.describe("lme_cu_close");
  assert.equal(item.available,false);
  assert.equal(item.id,"lme_cu_close");
  assert.equal(item.price,null);
  assert.equal(item.date,null);
  assert.equal(api.describe("lme_cu_3m").price,9100);
  assert.equal(api.describe("comex_hg_t").price,9000);
  assert.equal(JSON.stringify(data),before);
  assert.equal(api.describe("unknown"),null);
});

test("invalid latest prices cannot expose an earlier price as the latest quote",()=>{
  const {api,data}=fixture();
  for(const value of [0,-1,NaN,Infinity,-Infinity,null,undefined,"9000",true,{}]){
    data.comex_hg_t=quote(value);
    // The explicit assignment preserves undefined rather than the fixture default.
    data.comex_hg_t.v[1]=value;
    const item=api.describe("comex_hg_t");
    assert.equal(item.available,false,String(value));
    assert.equal(item.price,null,String(value));
    assert.equal(item.date,null,String(value));
  }
});

test("a quote needs aligned dates and values and a real observation day",()=>{
  const {api,data}=fixture();
  for(const values of [[],[9000],[8900,9000,9100],null,"9000"]){
    data.comex_hg_t={...quote(),v:values};
    assert.equal(api.describe("comex_hg_t").available,false,JSON.stringify(values));
  }
  for(const day of ["",null,20261211,"2026-02-30","2026-13-11","2026-12-11T07:15:00Z"]){
    data.comex_hg_t={...quote(),d:["2026-12-10",day]};
    assert.equal(api.describe("comex_hg_t").available,false,String(day));
  }
  data.comex_hg_t={...quote(),d:[]};
  assert.equal(api.describe("comex_hg_t").available,false);
});

test("available stocks and small positive FX quotes retain their own quote types",()=>{
  const {api,data}=fixture();
  data.jtgroup=quote(8.13);data.cny_usd=quote(.14);
  for(const id of ["jtgroup","cny_usd"]){
    assert.equal(api.describe(id).available,true,id);
    assert.equal(api.describe(id).material,false,id);
  }
  assert.equal(api.describe("jtgroup").priceText,"8.13 יואן למניה");
  assert.equal(api.describe("cny_usd").priceText,"0.14000000 $ ליואן");
  data.cny_usd.src=[];
  assert.equal(api.describe("cny_usd").available,false,"FX without its source cannot render a usable quote");
});

test("a failed refresh keeps a valid loaded quote and its actual collection time",()=>{
  const {api,data,meta}=fixture();
  meta.series.comex_hg_t={status:"ERROR",collected_at:"2026-12-15T07:15:00Z"};
  const item=api.describe("comex_hg_t");
  assert.equal(item.available,true);
  assert.equal(item.price,9000);
  assert.equal(item.date,"2026-12-11");
  assert.equal(item.collected_at,data.comex_hg_t.collected_at);
  assert.notEqual(item.collected_at,meta.series.comex_hg_t.collected_at);
});

test("a blank picker never silently selects the available quote",()=>{
  const p=picker(fixture(),{selected:""});
  p.input.onfocus();
  assert.equal(p.state.selected,"");
  assert.deepEqual(p.chosen,[]);
  assert.equal(p.card.hidden,true);assert.equal(p.hint.hidden,false);
  p.input.value="not-a-listed-symbol";p.input.oninput();
  assert.equal(p.results.children.length,0);
  p.input.onkeydown({key:"Enter",preventDefault(){}});
  p.input.onkeydown({key:"Escape"});
  assert.equal(p.state.selected,"");assert.deepEqual(p.chosen,[]);
  assert.equal(p.hint.hidden,false);
});

test("an unavailable saved MCU stays selected without a card or substitution",()=>{
  const f=fixture(),p=picker(f,{selected:"lme_cu_close",supplierOnly:true});
  assert.equal(p.card.hidden,true);assert.equal(p.card.children.length,0);
  assert.equal(p.hint.hidden,false);
  assert.equal(p.hint.textContent,"בחר חומר גלם זמין מתוך החיפוש.");
  p.input.value="MCU";p.input.oninput();
  assert.equal(p.results.children.length,0);
  p.input.onkeydown({key:"Enter",preventDefault(){}});
  p.state.setSelected("lme_cu_close");
  assert.equal(p.state.selected,"lme_cu_close");assert.deepEqual(p.chosen,[]);
  assert.equal(p.card.hidden,true);assert.equal(p.card.children.length,0);
  f.data.lme_cu_close=quote(9100);p.state.setSelected("lme_cu_close");
  assert.equal(p.card.hidden,false);assert.equal(p.hint.hidden,true);
  assert.equal(p.state.selected,"lme_cu_close");assert.deepEqual(p.chosen,[]);
});

test("rendered counts match usable choices and supplier mode omits stocks and FX",()=>{
  const f=fixture();f.data.dce_pp=quote(7000);f.data.jtgroup=quote(8.13);f.data.cny_usd=quote(.14);
  f.data.lme_cu_3m=quote(9100);
  const home=picker(f),supplier=picker(f,{supplierOnly:true});
  home.input.onfocus();supplier.input.onfocus();
  assert.deepEqual(home.results.children.map(row=>row.dataset.instrument),["comex_hg_t","dce_pp","jtgroup","cny_usd"]);
  assert.deepEqual(supplier.results.children.map(row=>row.dataset.instrument),["comex_hg_t","dce_pp"]);
  assert.equal(home.status.textContent,"4 מדדים נמצאו.");
  assert.equal(supplier.status.textContent,"2 מדדים נמצאו.");
  assert.ok([...home.results.children,...supplier.results.children].every(row=>!row.disabled));
  supplier.input.value="CNY";supplier.input.oninput();
  assert.equal(supplier.results.children.length,0);
  assert.match(supplier.status.textContent,/לא נמצא חומר גלם זמין/);
  home.input.value="CNY";home.input.oninput();
  assert.equal(home.results.children.length,1);assert.equal(home.status.textContent,"נמצא מדד אחד.");
  const stale=home.results.children[0];f.data.cny_usd.v[1]=0;stale.onclick();
  assert.deepEqual(home.chosen,[],"a stale option must be rechecked before selection");
});
