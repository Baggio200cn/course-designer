'use strict';
const {check,digest}=require('./boundary.cjs');
const text=x=>typeof x==='string'&&!!x.trim();
function index(rows){
 check(Array.isArray(rows)&&rows.length,'EMPTY_MAP');
 const map=new Map(rows.map(r=>[r.id,r]));
 check(rows.length===map.size&&rows.every(r=>text(r.id)&&text(r.version)),'INVALID_ID');
 return map;
}
function trace({knowledge,abilities,tasks}){
 const points=index(knowledge),skills=index(abilities),visited=new Set(),active=new Set();
 const gaps=[],edges=[],upstream=new Map();
 function visit(id){
   if(visited.has(id))return upstream.get(id);
   check(!active.has(id),'CYCLE');active.add(id);
   const p=points.get(id);check(p,'MISSING_POINT');
   if(!text(p.source))gaps.push({id,reason:'来源待核'});
   const deps=new Set([id]);
   for(const key of p.prerequisiteIds||[])for(const item of visit(key))deps.add(item);
   visited.add(id);active.delete(id);upstream.set(id,deps);return deps;
 }
 for(const id of points.keys())visit(id);
 if(tasks.length)index(tasks);
 for(const t of tasks)check(skills.has(t.skill),'MISSING_SKILL');
 for(const s of abilities){
   check(text(s.goal)&&text(s.context)&&s.points.length&&['practical','knowledge'].includes(s.kind),'BAD_SKILL');
   const deps=[...new Set(s.points.flatMap(id=>[...visit(id)]))];
   const basis=digest([s,...deps.map(id=>points.get(id))]);
   const relevant=tasks.filter(t=>t.skill===s.id);
   const matches=relevant.filter(t=>t.skillVersion===s.version&&t.kind===s.kind&&
     t.actor==='learner'&&t.independent===true&&text(t.artifact)&&text(t.criterion)&&
     t.operation===s.operation&&text(s.operation)&&t.object===s.object&&text(s.object)&&
     t.artifact===s.artifact&&t.criterion===s.criterion&&t.basis===basis);
   edges.push({id:s.id,deps,basis,tasks:matches.map(t=>t.id)});
   if(!matches.length)gaps.push({id:s.id,reason:relevant.length?'核对任务、作品、评分与来源版本':'缺少独立任务'});
 }
 for(const p of knowledge)if(p.disposition==='required'&&!edges.some(e=>e.deps.includes(p.id)))
   gaps.push({id:p.id,reason:'必学点尚未关联能力'});
 return {edges,gaps,attainment:'未观察'};
}
function affected(before,after){
 const all=new Set([...before.edges,...after.edges].map(e=>e.id));
 return [...all].filter(id=>[before,after].map(g=>digest(g.edges.find(e=>e.id===id)||null)).reduce((a,b)=>a!==b));
}
module.exports={trace,affected};
