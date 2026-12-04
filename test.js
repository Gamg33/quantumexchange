const assert=require('node:assert/strict');const {routes,ageLabel}=require('./static/logic');
const rows=[{commodity:'Gold',terminal:'A',buy:10},{commodity:'Gold',terminal:'B',sell:15}];
const r=routes(rows,100,500,30,20,2)[0];assert.equal(r.scu,50);assert.equal(r.profit,230);assert.equal(r.hour,460);assert.equal(r.share,115);assert.equal(routes(rows,100,500,0,20,2).length,0);
// Stale prices are excluded by default, included when asked, and the route takes its weakest end's confidence.
const q=[{commodity:'Gold',terminal:'A',buy:10,confidence:'high',age:600},{commodity:'Gold',terminal:'B',sell:15,confidence:'low',age:400000},{commodity:'Gold',terminal:'C',sell:14,confidence:'medium',age:100000}];
const def=routes(q,100,500,30,0,1);assert.equal(def.length,1);assert.equal(def[0].to,'C');assert.equal(def[0].confidence,'medium');assert.equal(def[0].oldest,100000);
const all=routes(q,100,500,30,0,1,'low');assert.equal(all[0].to,'B');assert.equal(all[0].confidence,'low');
assert.equal(routes(q,100,500,30,0,1,'high').length,0);
assert.equal(ageLabel(120),'2 min ago');assert.equal(ageLabel(7200),'2 h ago');assert.equal(ageLabel(400000),'5 d ago');assert.equal(ageLabel(null),'unknown');
const {spreads}=require('./static/logic');
assert.equal(routes(q,100,500,30,0,1,'low','Z').length,0);assert.equal(routes(q,100,500,30,0,1,'low','A').length,2);
const sp=spreads(q);assert.equal(sp[0].buyAt,'A');assert.equal(sp[0].sellAt,'C');assert.equal(sp[0].margin,4);
const {sellSpots,bestOres}=require('./static/logic');
const ore=[{commodity:'Quantanium (Ore)',kind:'raw',terminal:'R1',sell:88,confidence:'high'},{commodity:'Quantanium (Ore)',kind:'raw',terminal:'R2',sell:95,confidence:'low'},{commodity:'Quantanium (Ore)',kind:'raw',terminal:'R3',sell:80,confidence:'medium'},{commodity:'Quantanium (Ore)',kind:'raw',terminal:'R4',buy:10,confidence:'high'}];
assert.equal(routes(ore,100,5000,30,0,1,'low').length,0);
const ss=sellSpots(ore,'Quantanium (Ore)',10);assert.deepEqual(ss.map(x=>x.terminal),['R1','R3']);assert.equal(ss[0].total,880);
assert.equal(sellSpots(ore,'Quantanium (Ore)',10,'low')[0].terminal,'R2');
assert.equal(bestOres(ore,r=>r.kind==='raw')[0].price,88);
console.log('Route tests passed');
