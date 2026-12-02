import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const port = 3142;
const apiPort = 3143;
const root = "http://127.0.0.1:" + port;
const email = "fixture-support@example.invalid";
const company = {
  versionNo:1,publishedAt:"2026-11-10T09:00:00+09:00",businessName:"격리 시험 사무소",
  representativeName:null,businessNumber:null,address:null,contactPhone:null,ecommerceNotice:null,
  supportEmail:email,privacyContact:email,privacyRequestPath:null,links:[]
};
const pricing = {
  priceVersion:"2026-STANDARD",effectiveAt:"2026-11-01T00:00:00+09:00",currency:"KRW",
  vatIncluded:true,billingCycle:"MONTHLY",autoRenew:true,
  plans:[{planCode:"SOLO",minMembers:1,maxMembers:1,baseAmount:39900,includedMembers:1,perSeatAmount:null}],
  examples:[{members:1,monthlyAmount:39900}],enterprise:{quotedByInquiry:true,autoChargeBeforeApproval:false},
  refundPolicyVersion:"1.0",generalTrial:{freeEndMode:"DURATION",durationDays:60,fixedFreeEndsAt:null,applicantWindowEndsAt:null},
  links:{termsUrl:"/legal/terms",refundUrl:"/legal/refund-policy",privacyUrl:"/legal/privacy"},
  provisionalPrice:true
};

let companyCalls = 0;
let scenario = "success";
const api = createServer(async (req,res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  res.setHeader("Content-Type", "application/json");
  if(path === "/api/public/company-info") {
    const attempt = ++companyCalls;
    if(scenario==="slow") await sleep(350);
    if(scenario==="fail" || (scenario==="first-fails" && attempt===1)) {
      res.writeHead(503).end("{}");return;
    }
    res.end(JSON.stringify(company));return;
  }
  if(path==="/api/public/pricing") {res.end(JSON.stringify(pricing));return;}
  res.writeHead(404).end("{}");
});
await new Promise(resolve => api.listen(apiPort,"127.0.0.1",resolve));
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next","start","-p",String(port)], {
  env:{...process.env,API_PROXY_TARGET:"http://127.0.0.1:"+apiPort,NEXT_TELEMETRY_DISABLED:"1"},
  stdio:["ignore","inherit","inherit"],
});
const results = [];
let browser;
try {
  let started = false;
  for(let i=0;i<80;i++){
    try {await fetch(root+"/favicon.ico",{signal:AbortSignal.timeout(1000)}); started=true;break;}
    catch {await sleep(500);}
  }
  assert(started);
  browser = await chromium.launch();
  for(const width of [1440,390]) {
    for(const mode of ["first-fails"]){
      for(const path of ["/pricing","/legal/privacy"]){
        scenario=mode;companyCalls=0;
        const page = await browser.newPage({viewport:{width,height:900},extraHTTPHeaders:{"cache-control":"no-cache"}});
        const errors=[];
        page.on("pageerror",error=>errors.push(error.message));
        page.on("console",m=>{if(/hydrat|react error #418|script-src|content security policy/i.test(m.text()))errors.push(m.text().slice(0,240));});

        await page.addInitScript(company => {
          window.__companyFetches = 0;
          const fetch = window.fetch.bind(window);
          window.fetch = (input,init) => {
            const url = new URL(typeof input === "string" ? input : input.url ?? input.href, location.origin);
            if(url.pathname !== "/api/public/company-info") return fetch(input,init);
            window.__companyFetches++;
            return Promise.resolve(new Response(JSON.stringify(company),{headers:{"Content-Type":"application/json"}}));
          };
        }, company);
        try {
          const response=await page.goto(root+path,{waitUntil:"load",timeout:60_000});
          const html=await response.text();

          const serverHasEmail=html.includes(email);
          const serverCalls=companyCalls;


          const main = page.locator("main").getByText(email,{exact:false}).first();
          const footer = page.locator("footer").getByText(email,{exact:false}).first();
          await main.waitFor({timeout:6000}).catch(()=>{});
          const firstScreen=[await main.isVisible(),await footer.isVisible()];
          const browserCalls=await page.evaluate(()=>window.__companyFetches);
          const pass=response.status()===200 && serverCalls===1 && !serverHasEmail &&
            firstScreen.every(Boolean) && browserCalls>=1 && !errors.length;
          results.push({width,mode,path,serverCalls,browserCalls,serverHasEmail,firstScreen,errors,pass});
        } catch(error) { results.push({width,mode,path,pass:false,failure:String(error)}); }
        finally {await page.close();}
      }
    }
  }
} finally {
  await browser?.close();
  child.kill();
  api.closeAllConnections();
  api.close();
  await writeFile("isolated-pricing.json", JSON.stringify(results,null,2));
  console.log(JSON.stringify(results));
}
if(results.length!==4||results.some(r=>!r.pass))process.exitCode=1;
