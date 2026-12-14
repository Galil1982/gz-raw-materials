const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const html = fs.readFileSync("index.html","utf8");
const scripts = Array.from(html.matchAll(/<script src="([^"]+)"/g),m=>m[1]);
test("bootstrap scripts load in the actual HTML order before init",()=>{
  const ctx=vm.createContext({window:{addEventListener(){}},document:{addEventListener(){}},navigator:{},location:{hash:"",search:""},URL,URLSearchParams,console});
  for(const path of scripts.filter(p=>!p.includes("/vendor/"))){
    const file=path.split("?")[0];
    vm.runInContext(fs.readFileSync(file,"utf8").replace(/\ninit\(\);\s*$/, ""),ctx,{filename:file});
  }
  assert.equal(vm.runInContext("typeof Home.bind + typeof Quick.bind + typeof Refresh.bind + typeof Claim.bind + typeof Instruments.mount + typeof init",ctx),"function".repeat(6));
});
test("all application scripts and style are included in the offline shell with the same version",()=>{
  const source=fs.readFileSync("sw.js","utf8");
  const paths=JSON.parse(source.match(/const SHELL=(\[[^;]+\]);/)[1]);
  const styles=Array.from(html.matchAll(/href="(app\/[^"?]+\.css[^"]*)"/g),m=>m[1]);
  for(const file of [...scripts,...styles]) assert.ok(paths.includes(file),file);
});

