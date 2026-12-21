import express from "express";
import { readFileSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const json = path => JSON.parse(readFileSync(path, "utf8"));
export function performanceLab(app, { auth, route, fail }) {
  const router = express.Router();
  const env = process.env;
  const enabled = env.LAB_SANDBOX === "1" && env.NODE_ENV !== "production" &&
    env.PORT === "3047" && env.DATABASE_URL === "mysql://app:app@127.0.0.1:14328/shopdb" &&
    env.REDIS_URL === "redis://127.0.0.1:17382" && env.ELASTIC_URL === "http://127.0.0.1:19328";
  const python = env.LAB_PYTHON || "python";
  let state = json("performance/example.json");
  let running = false;
  router.use((req,res,next)=>{
    auth(req,"ADMIN");
    res.set("Cache-Control","private, no-store");
    res.set("X-Frame-Options","SAMEORIGIN");
    next();
  });
  router.get("/checkout-evidence", route(async (req, res) => {
    res.json(["shared-api-full", "shared-api-optimized", "shared-api-colocated"].map(name => {
      const { requests, test, utc } = json("docs/results/" + name + ".json");
      return { requests, test, utc };
    }));
  }));
  router.get("/plans.js",(req,res)=>{
    const plans=json("docs/results/T02-azure-plans.json");
    const pair=json("docs/results/T02-checkout-replay.json");
    res.type("js").send("const plans="+JSON.stringify(plans)+",azurePair="+JSON.stringify(pair)+";");
  });
  router.get("/status",(req,res)=>res.json({...state,enabled,running}));
  router.post("/run",route(async(req,res)=>{
    if(!enabled || req.get("X-Lab")!=="team") fail("Sandbox only",403);
    if(running) fail("Already running",409);
    running=true;
    state={started:new Date().toISOString(),phase:"reads",errors:[],reads:[],api:[],writes:[]};
    const child=spawn(python,["performance/worker.py","suite"],{windowsHide:true});
    createInterface({input:child.stdout}).on("line",line=>{
      try{
        Object.assign(state,JSON.parse(line));
        state.phase=state.api.length?"writes":"api";
      }catch{state.errors.push("Invalid worker response");}
    });
    child.stderr.pipe(process.stderr,{end:false});
    child.on("error",()=>state.errors.push("Worker unavailable"));
    child.on("close",code=>{
      if(code!==0)state.errors.push("Failed during "+state.phase);
      state.phase="complete";
      running=false;
    });
    res.status(202).json({running});
  }));
  router.get(["/info","/lookup","/range","/benchmark"],route(async(req,res)=>{
    if(!enabled)fail("Local sandbox disabled",403);
    const params=Object.fromEntries([...new URL(req.originalUrl,"http://localhost").searchParams].map(([k,v])=>[k,[v]]));
    const {stdout}=await promisify(execFile)(python,["performance/worker.py",req.path.slice(1),JSON.stringify(params)],{timeout:30000,windowsHide:true});
    res.json(JSON.parse(stdout));
  }));
  router.use(express.static("performance/dashboard"));
  app.use("/api/admin/lab",router);
}
