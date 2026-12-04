const RANK={low:0,medium:1,high:2};
function lowest(a,b){return RANK[a]<=RANK[b]?a:b}
// minConfidence: 'low' keeps everything, 'medium' (default) drops stale or unknown-age prices.
// from: optional terminal name to start at.
function routes(rows,capacity,budget,minutes,cost,crew,minConfidence='medium',from=''){
 if(![capacity,budget,minutes,crew].every(x=>Number.isFinite(x)&&x>0)||!Number.isFinite(cost)||cost<0)return [];
 const floor=RANK[minConfidence]??RANK.medium,ok=r=>RANK[r.confidence??'high']>=floor;
 const groups=new Map(),best=[];for(const r of rows){if(!ok(r))continue;if(!groups.has(r.commodity))groups.set(r.commodity,[]);groups.get(r.commodity).push(r)}
 for(const [commodity,group] of groups){for(const a of group){if(!(a.buy>0)||(from&&a.terminal!==from))continue;for(const b of group){if(a.terminal===b.terminal||!(b.sell>a.buy))continue;const scu=Math.floor(Math.min(capacity,budget/a.buy));const investment=scu*a.buy,profit=scu*(b.sell-a.buy)-cost;if(scu<1||profit<=0)continue;best.push({commodity,from:a.terminal,to:b.terminal,scu,investment,profit,hour:profit*60/minutes,roi:profit/investment*100,share:profit/crew,confidence:lowest(a.confidence??'high',b.confidence??'high'),oldest:Math.max(a.age??0,b.age??0)});}}}
 return best.sort((a,b)=>b.hour-a.hour).slice(0,100);
}
function ageLabel(s){if(s==null)return 'unknown';if(s<3600)return Math.max(1,Math.round(s/60))+' min ago';if(s<172800)return Math.round(s/3600)+' h ago';return Math.round(s/86400)+' d ago'}
// Biggest gap between the cheapest buy and the best sell per commodity, per SCU.
function spreads(rows,minConfidence='medium'){const floor=RANK[minConfidence]??RANK.medium,out=new Map();for(const r of rows){if(RANK[r.confidence??'high']<floor)continue;const s=out.get(r.commodity)||{commodity:r.commodity,buy:null,sell:null,buyAt:'',sellAt:''};if(r.buy>0&&(s.buy==null||r.buy<s.buy)){s.buy=r.buy;s.buyAt=r.terminal}if(r.sell>0&&(s.sell==null||r.sell>s.sell)){s.sell=r.sell;s.sellAt=r.terminal}out.set(r.commodity,s)}
 return [...out.values()].filter(s=>s.buy&&s.sell).map(s=>({...s,margin:s.sell-s.buy,pct:(s.sell-s.buy)/s.buy*100})).sort((a,b)=>b.pct-a.pct)}
if(typeof module!=='undefined')module.exports={routes,ageLabel,spreads};
