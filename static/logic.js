const RANK={low:0,medium:1,high:2};
function lowest(a,b){return RANK[a]<=RANK[b]?a:b}
// minConfidence: 'low' keeps everything, 'medium' (default) drops stale or unknown-age prices.
function routes(rows,capacity,budget,minutes,cost,crew,minConfidence='medium'){
 if(![capacity,budget,minutes,crew].every(x=>Number.isFinite(x)&&x>0)||!Number.isFinite(cost)||cost<0)return [];
 const floor=RANK[minConfidence]??RANK.medium,ok=r=>RANK[r.confidence??'high']>=floor;
 const groups=new Map(),best=[];for(const r of rows){if(!ok(r))continue;if(!groups.has(r.commodity))groups.set(r.commodity,[]);groups.get(r.commodity).push(r)}
 for(const [commodity,group] of groups){for(const a of group){if(!(a.buy>0))continue;for(const b of group){if(a.terminal===b.terminal||!(b.sell>a.buy))continue;const scu=Math.floor(Math.min(capacity,budget/a.buy));const investment=scu*a.buy,profit=scu*(b.sell-a.buy)-cost;if(scu<1||profit<=0)continue;best.push({commodity,from:a.terminal,to:b.terminal,scu,investment,profit,hour:profit*60/minutes,roi:profit/investment*100,share:profit/crew,confidence:lowest(a.confidence??'high',b.confidence??'high'),oldest:Math.max(a.age??0,b.age??0)});}}}
 return best.sort((a,b)=>b.hour-a.hour).slice(0,100);
}
function ageLabel(s){if(s==null)return 'unknown';if(s<3600)return Math.max(1,Math.round(s/60))+' min ago';if(s<172800)return Math.round(s/3600)+' h ago';return Math.round(s/86400)+' d ago'}
if(typeof module!=='undefined')module.exports={routes,ageLabel};
